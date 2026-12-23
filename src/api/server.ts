/** The HTTP server: finds the endpoint, checks who is asking and its parameters, runs the handler, writes the reply. */
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { checkKey, RateLimiter, type ApiKey, type LimitName } from './auth.ts'
import { endpoints, type Endpoint, type EndpointId, type Param } from './endpoints.ts'
import { once } from 'node:events'
import { ByteStream } from './common.ts'
import { EventStream, handlers, HttpError, Reply, type AppContext } from './handlers.ts'

interface Route {
  endpoint: Endpoint & { id: EndpointId }
  regex: RegExp
}

/** `/player/{site}/{username}/games` as a pattern. */
const routes: Route[] = endpoints.map((endpoint) => ({
  endpoint,
  regex: new RegExp(`^${endpoint.path.replace(/\./g, '\\.').replace(/\{\w+\}/g, '([^/]+)')}$`)
}))

/** One parameter, checked. Throws a 400 that says what is wrong. */
function check(p: Param, raw: string): string {
  const value = p.transform === 'lower' ? raw.toLowerCase() : p.transform === 'upper' ? raw.toUpperCase() : raw
  if (p.oneOf && !p.oneOf.includes(value)) throw new HttpError(400, `"${p.name}" must be one of: ${p.oneOf.join(', ')}.`)
  if (p.someOf) {
    const bad = value.split(',').filter((v) => !p.someOf!.includes(v))
    if (bad.length) throw new HttpError(400, `"${p.name}" takes these, comma separated: ${p.someOf.join(', ')}. Not: ${bad.join(', ')}.`)
  }
  if (p.range) {
    const [min, max] = p.range
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new HttpError(400, `"${p.name}" must be a whole number from ${min} to ${max}.`)
  }
  if (p.pattern && !new RegExp(`^(?:${p.pattern})$`).test(value)) throw new HttpError(400, `"${p.name}" is not valid. ${p.description}.`)
  return value
}

function readArgs(route: Route, match: RegExpExecArray, query: URLSearchParams): Record<string, string> {
  const { params, query: options } = route.endpoint
  const args: Record<string, string> = {}
  params.forEach((p, i) => {
    let raw: string
    try { raw = decodeURIComponent(match[i + 1]) } catch { throw new HttpError(400, `"${p.name}" is not valid.`) }
    args[p.name] = check(p, raw)
  })
  for (const name of query.keys()) {
    if (!options.some((p) => p.name === name)) {
      throw new HttpError(400, `Unknown parameter "${name}". ${options.length ? `This endpoint takes: ${options.map((p) => p.name).join(', ')}.` : 'This endpoint takes none.'}`)
    }
  }
  for (const p of options) {
    const raw = query.get(p.name) || p.default
    if (raw !== undefined) args[p.name] = check(p, raw)
    else if (p.required) throw new HttpError(400, `"${p.name}" is missing. ${p.description}.`)
  }
  return args
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, `The body can be up to ${Math.round(maxBytes / 1024)} KB.`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

export interface ServerOptions {
  /** Web pages allowed to call the API, besides ones on this computer. `*` allows any, when keys are required. */
  origins?: string[]
  /** Address the server listens on. On a loopback address, requests for any other host are refused. */
  host?: string
  /** Every request needs a key. */
  requireKey?: boolean
  limits?: Record<LimitName, number>
}

const DEFAULT_LIMITS: Record<LimitName, number> = { requests: 0, searches: 0, jobs: 0 }

export function createApi(ctx: AppContext, options: ServerOptions = {}): Server {
  const anyOrigin = options.requireKey === true && (options.origins ?? []).includes('*')
  const allowed = (origin: string) => anyOrigin || LOCAL.test(origin) || (options.origins ?? []).includes(origin)
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(options.host ?? '127.0.0.1')
  const limiter = new RateLimiter(options.limits ?? DEFAULT_LIMITS)

  function who(req: IncomingMessage): ApiKey | null {
    const header = req.headers.authorization
    if (!header) {
      if (options.requireKey) throw new HttpError(401, 'An API key is needed. Send it as "Authorization: Bearer <key>".', { 'WWW-Authenticate': 'Bearer' })
      return null
    }
    const key = /^Bearer\s+(\S+)$/i.exec(header)?.[1]
    const found = key ? checkKey(ctx.db, key) : null
    if (!found) throw new HttpError(401, 'That API key is not valid.', { 'WWW-Authenticate': 'Bearer error="invalid_token"' })
    return found
  }

  function limit(res: ServerResponse, id: string, name: LimitName) {
    const r = limiter.take(id, name)
    if (!r.limit) return
    if (name === 'requests' || !r.allowed) {
      res.setHeader('RateLimit-Limit', String(r.limit))
      res.setHeader('RateLimit-Remaining', String(r.remaining))
      res.setHeader('RateLimit-Reset', String(r.resetSeconds))
    }
    if (!r.allowed) {
      const what = { requests: 'requests a minute', searches: 'searches a minute', jobs: 'jobs an hour' }[name]
      throw new HttpError(429, `Too many ${what}: the limit is ${r.limit}. Try again in ${r.resetSeconds} s.`, { 'Retry-After': String(r.resetSeconds) })
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<Reply | EventStream | ByteStream> {
    const origin = req.headers.origin
    const host = `http://${req.headers.host ?? 'localhost'}`
    // Other websites open in the same browser must not be able to start jobs or read games.
    if ((origin && !allowed(origin)) || (loopback && !LOCAL.test(host))) throw new HttpError(403, 'Requests from this address are not allowed.')
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Expose-Headers', 'ETag, Location, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Content-Disposition')
    }
    res.setHeader('Vary', 'Origin')

    let url: URL
    try {
      url = req.url?.startsWith('/') ? new URL(host + req.url) : new URL(req.url ?? '/', host) // `//x` alone would name another server
    } catch {
      throw new HttpError(400, 'The address or the Host header is not valid.')
    }
    const path = url.pathname.replace(/(.)\/$/, '$1')
    const matches = routes.map((route) => ({ route, match: route.regex.exec(path) })).filter((m) => m.match !== null)
    if (!matches.length) throw new HttpError(404, `There is no endpoint at ${path}.`)
    const methods = matches.map((m) => m.route.endpoint.method)
    if (req.method === 'OPTIONS') {
      return new Reply(204, null, { 'Access-Control-Allow-Methods': methods.join(', '), 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match', 'Access-Control-Max-Age': '600' })
    }
    const method = req.method === 'HEAD' ? 'GET' : req.method
    const found = matches.find((m) => m.route.endpoint.method === method)
    if (!found) {
      res.setHeader('Allow', methods.join(', '))
      throw new HttpError(405, `${path} takes ${methods.join(' or ')}.`)
    }
    const { endpoint } = found.route
    const key = who(req)
    if (key && !key.canWrite && endpoint.method !== 'GET') throw new HttpError(403, 'This API key can only read.')
    const id = key ? `key:${key.id}` : `ip:${req.socket.remoteAddress}`
    limit(res, id, 'requests')
    if (endpoint.searches) limit(res, id, 'searches')
    if (endpoint.method === 'POST') limit(res, id, 'jobs')

    const args = readArgs(found.route, found.match!, url.searchParams)
    const body = endpoint.body ? await readBody(req, endpoint.body.maxBytes) : undefined
    const result = await handlers[endpoint.id](ctx, { base: url.origin, args, body })
    return result instanceof Reply || result instanceof EventStream || result instanceof ByteStream ? result : new Reply(200, result)
  }

  return createServer(async (req, res) => {
    let reply: Reply | EventStream | ByteStream
    try {
      reply = await handle(req, res)
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      if (status === 500) console.error(error)
      reply = new Reply(status, { code: status, message: error instanceof HttpError ? error.message : 'Something went wrong. The server log has the details.' },
        error instanceof HttpError ? error.headers : {})
    }
    if (reply instanceof EventStream) return stream(req, res, reply)
    if (reply instanceof ByteStream) return sendChunks(req, res, reply)
    const body = reply.body === null ? '' : typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)
    if (body) res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache')
    for (const [k, v] of Object.entries(reply.headers)) res.setHeader(k, v)
    if (reply.status === 200 && (req.method === 'GET' || req.method === 'HEAD')) {
      const etag = `"${createHash('sha1').update(body).digest('base64url')}"`
      res.setHeader('ETag', etag)
      if (req.headers['if-none-match']?.split(/,\s*/).some((t) => t.replace(/^W\//, '') === etag)) return void res.writeHead(304).end()
    }
    res.writeHead(reply.status).end(req.method === 'HEAD' ? undefined : body)
  })
}

async function sendChunks(req: IncomingMessage, res: ServerResponse, body: ByteStream) {
  res.writeHead(200, { 'Cache-Control': 'no-cache', ...body.headers })
  if (req.method === 'HEAD') return void res.end()
  let closed = false
  const gone = new Promise<void>((resolve) => res.on('close', () => { closed = true; resolve() }))
  try {
    for await (const chunk of body.chunks()) {
      if (closed) break
      if (!res.write(chunk) && !closed) await Promise.race([once(res, 'drain'), gone]) // a client that leaves never drains
    }
  } catch (error) {
    console.error(error)
  }
  res.end()
}

async function stream(req: IncomingMessage, res: ServerResponse, events: EventStream) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  if (req.method === 'HEAD') return void res.end()
  let closed = false
  res.on('close', () => { closed = true })
  try {
    await events.run((event, data) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }, () => closed)
  } catch (error) {
    console.error(error)
  }
  res.end()
}
