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

type Value = string | number | boolean | undefined
/** Lists are sent comma separated. */
type Query = Record<string, Value | readonly (string | number)[]>
type OneOrMore<T> = T | T[]
/** Which of a player's games. Every method about them takes these. */
export type Filters = {
  time_class?: OneOrMore<Api.TimeClass>; time_control?: OneOrMore<string>; rated?: boolean; rules?: OneOrMore<string>; colour?: Api.Colour; result?: OneOrMore<'win' | 'draw' | 'loss'>
  /** Result codes of the side that didn't win, such as timeout. */
  ending?: OneOrMore<string>; eco?: string; opponent?: string
  min_opponent_rating?: number; max_opponent_rating?: number; min_player_rating?: number; max_player_rating?: number
  min_plies?: number; max_plies?: number; analysed?: boolean; from?: number; to?: number; analysed_after?: number; updated_after?: number
  /** Games that reached this position. Where a method has a `fen` argument of its own, that is the position it is about. */
  fen?: string
  /** Leave out this many of the most recent games, of those the other filters leave. */
  skip?: number
  /** The most recent games, of those the other filters leave. */
  last?: number
}
/** Which moves of the games to count. */
export type MoveFilters = { from_ply?: number; to_ply?: number; phases?: Api.Phase[]; min_clock?: number; max_clock?: number; skip_book?: boolean }
/** Whose evaluations. */
export type Source = 'any' | 'lichess' | 'stockfish'
export type PuzzleFilters = {
  themes?: string[]; themes_match?: 'any' | 'all'; without_themes?: string[]; min_rating?: number; max_rating?: number; min_plays?: number; min_popularity?: number
}
type GameView = OpeningRule & { include?: GameExtra[]; from_ply?: number; to_ply?: number }
type OpeningRule = { opening_rule?: 'book' | 'last' }
export type GameExtra = 'moves' | 'fens' | 'lichess_opening' | 'phases' | 'pgn'
/** How to analyse games: how deep, and which positions, in half-moves played. */
export type AnalysisOptions = { nodes?: number; source?: 'any' | 'stockfish'; from_ply?: number; to_ply?: number; tablebase?: boolean }
export type AnalysisView = OpeningRule & { from_ply?: number; to_ply?: number; include?: ('evaluations' | 'tablebase' | 'clock' | 'win_chances')[]; partial?: boolean; source?: Source; win_chance?: boolean }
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
    for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v)) // a list becomes a,b,c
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

  /** A reply with one JSON object on each line, as they arrive. */
  private async *lines<T>(path: string, query: Query): AsyncGenerator<T> {
    const response = await this.send('GET', path, query)
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        const lines = (rest + value).split('\n')
        rest = lines.pop()!
        for (const line of lines) if (line) yield JSON.parse(line) as T
      }
    } finally {
      await reader.cancel().catch(() => {}) // stopped early: tell the server to stop sending
    }
  }

  status = () => this.request<Api.Status>('GET', '/status')

  // Players: named by site and username.
  sync = (site: Api.Site, username: string, options: { since?: string; until?: string; full?: boolean; profile_only?: boolean } = {}) =>
    this.request<Api.Job>('POST', `/player/${site}/${encodeURIComponent(username)}/sync`, options)
  players = (site?: Api.Site) => this.request<Api.PlayerList>('GET', '/players', { site })
  player = (site: Api.Site, username: string) => this.request<Api.Player>('GET', `/player/${site}/${encodeURIComponent(username)}`)
  deletePlayer = (site: Api.Site, username: string) => this.request<Api.DeletedPlayer>('DELETE', `/player/${site}/${encodeURIComponent(username)}`)

  // Games
  games = (site: Api.Site, username: string, options: Filters & GameView & { order?: 'newest' | 'oldest'; limit?: number } = {}) =>
    this.request<Api.GameList>('GET', `/player/${site}/${encodeURIComponent(username)}/games`, options)
  /** Follows the `next` link of a page of games. */
  nextGames = async (page: Api.GameList) => (page.next ? this.request<Api.GameList>('GET', page.next) : null)
  exportGames = (site: Api.Site, username: string, format: 'pgn' | 'csv' | 'ndjson', options: Filters & GameView & { columns?: string[]; order?: 'newest' | 'oldest' } = {}) =>
    this.request<string>('GET', `/player/${site}/${encodeURIComponent(username)}/games/export`, { format, ...options })
  /** The same games as `exportGames` with `ndjson`, one at a time as they arrive. */
  eachGame = (site: Api.Site, username: string, options: Filters & GameView & { order?: 'newest' | 'oldest' } = {}) =>
    this.lines<Api.GameSummary>(`/player/${site}/${encodeURIComponent(username)}/games/export`, { format: 'ndjson', ...options })
  moves = (site: Api.Site, username: string, fen: string, options: Omit<Filters, 'colour' | 'fen'> & { by?: 'player' | 'opponent'; at_ply?: number; min_games?: number } = {}) =>
    this.request<Api.PlayerMoves>('GET', `/player/${site}/${encodeURIComponent(username)}/moves`, { fen, ...options })
  openings = (site: Api.Site, username: string, options: Filters & OpeningRule & { by?: 'name' | 'family'; at_ply?: number; min_games?: number; limit?: number } = {}) =>
    this.request<Api.PlayerOpenings>('GET', `/player/${site}/${encodeURIComponent(username)}/openings`, options)
  /** The tree of moves from `fen`, or from the start. */
  tree = (site: Api.Site, username: string, options: Filters & { depth?: number; min_games?: number; top?: number; win_chance?: boolean } = {}) =>
    this.request<Api.PlayerTree>('GET', `/player/${site}/${encodeURIComponent(username)}/tree`, options)
  results = (site: Api.Site, username: string, by: OneOrMore<Api.ResultGroup>, options: Filters & { at_ply?: number; min_games?: number; band?: number; time_zone?: string; session_gap?: number } = {}) =>
    this.request<Api.PlayerResults>('GET', `/player/${site}/${encodeURIComponent(username)}/results`, { by, ...options })
  clock = (site: Api.Site, username: string, options: Filters & MoveFilters & { include?: ('phase' | 'time_left' | 'ply')[]; edges?: number[] } = {}) =>
    this.request<Api.ClockStats>('GET', `/player/${site}/${encodeURIComponent(username)}/clock`, options)
  game = (id: string, options: Omit<GameView, 'include'> & { include?: Exclude<GameExtra, 'moves'>[] } = {}) =>
    this.request<Api.Game>('GET', `/game/${encodeURIComponent(id)}`, options)
  pgn = (id: string, options: { clocks?: boolean; evals?: boolean; source?: Source } = {}) => this.request<string>('GET', `/game/${encodeURIComponent(id)}/pgn`, options)

  // Engine analysis
  analysePlayer = (site: Api.Site, username: string, options: Omit<Filters, 'last'> & AnalysisOptions & { limit?: number } = {}) =>
    this.request<Api.Job>('POST', `/player/${site}/${encodeURIComponent(username)}/analysis`, options)
  analyseGame = (id: string, options: AnalysisOptions = {}) => this.request<Api.Job>('POST', `/game/${encodeURIComponent(id)}/analysis`, options)
  analyseGames = (ids: string[], options: AnalysisOptions = {}) => this.request<Api.Job>('POST', '/games/analysis', options, ids.join('\n'))
  analysis = (id: string, options: AnalysisView = {}) => this.request<Api.GameAnalysis>('GET', `/game/${encodeURIComponent(id)}/analysis`, options)
  /** Every analysed game of a player, one at a time as they arrive. */
  analyses = (site: Api.Site, username: string, options: Filters & AnalysisView & { limit?: number } = {}) =>
    this.lines<Api.GameAnalysisLine>(`/player/${site}/${encodeURIComponent(username)}/analyses`, options)
  scoreLoss = (site: Api.Site, username: string, options: Omit<Filters, 'analysed'> & MoveFilters & {
    unit?: 'cp' | 'win_chance'; cap?: number; by?: Api.ScoreLoss['by']; edges?: number[]; limit?: number; source?: Source
    min_win_chance?: number; max_win_chance?: number
  } = {}) => this.request<Api.ScoreLoss>('GET', `/player/${site}/${encodeURIComponent(username)}/score-loss`, options)
  evaluate = (fen: string, source?: Source, options: { nodes?: number; search?: boolean; win_chance?: boolean } = {}) =>
    this.request<Api.PositionEvaluation>('GET', '/position/evaluation', { fen, source, ...options })
  evaluateMove = (fen: string, move: string, options: { nodes?: number; search?: boolean; source?: Source; win_chance?: boolean } = {}) =>
    this.request<Api.MoveEvaluation>('GET', '/position/move', { fen, move, ...options })
  /** The best few moves: three, unless `limit` says otherwise. With `moves`, those are ranked instead. */
  topMoves = (fen: string, options: { limit?: number; moves?: string[]; nodes?: number; source?: 'any' | 'stockfish'; win_chance?: boolean } = {}) => this.request<Api.TopMoves>('GET', '/position/top-moves', { fen, ...options })
  evaluateMany = (fens: string[], options: { nodes?: number; source?: 'any' | 'stockfish' } = {}) => this.request<Api.Job>('POST', '/positions/evaluation', options, fens.join('\n'))
  batchResults = (jobId: number, options: { source?: Source; win_chance?: boolean } = {}) => this.request<Api.BatchEvaluations>('GET', `/job/${jobId}/evaluations`, options)
  humanMoves = (fen: string, options: { rating?: number; opponent_rating?: number; speed?: 'rapid' | 'blitz'; top?: number } = {}) =>
    this.request<Api.HumanMoves>('GET', '/position/human-moves', { fen, ...options })

  // Lichess data
  opening = (fen: string) => this.request<Api.PositionOpening>('GET', '/position/opening', { fen })
  explorer = (fen: string, options: { database?: 'lichess' | 'masters'; speeds?: string[]; ratings?: number[]; since?: string; until?: string; limit?: number; top_games?: number } = {}) =>
    this.request<Api.Explorer>('GET', '/position/explorer', { fen, ...options })
  tablebase = (fen: string) => this.request<Api.Tablebase>('GET', '/position/tablebase', { fen })
  puzzles = (options: PuzzleFilters & { opening?: string; fen?: string; limit?: number }) => this.request<Api.PuzzleList>('GET', '/puzzles', options)
  /** `exclude` has the IDs of puzzles not to give, such as ones already seen. */
  randomPuzzle = (options: PuzzleFilters & { opening?: string; exclude?: string[] } = {}) => this.request<Api.Puzzle>('GET', '/puzzles/random', options)
  /** Puzzles whose position came up in a player's games. */
  playerPuzzles = (site: Api.Site, username: string, options: Filters & PuzzleFilters & { from_ply?: number; to_ply?: number; solver?: 'player' | 'opponent'; limit?: number } = {}) =>
    this.request<Api.PlayerPuzzles>('GET', `/player/${site}/${encodeURIComponent(username)}/puzzles`, options)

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
