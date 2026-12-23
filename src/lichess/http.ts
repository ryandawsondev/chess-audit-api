/**
 * Requests to Lichess. Its rules: name the application, send one request at a time, and wait a
 * minute after a 429. The server and worker are separate processes, so the turn is kept in the
 * database. A long download keeps renewing its turn until it finishes.
 */
import { VERSION } from '../config.ts'
import type { Db } from '../db.ts'

const TIMEOUT_MS = 20_000
/** Longer than a request can take, so a process that dies mid-request doesn't block others for long. */
const HOLD_MS = 30_000
const RENEW_MS = 10_000
const RATE_LIMIT_MS = 60_000

/** LICHESS_USER_AGENT, else a generic name. The Chess.com contact is never sent to Lichess. */
export function lichessUserAgent(): string {
  return process.env.LICHESS_USER_AGENT?.trim() || `chess-audit-api/${VERSION}`
}

/** A personal token from https://lichess.org/account/oauth/token, no scopes needed. */
export const lichessToken = () => process.env.LICHESS_TOKEN?.trim() || undefined

export class LichessError extends Error {
  /** HTTP status, or null when Lichess couldn't be reached or is being left alone after a 429. */
  readonly status: number | null
  constructor(message: string, status: number | null) {
    super(message)
    this.name = 'LichessError'
    this.status = status
  }
}

export interface LichessGetOptions {
  /** How long to wait for a turn before giving up. */
  maxWaitMs?: number
  fetchImpl?: typeof fetch
  /** Send LICHESS_TOKEN. Only for lichess.org and the opening explorer. */
  auth?: boolean
  accept?: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export interface Turn {
  /** Call after a 429: nobody asks Lichess anything for a minute. */
  rateLimited(): void
}

/** Wait for the turn to ask Lichess something, keep it while `run` runs, then hand it on. */
export async function withLichessTurn<T>(db: Db, maxWaitMs: number, run: (turn: Turn) => Promise<T>): Promise<T> {
  const setGate = db.prepare("UPDATE request_gate SET busy_until = ? WHERE name = 'lichess'")
  const take = db.prepare("UPDATE request_gate SET busy_until = ? WHERE name = 'lichess' AND busy_until <= ?")
  const giveUpAt = Date.now() + maxWaitMs
  while (take.run(Date.now() + HOLD_MS, Date.now()).changes === 0) {
    if (Date.now() >= giveUpAt) throw new LichessError('Lichess is busy or rate limited. Try again in a minute.', null)
    await sleep(50)
  }
  let pauseUntil = 0
  const renew = setInterval(() => {
    try {
      if (!pauseUntil) setGate.run(Date.now() + HOLD_MS)
    } catch (error) {
      console.error(error) // the database was busy: the next one tries again
    }
  }, RENEW_MS)
  try {
    return await run({ rateLimited: () => { pauseUntil = Date.now() + RATE_LIMIT_MS } })
  } finally {
    clearInterval(renew)
    setGate.run(pauseUntil)
  }
}

export function lichessHeaders(options: LichessGetOptions = {}): Record<string, string> {
  const headers: Record<string, string> = { 'User-Agent': lichessUserAgent(), Accept: options.accept ?? 'application/json' }
  const token = lichessToken()
  if (options.auth && token) headers.Authorization = `Bearer ${token}`
  return headers
}

/** One request, waiting for the turn first. */
export async function lichessGetJson<T>(db: Db, url: string, options: LichessGetOptions = {}): Promise<T> {
  return withLichessTurn(db, options.maxWaitMs ?? 5000, async (turn) => {
    let res: Response
    try {
      res = await (options.fetchImpl ?? fetch)(url, { headers: lichessHeaders(options), signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      throw new LichessError('Lichess could not be reached.', null)
    }
    if (res.status === 429) turn.rateLimited()
    if (!res.ok) throw new LichessError(`Lichess replied with HTTP ${res.status}.`, res.status)
    try {
      return (await res.json()) as T
    } catch {
      throw new LichessError('Lichess sent a reply that could not be read.', null)
    }
  })
}
