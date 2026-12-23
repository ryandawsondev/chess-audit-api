/**
 * Response types for every endpoint. The server is type checked against this file, and the
 * OpenAPI file is generated from it.
 * Times are Unix seconds unless the name ends in `_ms`. Optional fields are left out, never null.
 */

export type Colour = 'white' | 'black'
export type Site = 'chesscom' | 'lichess'
/** Lichess's ultraBullet counts as bullet. Daily and correspondence games aren't supported. */
export type TimeClass = 'classical' | 'rapid' | 'blitz' | 'bullet'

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

/** A Chess.com club, or the players who give a country on their profile. */
export type GroupType = 'club' | 'country'

export interface GroupSummary {
  '@id': string
  type: GroupType
  /** The club's name in its address, or the country's two-letter code. */
  id: string
  name: string
  /** Club page on Chess.com. */
  url?: string
  /** Members in the list Chess.com gave. */
  members_count: number
  /** Of those, players downloaded here. */
  downloaded: number
  /** When the member list was read. */
  synced_at: number
}

export interface GroupList {
  groups: GroupSummary[]
}

export interface Group extends GroupSummary {
  /** Clubs only, from here to `visibility`. */
  club_id?: number
  description?: string
  /** Two-letter code. */
  country?: string
  created?: number
  last_activity?: number
  visibility?: string
  /** Most active first: a club's members active this week, then this month, then the rest. */
  members: GroupMember[]
  /** The next page of members. Missing on the last one. */
  next?: string
}

export interface GroupMember {
  username: string
  /** Clubs: when the member was last active. */
  activity?: 'weekly' | 'monthly' | 'all_time'
  /** Clubs: when they joined. */
  joined?: number
  /** The downloaded player, if downloaded. */
  player?: string
  /** Games stored for them. */
  games?: number
}

export interface DeletedGroup {
  type: GroupType
  id: string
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
  end_time: number
  /** As the site writes it, such as `180+2` or `600`. */
  time_control: string
  /** The time control read, in seconds. Missing for games without a clock. */
  clock?: { initial: number; increment: number }
  time_class: string
  /** `chess` for standard games, else the variant. */
  rules: string
  rated?: boolean
  /** The site's name for the opening. */
  opening?: { eco?: string; name?: string; url?: string }
  termination?: string
  /** Only if the game didn't start from the normal position. */
  initial_fen?: string
  /** The event the game belongs to. */
  tournament?: string
  match?: string
  /** Number of half-moves. */
  plies: number
  analysed: boolean
  /** When the analysis finished. */
  analysed_at?: number
  /** When the game was stored, last changed or analysed. Missing for games stored before 0.4.0 and not analysed since. */
  updated_at?: number
  /** With the `fen` filter: the half-move at which the game first reached the position. */
  reached_at_ply?: number
  /** With `include=lichess_opening`: its name on the Lichess list, by `opening_rule`. Missing if it reached no named line. */
  lichess_opening?: ReachedOpening
  /** With `include=phases`: the ply where each starts. */
  phases?: { middlegame?: number; endgame?: number }
  /** With `include=moves` or `fens`: up to `to_ply` half-moves. */
  moves?: GameMove[]
  /** With `include=pgn`. */
  pgn?: string
}

export interface GameMove {
  /** 1 for the first move. */
  ply: number
  colour: Colour
  san: string
  /** Time left after the move. Live games only. */
  clock_ms?: number
  spent_ms?: number
  /** With `include=fens`: the position after the move. Standard games only. */
  fen?: string
}

export interface Game extends GameSummary {
  /** Where the game ended. Missing for a variant game whose site didn't say. */
  final_fen?: string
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

/** With `at_ply`: the games evaluated after that many half-moves, and the player's average win chance there, 0 to 100. */
export interface EvaluatedAt {
  evaluated?: number
  mean_win_chance?: number
}

export interface PlayerMoves extends Results, EvaluatedAt {
  fen: string
  side_to_move: Colour
  by: 'player' | 'opponent'
  /** Games that ended in this position. */
  ended_here: number
  /** Most played first. Results are always the downloaded player's. */
  moves: (Results & EvaluatedAt & { uci: string; san: string; last_played: number; /** Average time taken over the move, in games with clock times. */ mean_ms?: number })[]
}

// ---------- A player's games, counted ----------

export interface TreeMove extends Results {
  uci: string
  san: string
  /** With `win_chance=true`: White's win chance after the move, 0 to 100. Missing if the position hasn't been evaluated. */
  white_win_chance?: number
  /** The moves played next, most played first. */
  moves: TreeMove[]
}

/** The moves played from a position in a player's games, and after them, to a depth. Results are the player's. */
export interface PlayerTree extends Results {
  fen: string
  depth: number
  moves: TreeMove[]
}

/** A spread of times, in ms. */
export interface TimeSpread {
  moves: number
  mean_ms?: number
  /** The middle time, and the ones a tenth and nine tenths of the way up. */
  median_ms?: number
  p10_ms?: number
  p90_ms?: number
}

export interface ClockSide extends TimeSpread {
  /** With `include=phase`. */
  by_phase?: Record<Phase, TimeSpread>
  /** With `include=time_left`: by the share of the starting time left before the move, such as 0-10 for under 10%. */
  by_time_left?: (TimeSpread & { from_percent: number; to_percent: number })[]
  /** With `include=ply`: by the half-moves played before the move, from 0. */
  by_ply?: (TimeSpread & { ply: number })[]
}

/** Time spent on moves in a player's live games with clock times, for them and their opponents. */
export interface ClockStats {
  games: number
  player: ClockSide
  opponent: ClockSide
}

export interface OpeningResults extends Results, EvaluatedAt {
  name: string
  /** With `by=name`. */
  eco?: string
  /** Where the opening's shortest named line ends. */
  fen: string
}

/** A player's standard games by the Lichess opening they went into. */
export interface PlayerOpenings extends Results {
  by: 'name' | 'family'
  /** Games that reached no named line. They are in the totals but in no opening. */
  unnamed: number
  /** Most games first. */
  openings: OpeningResults[]
}

export type ResultGroup = 'ending' | 'previous' | 'colour' | 'time_class' | 'time_control' | 'rules' | 'rated' | 'opponent_rating'
  | 'hour' | 'weekday' | 'date' | 'month' | 'year'

/** A player's results in groups. Aborted games are left out. */
export interface PlayerResults extends Results {
  by: ResultGroup[]
  /**
   * `keys` has the group by each thing asked for, and `key` is the same joined with commas. For `ending` it is the
   * result code of the side that didn't win; for `previous`, `first` in a session, or what the games just before it
   * were, such as `loss_2` after exactly two losses in a row; for `opponent_rating`, the bottom of the band.
   */
  groups: (Results & EvaluatedAt & { key: string; keys: Partial<Record<ResultGroup, string>> })[]
}

/** Moves counted by how much they lost against the best line. */
export interface LossSpread {
  moves: number
  /** With `unit=cp`. */
  mean_cp?: number
  /** With `unit=win_chance`. */
  mean_win_chance?: number
  /** One count per bucket of `edges`. */
  counts: number[]
}

export interface LossSide extends LossSpread {
  /** Keyed by what `by` asked for, such as the phase. */
  groups: Record<string, LossSpread>
}

/** How much each move of a player's analysed games lost, in centipawns or win chance, for them and their opponents. */
export interface ScoreLoss {
  unit: 'cp' | 'win_chance'
  /** Bucket edges: bucket i counts losses from edges[i] up to the next edge, and the last one everything above. */
  edges: number[]
  by: 'phase' | 'time_class' | 'time_control' | 'colour' | 'result' | 'ply' | 'none'
  games: number
  /** Moves with no score to compare. */
  unscored: number
  player: LossSide
  opponent: LossSide
}

/** Lichess puzzles whose position came up in a player's games. */
export interface PlayerPuzzles {
  /** Most games first. */
  puzzles: (Puzzle & { games: { game: string; id: string; ply: number; solver: 'player' | 'opponent' }[] })[]
}

export interface Opponent extends Results {
  username: string
  /** The opponent in this API, if downloaded. */
  player?: string
  /** Their rating in the most recent game, and the mean over all games. */
  rating?: number
  mean_rating?: number
  last_played: number
}

export interface OpponentList {
  /** Most games first. */
  opponents: Opponent[]
}

/** Two players' games against each other. Results are the first player's. */
export interface HeadToHead extends Results {
  player: string
  opponent: string
  as_white: Results
  as_black: Results
  by_time_class: Record<string, Results>
  /** Their games, newest first, up to `limit`. */
  recent: GameSummary[]
}

// ---------- Events ----------

/** A live or arena tournament, or a live team match. Daily ones aren't supported. */
export type EventType = 'tournament' | 'live-match'

export interface EventSummary {
  '@id': string
  type: EventType
  /** Chess.com's ID: the tournament's name in its address, or the match number. */
  id: string
  name: string
  /** Event page on Chess.com. */
  url: string
  /** As Chess.com gives it, such as registration, in_progress or finished. */
  status: string
  time_class?: string
  time_control?: string
  rules?: string
  /** Tournaments only. */
  rated?: boolean
  start_time?: number
  end_time?: number
  /** When the last download finished. Missing until one has. */
  synced_at?: number
  /** Finished games stored. */
  games: number
  /** Of those, games with every position evaluated. */
  analysed: number
}

export interface EventList {
  /** Most recently started first. */
  events: EventSummary[]
}

export interface Event extends EventSummary {
  description?: string
  /** Tournaments: everyone registered, and how they stand, such as winner or eliminated. */
  players?: { username: string; status: string }[]
  /** Tournaments: points in each group of each round, as Chess.com counts them. */
  rounds?: {
    round: number
    groups: { group: number; players: { username: string; points: number; tie_break?: number; advancing: boolean }[] }[]
  }[]
  /** Team matches. */
  boards?: number
  /** Team matches: both teams, with each player's results by colour, as Chess.com's result codes. */
  teams?: {
    name: string
    url?: string
    score: number
    result?: string
    players: { username: string; rating?: number; played_as_white?: string; played_as_black?: string }[]
  }[]
}

export interface EventGame extends GameSummary {
  /** Tournaments: the round and the group within it, from 1. */
  round?: number
  group?: number
  /** Team matches: the board, from 1. */
  board?: number
}

export interface EventGameList {
  /** Oldest first. */
  games: EventGame[]
  /** The next page. Missing on the last one. */
  next?: string
}

export interface DeletedEvent {
  type: EventType
  id: string
  /** Games removed. Games a downloaded player or another event also has stay. */
  games_deleted: number
}

// ---------- Chess.com, read as asked ----------

/** Where a player plays together with others: clubs, and live tournaments and team matches. */
export interface PlayerEvents {
  username: string
  clubs: {
    /** The club in this API. Download its members with its `sync`. */
    '@id': string
    id: string
    name: string
    /** Club page on Chess.com. */
    url: string
    joined: number
    last_activity: number
    /** Its member list has been read here. */
    downloaded: boolean
  }[]
  /** Daily tournaments are left out, except ones in progress: Chess.com doesn't say what kind those are. */
  tournaments: {
    /** The tournament in this API. */
    '@id': string
    id: string
    url: string
    state: 'finished' | 'in_progress' | 'registered'
    /** As Chess.com gives it, such as winner, eliminated or registered. */
    status: string
    wins?: number
    losses?: number
    draws?: number
    placement?: number
    points_awarded?: number
    total_players?: number
    time_class?: string
    downloaded: boolean
  }[]
  /** Live team matches only. */
  matches: {
    /** The match in this API. */
    '@id': string
    type: EventType
    id: string
    name: string
    url: string
    state: 'finished' | 'in_progress' | 'registered'
    /** The player's club in it. */
    club?: string
    board?: number
    /** Chess.com's result codes. */
    played_as_white?: string
    played_as_black?: string
    downloaded: boolean
  }[]
  /** When Chess.com was asked. Answers are kept for 10 minutes. */
  fetched_at: number
}

export interface ChesscomPlayerRef {
  username: string
  /** The downloaded player in this API, if downloaded. */
  player?: string
}

export interface TitledPlayers {
  title: string
  players: ChesscomPlayerRef[]
  fetched_at: number
}

export interface LeaderboardEntry extends ChesscomPlayerRef {
  /** 1 to 50. */
  rank: number
  /** The rating, or the board's own score. */
  score: number
  name?: string
  title?: string
  /** Two-letter code. */
  country?: string
  wins?: number
  losses?: number
  draws?: number
}

export interface Leaderboards {
  /** Keyed by board, such as live_blitz. Boards Chess.com didn't send are left out. */
  leaderboards: Record<string, LeaderboardEntry[]>
  fetched_at: number
}

export interface Streamers {
  streamers: (ChesscomPlayerRef & {
    /** Chess.com profile page. */
    url: string
    avatar?: string
    is_live: boolean
    platforms: { type: string; channel_url: string; is_live: boolean; stream_url?: string }[]
  })[]
  fetched_at: number
}

/** A Chess.com puzzle. Unlike a Lichess one, the solver moves first. */
export interface ChesscomPuzzle {
  title: string
  /** Puzzle page on Chess.com. */
  url: string
  publish_time: number
  /** The position the solver faces. */
  fen: string
  side_to_move: Colour
  /** The solution, in UCI notation, starting with the solver's move. */
  moves: string[]
  /** The same moves in SAN. */
  san: string[]
  /** A picture of the position. */
  image: string
}

// ---------- Engine analysis ----------

export interface EvaluationLine {
  /** Centipawns for the side to move. Missing when there is a forced mate. */
  cp?: number
  /** Moves to mate. Negative if the side to move gets mated. */
  mate?: number
  /** With `win_chance=true`: the score as a win chance for the side to move, 0 to 100, by Lichess's formula. A forced mate is 100 or 0. */
  win_chance?: number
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
  /** With `win_chance=true`: for the side that played the move, 0 to 100. A move that mates is 100, one that draws 50. */
  win_chance?: number
  wdl?: [win: number, draw: number, loss: number]
  /** The move ends the game. */
  terminal?: 'checkmate' | 'stalemate' | 'draw'
  /**
   * `ranked_line`: the position's preferred search ranked this move, so it is scored by the same
   * search as the best move. `next_position`: the preferred search of the position after it, turned round.
   * Either way `mate` counts from before the move.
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

export type Phase = 'opening' | 'middlegame' | 'endgame'

export interface AnalysedPosition extends PositionEvaluation {
  /** Half-moves played before this position. 0 is the start. */
  ply: number
  /** The game's phase here, divided the way Lichess divides games. */
  phase: Phase
  legal_moves: number
  material: Material
  /** The move played from here, and its score when known. Missing in the last position. */
  move?: { san: string; uci: string; score?: MoveScore; /** With `include=clock`: time left after the move, and spent on it. */ clock_ms?: number; spent_ms?: number }
  /** The game is still on a named Lichess opening line. */
  in_book: boolean
  /** With 7 or fewer pieces, if Lichess has answered: the result here and after every legal move. */
  tablebase?: PositionTablebase
}

export interface GameAnalysis {
  '@id': string
  /** The game this belongs to. */
  game: string
  /** Missing if the game hasn't been analysed as a whole, which only `partial=true` shows. */
  analysed_at?: number
  /** False if a move couldn't be read, so the positions stop early. */
  complete: boolean
  /** The Lichess opening, named by `opening_rule`. */
  opening?: ReachedOpening
  /**
   * Where each phase starts, as a ply, divided the way Lichess does: the middlegame at the first position with
   * 10 or fewer pieces (kings and pawns not counted), a sparse back rank, or the armies in contact; the endgame
   * at the first with 6 or fewer. Missing if the game never got there. A game can go from opening to endgame.
   */
  phases: { middlegame?: number; endgame?: number }
  /** With `include=win_chances`: White's win chance at each of `positions`, by its preferred evaluation. Null where there is none. */
  win_chances?: (number | null)[]
  /** From `from_ply` to `to_ply`. Their `evaluations` are empty if `include` leaves them out. */
  positions: AnalysedPosition[]
}

/** One line of a player's analyses: a game analysis with the game's ID. */
export interface GameAnalysisLine extends GameAnalysis {
  id: string
}

export interface MoveEvaluation {
  fen: string
  move: { san: string; uci: string }
  score: MoveScore
  /** The position's own evaluations, preferred first, so the move can be compared with the best. */
  evaluations: Evaluation[]
}

/** The best moves in a position, best first. Fewer than `limit` if there are fewer legal moves. */
export interface TopMoves {
  fen: string
  side_to_move: 'white' | 'black'
  /** Where every score comes from: Lichess's evaluations of the positions after the moves, or our own search. Never mixed. */
  source: 'lichess' | 'stockfish'
  moves: { san: string; uci: string; /** Centipawns, for the side to move. */ cp?: number; /** Moves to mate, negative if the side to move gets mated. */ mate?: number; /** With `win_chance=true`: 0 to 100. */ win_chance?: number; depth: number }[]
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
  /** Every legal move, or the `top` most likely, most likely first. All of them add up to about 1. */
  moves: { uci: string; san: string; probability: number }[]
}

/** Maia-2's view of each move of a game: how likely a player of the mover's rating was to play it. */
export interface GameHumanMoves {
  game: string
  model: string
  /** The ratings asked about: the game's, unless others were given. */
  ratings: { white: number; black: number }
  /** Every position with a move played from it, of those asked for. */
  positions: {
    ply: number
    side_to_move: Colour
    rating: number
    opponent_rating: number
    /** The move played: its probability, and its place among the legal moves, 1 being Maia-2's most likely. */
    move: { san: string; uci: string; probability: number; rank: number }
    /** Maia-2's expected score for the side to move, 0 to 1. */
    expected_score: number
    /** The most likely moves, as many as `top` asked for. */
    moves: { uci: string; san: string; probability: number }[]
  }[]
}

/** What Lichess players of the mover's rating band played in each position of a game. */
export interface GameExplorer {
  game: string
  database: 'masters' | 'lichess'
  /** Lichess speeds counted. Empty for masters. */
  speeds: string[]
  /** Positions from `from_ply`, until the explorer has no games or `plies` is reached. */
  positions: {
    ply: number
    side_to_move: Colour
    /** Lichess rating bands counted, such as 1600 for 1600 to 1799. Empty for masters. */
    ratings: string[]
    /** Games from this position, by result. */
    white: number
    draws: number
    black: number
    /** The move played and how often players in the band played it. Its counts are 0 if none did. */
    move: { san: string; uci: string; white: number; draws: number; black: number }
    /** The most played moves, as many as `top` asked for. */
    moves: { uci: string; san: string; white: number; draws: number; black: number; average_rating?: number }[]
  }[]
  /** False if Lichess stopped answering before the end. `error` says why. */
  complete: boolean
  error?: string
}

// ---------- Lichess data ----------

export interface Opening {
  eco: string
  name: string
}

/** The opening a game went into, and the ply at which it reached the position with that name. */
export interface ReachedOpening extends Opening {
  ply: number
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

export interface PositionTablebase extends TablebaseResult {
  /** Every legal move. `result` is for the side making the move. */
  moves: { san: string; uci: string; result?: 'win' | 'draw' | 'loss' }[]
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
  params: {
    site?: Site; username?: string; game_id?: string; event_type?: EventType; event_id?: string
    group_type?: GroupType; group_id?: string; members?: 'weekly' | 'monthly' | 'all'
    time_class?: string; limit?: number; full?: boolean; since?: string; until?: string; positions?: number; checksum?: string
    /** Only the profile and ratings. */
    profile_only?: boolean
    /** Club or country: which members. */
    offset?: number; downloaded?: boolean
    /** Nodes per search, when deeper than usual. */
    nodes?: number
    /** Every position searched here, even where Lichess has an evaluation. */
    source?: 'stockfish'
    /** Analysis of part of each game. */
    from_ply?: number; to_ply?: number
    tablebase?: boolean
    /** The other game filters given. */
    filters?: Record<string, string>
    /** Analysis of a list of games: how many. */
    games?: number
  }
  /** While running. `stage` is downloading, preparing, searching or finishing. */
  progress?: { stage: string; done: number; total: number }
  /** When done. Counts of what was downloaded or analysed. */
  result?: Record<string, number>
  /** When failed. */
  error?: string
  /** Addresses to tell when the job ends, and whether they have been told. Missing if none were given. */
  callbacks?: { url: string; status: 'waiting' | 'delivered' | 'failed'; delivered_at?: number; error?: string }[]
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
