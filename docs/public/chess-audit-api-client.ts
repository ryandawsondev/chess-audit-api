/**
 * Small client for chess-audit-api. Typed methods for every endpoint, and waiting for jobs.
 * Needs chess-audit-api-types.ts next to it. Runs in Node.js 18+ and browsers.
 */
import type * as Api from './chess-audit-api-types.ts'

export interface ChessApiClientOptions {
  /** Default: http://127.0.0.1:3200 */
  baseUrl?: string
  /** Needed when the server sets REQUIRE_API_KEY. */
  apiKey?: string
  /** How often waitFor asks for a job when events aren't used. Default: 1000 ms. */
  pollMs?: number
}

export class ChessApiError extends Error {
  readonly status: number
  /** Seconds to wait, after a 429. */
  readonly retryAfter?: number
  constructor(status: number, message: string, retryAfter?: number) {
    super(message)
    this.name = 'ChessApiError'
    this.status = status
    this.retryAfter = retryAfter
  }
}

type Query = Record<string, string | number | boolean | undefined>
type Filters = { time_class?: Api.TimeClass; rated?: boolean; analysed?: boolean; from?: number; to?: number; fen?: string }
const FINISHED = ['done', 'failed', 'cancelled']

export class ChessApiClient {
  readonly baseUrl: string
  private readonly apiKey?: string
  private readonly pollMs: number

  constructor(options: ChessApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'http://127.0.0.1:3200').replace(/\/+$/, '')
    this.apiKey = options.apiKey
    this.pollMs = options.pollMs ?? 1000
  }

  private async send(method: 'GET' | 'POST' | 'DELETE', path: string, query: Query = {}, body?: string): Promise<Response> {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v))
    const headers: Record<string, string> = {}
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`
    if (body !== undefined) headers['Content-Type'] = 'text/plain'
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}${params.size ? `?${params}` : ''}`
    const response = await fetch(url, { method, headers, body })
    if (!response.ok) {
      const text = await response.text()
      let message = `HTTP ${response.status}`
      try { message = (JSON.parse(text) as Api.ApiError).message } catch { /* not JSON */ }
      const retry = response.headers.get('Retry-After')
      throw new ChessApiError(response.status, message, retry ? Number(retry) : undefined)
    }
    return response
  }

  /** Any endpoint. `path` is everything after the server's address, or a full `@id` or `next` link. */
  async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, query: Query = {}, body?: string): Promise<T> {
    const response = await this.send(method, path, query, body)
    const text = await response.text()
    return (response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T
  }

  status = () => this.request<Api.Status>('GET', '/status')

  // Players: named by site and username.
  sync = (site: Api.Site, username: string, options: { since?: string; full?: boolean } = {}) =>
    this.request<Api.Job>('POST', `/player/${site}/${encodeURIComponent(username)}/sync`, options)
  players = (site?: Api.Site) => this.request<Api.PlayerList>('GET', '/players', { site })
  player = (site: Api.Site, username: string) => this.request<Api.Player>('GET', `/player/${site}/${encodeURIComponent(username)}`)
  deletePlayer = (site: Api.Site, username: string) => this.request<Api.DeletedPlayer>('DELETE', `/player/${site}/${encodeURIComponent(username)}`)

  // Games
  games = (site: Api.Site, username: string, options: Filters & { limit?: number } = {}) =>
    this.request<Api.GameList>('GET', `/player/${site}/${encodeURIComponent(username)}/games`, options)
  /** Follows the `next` link of a page of games. */
  nextGames = async (page: Api.GameList) => (page.next ? this.request<Api.GameList>('GET', page.next) : null)
  exportGames = (site: Api.Site, username: string, format: 'pgn' | 'csv', options: Filters = {}) =>
    this.request<string>('GET', `/player/${site}/${encodeURIComponent(username)}/games/export`, { format, ...options })
  moves = (site: Api.Site, username: string, fen: string, options: Omit<Filters, 'fen' | 'analysed'> & { by?: 'player' | 'opponent' } = {}) =>
    this.request<Api.PlayerMoves>('GET', `/player/${site}/${encodeURIComponent(username)}/moves`, { fen, ...options })
  game = (id: string) => this.request<Api.Game>('GET', `/game/${encodeURIComponent(id)}`)

  // Engine analysis
  analysePlayer = (site: Api.Site, username: string, options: { time_class?: Api.TimeClass; limit?: number } = {}) =>
    this.request<Api.Job>('POST', `/player/${site}/${encodeURIComponent(username)}/analysis`, options)
  analyseGame = (id: string) => this.request<Api.Job>('POST', `/game/${encodeURIComponent(id)}/analysis`)
  analysis = (id: string) => this.request<Api.GameAnalysis>('GET', `/game/${encodeURIComponent(id)}/analysis`)
  evaluate = (fen: string, source?: 'any' | 'lichess' | 'stockfish') => this.request<Api.PositionEvaluation>('GET', '/position/evaluation', { fen, source })
  evaluateMove = (fen: string, move: string) => this.request<Api.MoveEvaluation>('GET', '/position/move', { fen, move })
  /** The three best moves. */
  topMoves = (fen: string) => this.request<Api.TopMoves>('GET', '/position/top-moves', { fen })
  evaluateMany = (fens: string[]) => this.request<Api.Job>('POST', '/positions/evaluation', {}, fens.join('\n'))
  batchResults = (jobId: number) => this.request<Api.BatchEvaluations>('GET', `/job/${jobId}/evaluations`)
  humanMoves = (fen: string, options: { rating?: number; opponent_rating?: number; speed?: 'rapid' | 'blitz' } = {}) =>
    this.request<Api.HumanMoves>('GET', '/position/human-moves', { fen, ...options })

  // Lichess data
  opening = (fen: string) => this.request<Api.PositionOpening>('GET', '/position/opening', { fen })
  explorer = (fen: string, options: { database?: 'lichess' | 'masters'; speeds?: string[]; ratings?: number[]; since?: string; until?: string; limit?: number } = {}) =>
    this.request<Api.Explorer>('GET', '/position/explorer', { fen, ...options, speeds: options.speeds?.join(','), ratings: options.ratings?.join(',') })
  tablebase = (fen: string) => this.request<Api.Tablebase>('GET', '/position/tablebase', { fen })
  puzzles = (options: { opening?: string; fen?: string; themes?: string[]; min_rating?: number; max_rating?: number; limit?: number }) =>
    this.request<Api.PuzzleList>('GET', '/puzzles', { ...options, themes: options.themes?.join(',') })
  randomPuzzle = (options: { themes?: string[]; opening?: string; min_rating?: number; max_rating?: number } = {}) =>
    this.request<Api.Puzzle>('GET', '/puzzles/random', { ...options, themes: options.themes?.join(',') })

  // Jobs
  job = (id: number) => this.request<Api.Job>('GET', `/job/${id}`)
  cancel = (id: number) => this.request<Api.Job>('DELETE', `/job/${id}`)

  /** Each change to the job until it finishes, from its event stream. */
  async *follow(id: number): AsyncGenerator<Api.Job> {
    const response = await this.send('GET', `/job/${id}/events`)
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let buffered = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffered += value
      const blocks = buffered.split('\n\n')
      buffered = blocks.pop()!
      for (const block of blocks) {
        const event = /^event: (.*)$/m.exec(block)?.[1]
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (event === 'job' && data) yield JSON.parse(data) as Api.Job
      }
    }
  }

  /** Wait for the job to finish, following its events. Throws if it fails or is cancelled. */
  async waitFor(job: Api.Job, onProgress?: (job: Api.Job) => void): Promise<Api.Job> {
    let last = job
    if (!FINISHED.includes(job.status)) {
      try {
        for await (const update of this.follow(job.id)) {
          last = update
          if (!FINISHED.includes(update.status)) onProgress?.(update)
        }
      } catch {
        // Events not available, such as through a proxy that buffers: ask instead, below.
      }
      while (!FINISHED.includes(last.status)) {
        await new Promise((resolve) => setTimeout(resolve, this.pollMs))
        last = await this.job(job.id)
        if (!FINISHED.includes(last.status)) onProgress?.(last)
      }
    }
    if (last.status !== 'done') throw new ChessApiError(409, last.error ?? `Job ${last.id} was ${last.status}`)
    return last
  }
}
