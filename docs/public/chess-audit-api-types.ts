/**
 * Response types for every endpoint. The server is type checked against this file, and the
 * OpenAPI file is generated from it.
 * Times are Unix seconds unless the name ends in `_ms`. Optional fields are left out, never null.
 */

export type Colour = 'white' | 'black'
export type Site = 'chesscom' | 'lichess'
/** Lichess's ultraBullet counts as bullet, and its correspondence as daily. */
export type TimeClass = 'daily' | 'classical' | 'rapid' | 'blitz' | 'bullet'

/** Any response that isn't 2xx or 304. */
export interface ApiError {
  /** Same as the HTTP status. */
  code: number
  message: string
}

// ---------- Players ----------

export interface Player {
  '@id': string
  site: Site
  /** Profile page on the site. */
  url: string
  /** Lower case. */
  username: string
  /** Chess.com only. Stays the same if the username changes. */
  player_id?: number
  title?: string
  name?: string
  avatar?: string
  joined?: number
  last_online?: number
  /** When the last download finished. Missing until one has. */
  synced_at?: number
  games: { total: number; analysed: number; by_time_class: Partial<Record<TimeClass, number>> }
}

export interface PlayerList {
  players: Player[]
}

/** Passed through from the site: Chess.com's player stats, or Lichess's `perfs` and `count`. */
export type PlayerStats = Record<string, unknown>

export interface DeletedPlayer {
  site: Site
  username: string
  /** Games removed. Games another downloaded player also played stay. */
  games_deleted: number
}

// ---------- Games ----------

export interface GamePlayer {
  username: string
  /** Rating after the game. */
  rating?: number
  /** Chess.com's result code, such as win, resigned or timeout. Lichess results are given the same codes. */
  result: string
}

export interface GameSummary {
  '@id': string
  id: string
  site: Site
  /** Game page on the site. */
  url: string
  white: GamePlayer
  black: GamePlayer
  /** Chess.com's own figures, where it had already worked them out. */
  accuracies?: { white?: number; black?: number }
  /** Daily and correspondence games only. */
  start_time?: number
  end_time: number
  time_control: string
  time_class: string
  /** `chess` for standard games, else the variant. */
  rules: string
  rated?: boolean
  /** The site's name for the opening. */
  opening?: { eco?: string; name?: string; url?: string }
  termination?: string
  /** Number of half-moves. */
  plies: number
  analysed: boolean
  /** With the `fen` filter: the half-move at which the game first reached the position. */
  reached_at_ply?: number
}

export interface GameMove {
  /** 1 for the first move. */
  ply: number
  colour: Colour
  san: string
  /** Time left after the move. Live games only. */
  clock_ms?: number
  spent_ms?: number
}

export interface Game extends GameSummary {
  /** Only if the game didn't start from the normal position. */
  initial_fen?: string
  final_fen: string
  tournament?: string
  match?: string
  moves: GameMove[]
}

export interface GameList {
  games: GameSummary[]
  /** The next page. Missing on the last one. */
  next?: string
}

export interface ArchiveList {
  /** Months with stored games, oldest first. */
  archives: {
    year: number
    month: number
    games: number
    /** Chess.com only: when the month was last downloaded. */
    fetched_at?: number
  }[]
}

/** Counts of games, from the downloaded player's side. */
export interface Results {
  games: number
  wins: number
  draws: number
  losses: number
}

export interface PlayerMoves extends Results {
  fen: string
  side_to_move: Colour
  by: 'player' | 'opponent'
  /** Games that ended in this position. */
  ended_here: number
  /** Most played first. Results are always the downloaded player's. */
  moves: (Results & { uci: string; san: string; last_played: number })[]
}

// ---------- Engine analysis ----------

export interface EvaluationLine {
  /** Centipawns for the side to move. Missing when there is a forced mate. */
  cp?: number
  /** Moves to mate. Negative if the side to move gets mated. */
  mate?: number
  /** Stockfish's win, draw and loss estimate per 1000. Our own searches only. */
  wdl?: [win: number, draw: number, loss: number]
  /** Our own searches only. A node limit can stop a search before a lower-ranked line reaches its full depth. */
  depth?: number
  /** The line, in UCI notation. */
  pv: string[]
  /** The same line in SAN. Shorter than `pv` only if a move in it doesn't apply. */
  san: string[]
}

export interface Evaluation {
  source: 'lichess' | 'stockfish'
  engine: string
  depth: number
  nodes: number
  /** Best move first. */
  lines: EvaluationLine[]
}

export interface PositionEvaluation {
  fen: string
  side_to_move: Colour
  /** Why the game is over here. Such positions have no evaluations. */
  terminal?: 'checkmate' | 'stalemate' | 'draw'
  /** Preferred one first. */
  evaluations: Evaluation[]
}

/** The score of one move, for the side that played it. */
export interface MoveScore {
  cp?: number
  mate?: number
  wdl?: [win: number, draw: number, loss: number]
  /** The move ends the game. */
  terminal?: 'checkmate' | 'stalemate' | 'draw'
  /**
   * `ranked_line`: the position's preferred search ranked this move, so it is scored by the same
   * search as the best move. `next_position`: the preferred search of the position after it, turned round.
   */
  from: 'ranked_line' | 'next_position'
  /** 1 for the engine's best move. `ranked_line` only. */
  rank?: number
  source?: 'lichess' | 'stockfish'
  depth?: number
}

/** Material on the board, per side. Kings are not counted. */
export interface Material {
  white: SideMaterial
  black: SideMaterial
}

export interface SideMaterial {
  pawns: number
  /** Knights and bishops 3, rooks 5, queens 9: 31 at the start. */
  pieces: number
}

export interface AnalysedPosition extends PositionEvaluation {
  /** Half-moves played before this position. 0 is the start. */
  ply: number
  legal_moves: number
  material: Material
  /** The move played from here, and its score when known. Missing in the last position. */
  move?: { san: string; uci: string; score?: MoveScore }
  /** The game is still on a named Lichess opening line. */
  in_book: boolean
  /** With 7 or fewer pieces, if Lichess has answered. */
  tablebase?: TablebaseResult
}

export interface GameAnalysis {
  '@id': string
  /** The game this belongs to. */
  game: string
  analysed_at: number
  /** False if a move couldn't be read, so the positions stop early. */
  complete: boolean
  /** The last named Lichess opening the game reached. */
  opening?: Opening
  positions: AnalysedPosition[]
}

export interface MoveEvaluation {
  fen: string
  move: { san: string; uci: string }
  score: MoveScore
  /** The position's own evaluations, preferred first, so the move can be compared with the best. */
  evaluations: Evaluation[]
}

export interface BatchEvaluations {
  job: string
  /** In the order sent. Positions not searched yet have no evaluations. */
  positions: PositionEvaluation[]
}

export interface HumanMoves {
  fen: string
  side_to_move: Colour
  model: string
  rating: number
  opponent_rating: number
  /** Maia-2's expected score for the side to move, from 0 to 1. */
  expected_score: number
  /** Every legal move, most likely first. Probabilities add up to about 1. */
  moves: { uci: string; san: string; probability: number }[]
}

// ---------- Lichess data ----------

export interface Opening {
  eco: string
  name: string
}

export interface PositionOpening {
  fen: string
  /** The position is on a named line. */
  in_book: boolean
  /** Set when a named line ends exactly here. */
  opening?: Opening
}

export interface OpeningList {
  openings: (Opening & { pgn: string; uci: string[]; fen: string })[]
}

export interface Explorer {
  fen: string
  database: 'masters' | 'lichess'
  /** Games from this position, by result. */
  white: number
  draws: number
  black: number
  /** Most played first. */
  moves: { uci: string; san: string; white: number; draws: number; black: number; average_rating?: number }[]
  /** Notable games, highest rated first. */
  top_games: {
    id: string
    url: string
    white: { name: string; rating: number }
    black: { name: string; rating: number }
    /** Missing for a draw. */
    winner?: Colour
    year?: number
    month?: number
  }[]
  opening?: Opening
  /** When Lichess was asked. Answers are kept for a week (masters: a month). */
  fetched_at: number
}

export interface TablebaseResult {
  /** Lichess's own category for the side to move, such as win or cursed-win. */
  category: string
  /** The result under the 50-move rule. Missing if Lichess isn't sure. */
  result?: 'win' | 'draw' | 'loss'
  /** Half-moves to a capture or pawn move. */
  dtz?: number
  /** Half-moves to mate. */
  dtm?: number
}

export interface Tablebase extends TablebaseResult {
  fen: string
  /** Every legal move. `result` is for the side making the move. */
  moves: { san: string; uci: string; result?: 'win' | 'draw' | 'loss' }[]
}

export interface Puzzle {
  '@id': string
  /** Puzzle page on Lichess. */
  url: string
  id: string
  /** The position before the opponent's move. */
  fen: string
  /** The opponent's move, then the solution, in UCI notation. */
  moves: string[]
  /** Puzzle rating. Not comparable with game ratings. */
  rating: number
  /** From -100 to 100. */
  popularity: number
  plays: number
  themes: string[]
  opening_tags: string[]
  /** The game it came from. */
  game_url?: string
}

export interface PuzzleList {
  /** Lowest rated first. */
  puzzles: Puzzle[]
  /** The next page. Missing on the last one. */
  next?: string
}

export interface PuzzleThemes {
  themes: { key: string; name: string; puzzles: number }[]
}

export interface PuzzleOpenings {
  openings: { key: string; name: string; puzzles: number }[]
}

// ---------- Jobs and server ----------

export interface Job {
  '@id': string
  id: number
  kind: 'sync' | 'analysis' | 'evaluate'
  status: 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled'
  /** What was asked for. */
  params: { site?: Site; username?: string; game_id?: string; time_class?: string; limit?: number; full?: boolean; since?: string; positions?: number; checksum?: string }
  /** While running. `stage` is downloading, preparing, searching or tablebase. */
  progress?: { stage: string; done: number; total: number }
  /** When done. Counts of what was downloaded or analysed. */
  result?: Record<string, number>
  /** When failed. */
  error?: string
  created_at: number
  started_at?: number
  finished_at?: number
}

export interface JobList {
  jobs: Job[]
}

export interface Status {
  version: string
  stockfish: boolean
  /** Maia-2 is set up. */
  maia: boolean
  /** False if CHESSCOM_CONTACT isn't set. */
  chesscom_contact: boolean
  /** False if LICHESS_TOKEN isn't set. The opening explorer needs it. */
  lichess_token: boolean
  /** Every request needs an API key. */
  keys_required: boolean
  /** When each Lichess import was made, and its size. Missing if not imported. */
  lichess: {
    openings?: { lines: number; imported_at: number }
    puzzles?: { puzzles: number; imported_at: number }
    evaluations?: { positions: number; imported_at: number }
    /** The puzzle index for finding puzzles by opening or position. */
    puzzle_index?: { puzzles: number; built_at: number; outdated: boolean }
  }
  players: number
  games: number
  games_analysed: number
}

/** An OpenAPI 3.1 document. */
export type OpenApi = Record<string, unknown>
