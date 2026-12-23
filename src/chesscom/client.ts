/**
 * Chess.com PubAPI client.
 *
 * - One request at a time: serial requests are never rate limited, parallel ones get 429s.
 * - Always sends an identifying User-Agent (requests without contact details get a 403).
 * - Conditional GETs: pass the stored ETag and get `notModified` back instead of a body.
 * - Retries 429 and 5xx with exponential backoff.
 */

export const API_BASE = 'https://api.chess.com/pub'

/** The longest wait for a "Retry-After", so a job can't be held up for hours. */
const MAX_WAIT_MS = 60_000

export interface PubApiClientOptions {
  userAgent: string
  baseUrl?: string
  maxRetries?: number
  retryDelayMs?: number
  timeoutMs?: number
  /** Pause between requests, to stay polite on long syncs. */
  minIntervalMs?: number
}

export class PubApiError extends Error {
  readonly status: number
  readonly url: string
  readonly apiMessage?: string

  constructor(status: number, url: string, apiMessage?: string) {
    super(`PubAPI ${status} for ${url}${apiMessage ? `: ${apiMessage}` : ''}`)
    this.name = 'PubApiError'
    this.status = status
    this.url = url
    this.apiMessage = apiMessage
  }
}

export type FetchResult<T> =
  | { notModified: true; etag: string | null }
  | { notModified: false; data: T; etag: string | null }

export class PubApiClient {
  private readonly userAgent: string
  private readonly baseUrl: string
  private readonly maxRetries: number
  private readonly retryDelayMs: number
  private readonly timeoutMs: number
  private readonly minIntervalMs: number
  private queue: Promise<unknown> = Promise.resolve()
  private lastRequestAt = 0
  requestCount = 0

  constructor(options: PubApiClientOptions) {
    this.userAgent = options.userAgent
    this.baseUrl = options.baseUrl ?? API_BASE
    this.maxRetries = options.maxRetries ?? 4
    this.retryDelayMs = options.retryDelayMs ?? 1000
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.minIntervalMs = options.minIntervalMs ?? 0
  }

  /** GET a JSON endpoint. Accepts a path (`/player/erik`) or a full API URL. */
  async get<T>(pathOrUrl: string): Promise<T> {
    const result = await this.getConditional<T>(pathOrUrl, null)
    if (result.notModified) throw new Error('Unexpected 304 without an ETag')
    return result.data
  }

  /** GET with `If-None-Match`. Returns `notModified: true` on a 304. */
  getConditional<T>(pathOrUrl: string, etag: string | null): Promise<FetchResult<T>> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : this.baseUrl + pathOrUrl
    const result = this.queue.then(() => this.load<T>(url, etag))
    // A failed request must not block the ones queued behind it.
    this.queue = result.catch(() => undefined)
    return result
  }

  private async load<T>(url: string, etag: string | null): Promise<FetchResult<T>> {
    const headers: Record<string, string> = {
      'User-Agent': this.userAgent,
      Accept: 'application/json'
    }
    if (etag) headers['If-None-Match'] = etag

    for (let attempt = 0; ; attempt++) {
      const wait = this.lastRequestAt + this.minIntervalMs - Date.now()
      if (wait > 0) await sleep(wait)
      this.lastRequestAt = Date.now()
      this.requestCount++

      let response: Response
      let text = ''
      try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(this.timeoutMs) })
        // Read here, so a reply cut off half way is asked for again too.
        text = await response.text()
      } catch (error) {
        if (attempt < this.maxRetries) {
          await sleep(this.retryDelayMs * 2 ** attempt)
          continue
        }
        throw error
      }

      const retryable = response.status === 429 || response.status >= 500
      if (retryable && attempt < this.maxRetries) {
        const retryAfter = Number(response.headers.get('retry-after'))
        await sleep(retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_WAIT_MS) : this.retryDelayMs * 2 ** attempt)
        continue
      }

      const newEtag = response.headers.get('etag')
      if (response.status === 304) return { notModified: true, etag: newEtag ?? etag }

      if (!response.ok) {
        throw new PubApiError(response.status, url, readMessage(text, response.status))
      }
      return { notModified: false, data: JSON.parse(text) as T, etag: newEtag }
    }
  }
}

function readMessage(body: string, status: number): string | undefined {
  if (status === 403) return 'blocked: check the User-Agent has contact details'
  try {
    return (JSON.parse(body) as { message?: string }).message
  } catch {
    return undefined
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
