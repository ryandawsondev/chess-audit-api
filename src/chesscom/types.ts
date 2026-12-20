/**
 * Unofficial TypeScript types for Chess.com's Published-Data API.
 * Written from the official documentation, then corrected against live
 * responses. Rare fields may still be missing,
 * so validate anything you depend on.
 */

/** Seconds since the Unix epoch. Multiply by 1000 for a JavaScript Date. */
export type Timestamp = number
/** Link to another PubAPI resource. */
export type ApiUrl = string
/** Link to a page on www.chess.com. */
export type WebUrl = string

// #region enums
export type Title = 'GM' | 'WGM' | 'IM' | 'WIM' | 'FM' | 'WFM' | 'NM' | 'WNM' | 'CM' | 'WCM'
export type AccountStatus = 'closed' | 'closed:fair_play_violations' | 'basic' | 'premium' | 'mod' | 'staff'
export type Rules = 'chess' | 'chess960' | 'bughouse' | 'kingofthehill' | 'threecheck' | 'crazyhouse'
export type TimeClass = 'daily' | 'rapid' | 'blitz' | 'bullet'
export type Colour = 'white' | 'black'
export type GameResult =
  | 'win'
  | 'checkmated'
  | 'agreed'
  | 'repetition'
  | 'timeout'
  | 'resigned'
  | 'stalemate'
  | 'lose'
  | 'insufficient'
  | '50move'
  | 'abandoned'
  | 'kingofthehill'
  | 'threecheck'
  | 'timevsinsufficient'
  | 'bughousepartnerlose'
  /** Not in the official docs. Both sides get it, and the PGN result is `*`. */
  | 'aborted'
// #endregion enums

// #region players
export interface PlayerProfile {
  '@id': ApiUrl
  url: WebUrl
  username: string
  player_id: number
  title?: Title
  status: AccountStatus
  name?: string
  avatar?: string
  location?: string
  country: ApiUrl
  joined: Timestamp
  last_online: Timestamp
  followers: number
  is_streamer?: boolean
  twitch_url?: string
  fide?: number
  /** Not in the official docs. */
  verified?: boolean
  /** Not in the official docs. */
  league?: string
  /** Not in the official docs. */
  streaming_platforms?: { type: string; channel_url: string }[]
}

export interface TitledPlayers {
  players: string[]
}

export interface GameTypeStats {
  last?: { date: Timestamp; rating: number; rd?: number }
  best?: { date: Timestamp; rating: number; game: WebUrl }
  record?: {
    win: number
    loss: number
    draw: number
    /** Daily game types only. */
    time_per_move?: number
    /** Daily game types only. */
    timeout_percent?: number
  }
  /** Daily game types only. */
  tournament?: { count: number; withdraw: number; points: number; highest_finish: number }
}

export interface RatingRange {
  highest?: { rating: number; date: Timestamp }
  lowest?: { rating: number; date: Timestamp }
}

export interface PuzzleRushScore {
  total_attempts: number
  score: number
}

/** Game-type keys are `<rules>_<time_class>` and only exist once the player has played that type. */
export type PlayerStats = { [K in `${Rules}_${TimeClass}`]?: GameTypeStats } & {
  tactics?: RatingRange
  lessons?: RatingRange
  puzzle_rush?: { daily?: PuzzleRushScore; best?: PuzzleRushScore }
  /** Not in the official docs. */
  fide?: number
}

export interface PlayerOnlineStatus {
  online: boolean
}

export interface PlayerClubs {
  clubs: {
    /** Documented as an API URL, but seen as the same kind of www.chess.com link as `url`. */
    '@id': WebUrl
    name: string
    last_activity: Timestamp
    icon: string
    url: WebUrl
    joined: Timestamp
  }[]
}

export interface PlayerMatch {
  name: string
  url: WebUrl
  '@id': ApiUrl
  club: ApiUrl
}

export interface PlayerMatchResults {
  played_as_white?: GameResult
  played_as_black?: GameResult
}

export interface PlayerMatches {
  /** Occasionally a finished match has neither `board` nor `results`. */
  finished: (PlayerMatch & { board?: ApiUrl; results?: PlayerMatchResults })[]
  in_progress: (PlayerMatch & { board: ApiUrl; results?: PlayerMatchResults })[]
  registered: PlayerMatch[]
}

export type TournamentOutcome = 'winner' | 'eliminated' | 'withdrew' | 'removed'

export interface PlayerTournaments {
  finished: {
    url: WebUrl
    '@id': ApiUrl
    wins: number
    losses: number
    draws: number
    /** Missing on live tournaments. */
    points_awarded?: number
    placement: number
    /** `active` and `registered` are not in the official docs. */
    status: TournamentOutcome | 'active' | 'registered'
    total_players: number
    /** Not in the official docs. */
    time_class?: string
    /** Not in the official docs. */
    type?: string
  }[]
  in_progress: {
    url: WebUrl
    '@id': ApiUrl
    /** Such as `active` or `eliminated`. */
    status: string
    /** Not in the official docs. */
    wins?: number
    /** Not in the official docs. */
    losses?: number
    /** Not in the official docs. */
    draws?: number
    /** Not in the official docs. */
    total_players?: number
  }[]
  registered: {
    url: WebUrl
    '@id': ApiUrl
    status: 'invited' | 'registered'
    /** Not in the official docs. */
    time_class?: string
    /** Not in the official docs. */
    type?: string
  }[]
}
// #endregion players

// #region games
export interface GamePlayer {
  username: string
  /** Rating after the game. */
  rating: number
  result: GameResult
  '@id': ApiUrl
  uuid?: string
}

export interface Accuracies {
  white: number
  black: number
}

/** Daily game in progress. `white` and `black` are profile URLs here, not objects. */
export interface CurrentGame {
  white: ApiUrl
  black: ApiUrl
  url: WebUrl
  fen: string
  pgn: string
  turn: Colour
  /** 0 when the player to move is on vacation. */
  move_by: Timestamp
  draw_offer?: Colour
  last_activity: Timestamp
  start_time: Timestamp
  time_control: string
  time_class: TimeClass
  rules: Rules
  /** Not in the official docs. */
  rated?: boolean
  tournament?: ApiUrl
  match?: ApiUrl
}

export interface ToMoveGame {
  url: WebUrl
  /** 0 when it is not this player's turn. */
  move_by: Timestamp
  draw_offer?: boolean
  last_activity: Timestamp
}

export interface FinishedGame {
  white: GamePlayer
  black: GamePlayer
  accuracies?: Accuracies
  url: WebUrl
  fen: string
  pgn: string
  /** Daily games only. */
  start_time?: Timestamp
  end_time: Timestamp
  time_control: string
  time_class: TimeClass
  rules: Rules
  eco?: WebUrl
  tournament?: ApiUrl
  match?: ApiUrl
  rated?: boolean
  /** Not in the official docs. Seen in monthly archives. */
  uuid?: string
  /** Not in the official docs. Seen in monthly archives. */
  tcn?: string
  /** Not in the official docs. Seen in monthly archives. */
  initial_setup?: string
}

export interface GameList<T> {
  games: T[]
}

export interface GameArchives {
  archives: ApiUrl[]
}
// #endregion games

// #region clubs
export interface ClubProfile {
  '@id': ApiUrl
  /** Not in the official docs. */
  url?: WebUrl
  name: string
  club_id: number
  /** Not in the official docs. Free text. */
  location?: string
  icon?: string
  country: ApiUrl
  average_daily_rating: number
  members_count: number
  created: Timestamp
  last_activity: Timestamp
  visibility: 'public' | 'private'
  join_request: WebUrl
  admin: ApiUrl[]
  description: string
}

export interface ClubMember {
  username: string
  joined: Timestamp
}

export interface ClubMembers {
  weekly: ClubMember[]
  monthly: ClubMember[]
  all_time: ClubMember[]
}

export interface ClubMatch {
  name: string
  '@id': ApiUrl
  opponent: ApiUrl
  time_class: string
}

export interface ClubMatches {
  finished: (ClubMatch & { start_time: Timestamp; result: string })[]
  in_progress: (ClubMatch & { start_time: Timestamp })[]
  /** `start_time` is not in the official docs for this list. */
  registered: (ClubMatch & { start_time?: Timestamp })[]
  /** Not in the official docs. Says when the lists have been shortened. */
  comment?: string
}
// #endregion clubs

// #region tournaments
export interface Tournament {
  name: string
  url: WebUrl
  description: string
  creator: string
  status: 'finished' | 'in_progress' | 'registration'
  finish_time?: Timestamp
  /** Not in the official docs. Tournaments in progress. */
  start_time?: Timestamp
  /** Not in the official docs. Tournaments in progress. */
  current_round?: number
  /** Not in the official docs. Tournaments in progress. Can be 0. */
  total_rounds?: number
  settings: {
    type: string
    rules: Rules
    time_class: TimeClass
    time_control: string
    is_rated: boolean
    is_official: boolean
    is_invite_only: boolean
    initial_group_size: number
    user_advance_count: number
    use_tiebreak: boolean
    allow_vacation: boolean
    winner_places: number
    registered_user_count: number
    games_per_opponent: number
    total_rounds: number
    concurrent_games_per_opponent: number
    /** Not in the official docs. */
    min_rating?: number
    /** Not in the official docs. */
    max_rating?: number
  }
  players: { username: string; status: string }[]
  rounds: ApiUrl[]
}

export interface TournamentRound {
  groups: ApiUrl[]
  players: { username: string; is_advancing?: boolean }[]
}

export interface TournamentRoundGroup {
  fair_play_removals: string[]
  /** The official docs only describe games in progress. Finished games have a different shape. */
  games: ((Omit<CurrentGame, 'match'> & { eco?: WebUrl }) | FinishedGame)[]
  /** `tie_break` was missing from every player in a group still in progress. */
  players: { username: string; points: number; tie_break?: number; is_advancing: boolean }[]
}
// #endregion tournaments

// #region matches
export interface DailyMatchSettings {
  time_class: string
  time_control: string
  /** Usually an empty string. Missing once a match has finished. */
  initial_setup?: string
  rules: Rules
  min_team_players: number
  /** Documented, but usually missing. */
  max_team_players?: number
  min_required_games: number
  min_rating?: number
  max_rating?: number
  autostart: boolean
}

export interface RegistrationPlayer {
  username: string
  /** Documented, but missing during registration. */
  board?: ApiUrl
  /** Missing from a few players. */
  rating?: number
  /** Not a whole number. */
  rd?: number
  timeout_percent: number
  status: string
}

export interface MatchPlayer {
  username: string
  board: ApiUrl
  stats: ApiUrl
  status?: string
  /** Not in the official docs for this phase. */
  timeout_percent?: number
  played_as_white?: GameResult
  played_as_black?: GameResult
}

export interface MatchTeam<P> {
  '@id': ApiUrl
  url?: WebUrl
  name: string
  score: number
  /** Finished matches only. */
  result?: string
  players: P[]
  fair_play_removals?: string[]
  /** Not in the official docs. Seen during registration. */
  locked?: boolean
}

interface MatchBase {
  name: string
  url: WebUrl
  start_time: Timestamp
  boards: number
}

export interface DailyMatchRegistration extends MatchBase {
  status: 'registration'
  /** Not in the official docs. */
  '@id'?: ApiUrl
  /** Documented, but usually missing. */
  description?: string
  settings: DailyMatchSettings
  teams: { team1: MatchTeam<RegistrationPlayer>; team2: MatchTeam<RegistrationPlayer> }
}

export interface DailyMatchStarted extends MatchBase {
  status: 'in_progress' | 'finished'
  /** Not in the official docs. */
  '@id'?: ApiUrl
  /** Not in the official docs. */
  end_time?: Timestamp
  /** Documented, but usually missing. */
  description?: string
  settings: DailyMatchSettings
  teams: { team1: MatchTeam<MatchPlayer>; team2: MatchTeam<MatchPlayer> }
}

export type DailyMatch = DailyMatchRegistration | DailyMatchStarted

export interface LiveMatch extends MatchBase {
  '@id': ApiUrl
  end_time?: Timestamp
  status: string
  settings: {
    rules: Rules
    /** One official example uses "standard", which is not a TimeClass. */
    time_class: string
    /** A number in the official docs. Live responses have a string such as `300` or `300+2`. */
    time_control: string | number
    time_increment: number
    min_team_players: number
    /** Not in the official docs. */
    max_team_players?: number
    min_required_games: number
    autostart: boolean
  }
  teams: { team1: MatchTeam<MatchPlayer>; team2: MatchTeam<MatchPlayer> }
}

export interface MatchBoard {
  /** Keyed by username. An empty array, not an object, before any game has started. */
  board_scores: Record<string, number> | never[]
  games: (Omit<FinishedGame, 'white' | 'black' | 'end_time'> & {
    white: Omit<GamePlayer, 'result'> & { result?: GameResult; team?: ApiUrl }
    black: Omit<GamePlayer, 'result'> & { result?: GameResult; team?: ApiUrl }
    end_time?: Timestamp
  })[]
}
// #endregion matches

// #region countries
export interface CountryProfile {
  '@id': ApiUrl
  name: string
  code: string
}

export interface CountryPlayers {
  players: string[]
  /** Not in the official docs. */
  comment?: string
}

export interface CountryClubs {
  clubs: ApiUrl[]
}
// #endregion countries

// #region other
export interface DailyPuzzle {
  title: string
  url: WebUrl
  publish_time: Timestamp
  fen: string
  pgn: string
  image: string
  /** Not in the official docs. Usually on the random puzzle, not on the daily one. */
  comments?: string
}

/** Not in the official docs. */
export interface StreamerPlatform {
  /** Such as `twitch` or `youtube`. */
  type: string
  channel_url: string
  is_live: boolean
  stream_url?: string
  is_main_live_platform?: boolean
}

export interface Streamers {
  streamers: {
    username: string
    avatar: string
    url: WebUrl
    /** Usually missing. Use `platforms`. */
    twitch_url?: string
    /** Not in the official docs. */
    is_live?: boolean
    /** Not in the official docs. */
    is_community_streamer?: boolean
    /** Not in the official docs. Can be empty. */
    platforms?: StreamerPlatform[]
  }[]
}

export interface LeaderboardTrend {
  direction: number
  delta: number
}

export interface LeaderboardEntry {
  player_id: number
  '@id': ApiUrl
  url: WebUrl
  username: string
  score: number
  /** 1 to 50. */
  rank: number
  // Nothing below is in the official docs.
  name?: string
  title?: string
  status?: string
  avatar?: string
  country?: ApiUrl
  country_id?: number
  flair_code?: string
  win_count?: number
  loss_count?: number
  draw_count?: number
  trend_score?: LeaderboardTrend
  trend_rank?: LeaderboardTrend
}

export type LeaderboardName =
  | 'daily'
  | 'daily960'
  | 'live_rapid'
  | 'live_blitz'
  | 'live_bullet'
  | 'live_bughouse'
  | 'live_blitz960'
  | 'live_threecheck'
  | 'live_crazyhouse'
  | 'live_kingofthehill'
  | 'lessons'
  | 'tactics'

/** Some documented boards are missing from live responses, so every key is optional. */
export type Leaderboards = { [K in LeaderboardName]?: LeaderboardEntry[] } & {
  /** Not in the official docs. */
  rush?: LeaderboardEntry[]
  /** Not in the official docs. */
  battle?: LeaderboardEntry[]
}
// #endregion other
