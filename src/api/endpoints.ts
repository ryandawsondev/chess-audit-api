/**
 * Single source of truth for every endpoint. The server routes requests, checks parameters and
 * applies rate limits from this list. The docs build the sidebar, the endpoint index and the
 * request panels from it, and the OpenAPI file is generated from it.
 * No imports here: the docs load it in the browser.
 */
export interface Param {
  name: string
  description: string
  /** Prefilled in the docs. Leave out for options that start empty. */
  example?: string
  /** Full-match pattern. */
  pattern?: string
  transform?: 'lower' | 'upper'
  /** Whole number between these limits. */
  range?: [min: number, max: number]
  oneOf?: readonly string[]
  /** Comma-separated values, each one of these. */
  someOf?: readonly string[]
  default?: string
  required?: boolean
}

export interface Body {
  description: string
  example: string
  /** Largest body accepted, in bytes. */
  maxBytes: number
}

export interface Endpoint {
  id: string
  group: GroupId
  title: string
  summary: string
  method: 'GET' | 'POST' | 'DELETE'
  /** Path after the server's address. */
  path: string
  /** Parts of the path. Always required. */
  params: Param[]
  /** After the `?`. Optional unless marked required. */
  query: Param[]
  /** Only for sending a list too long for the address. Plain text. */
  body?: Body
  format: 'JSON' | 'PGN' | 'PGN, CSV or NDJSON' | 'Event stream' | 'NDJSON'
  /** The type in chess-audit-api-types.ts that a 2xx reply has, or `string` for files. */
  response: string
  /** Counts against the search limit as well: it may start an engine, or ask Lichess or Chess.com. */
  searches?: boolean
}

export const DEFAULT_BASE_URL = 'http://127.0.0.1:3200'

export const groups = [
  { id: 'players', title: 'Players' },
  { id: 'games', title: 'Games' },
  { id: 'events', title: 'Tournaments and matches' },
  { id: 'analysis', title: 'Engine analysis' },
  { id: 'chesscom', title: 'Chess.com data' },
  { id: 'lichess', title: 'Lichess data' },
  { id: 'jobs', title: 'Jobs and server' }
] as const

export type GroupId = (typeof groups)[number]['id']

export const SITES = ['chesscom', 'lichess'] as const
export const GROUP_TYPES = ['club', 'country'] as const
export const EVENT_TYPES = ['tournament', 'live-match'] as const
export const TITLES = ['GM', 'WGM', 'IM', 'WIM', 'FM', 'WFM', 'NM', 'WNM', 'CM', 'WCM'] as const
export const LEADERBOARDS = ['live_rapid', 'live_blitz', 'live_bullet', 'live_bughouse', 'live_blitz960', 'live_threecheck',
  'live_crazyhouse', 'live_kingofthehill', 'lessons', 'tactics', 'rush', 'battle'] as const
export const TIME_CLASSES = ['classical', 'rapid', 'blitz', 'bullet'] as const
export const JOB_STATUSES = ['queued', 'running', 'cancelling', 'done', 'failed', 'cancelled'] as const
export const EXPLORER_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical'] as const
export const EXPLORER_RATINGS = ['0', '1000', '1200', '1400', '1600', '1800', '2000', '2200', '2500'] as const
/** Node budgets a search can be asked for. The first is the usual one. */
export const NODE_LEVELS = ['50000', '250000', '1000000', '5000000'] as const
/** Columns a CSV of games can have, in their usual order. */
export const CSV_COLUMNS = ['id', 'site', 'url', 'end_time', 'time_class', 'time_control', 'rules', 'rated', 'white', 'white_rating', 'white_result',
  'black', 'black_rating', 'black_result', 'eco', 'opening', 'termination', 'plies', 'analysed'] as const
/** What a player's results can be grouped by. */
export const RESULT_GROUPS = ['ending', 'previous', 'colour', 'time_class', 'time_control', 'rules', 'rated', 'opponent_rating',
  'hour', 'weekday', 'date', 'month', 'year'] as const
export const PHASES = ['opening', 'middlegame', 'endgame'] as const
/** Largest batch evaluation. */
export const MAX_BATCH = 1000
/** Largest opening tree that win chances can be added to: each one is looked up. */
export const MAX_TREE_CHANCES = 2000

const site: Param = { name: 'site', description: 'Where the player plays: chesscom or lichess', example: 'chesscom', oneOf: SITES }
const username: Param = { name: 'username', description: 'Username on that site', example: 'erik', pattern: '[\\w-]{1,50}', transform: 'lower' }
const player = [site, username]
const gameId: Param = { name: 'id', description: 'Game ID, from the game list', example: '', pattern: '[\\w:-]{1,80}' }
const jobId: Param = { name: 'id', description: 'Job ID, from the request that started it', example: '1', pattern: '\\d{1,15}' }
const eventType: Param = { name: 'type', description: 'tournament or live-match (a live team match)', example: 'tournament', oneOf: EVENT_TYPES }
const eventId: Param = { name: 'id', description: 'Chess.com’s ID: the tournament’s name from its address, or the match number', example: '-33rd-chesscom-quick-knockouts-1401-1600', pattern: '[\\w-]{1,200}' }
const event = [eventType, eventId]
const groupType: Param = { name: 'type', description: 'club, or country for the players who give it on their profile', example: 'club', oneOf: GROUP_TYPES }
const groupId: Param = { name: 'id', description: 'The club’s name from its address, or a two-letter country code', example: 'chess-com-developer-community', pattern: '[\\w-]{1,100}' }
const group = [groupType, groupId]
const callback: Param = { name: 'callback', description: 'An address to POST the job to when it ends. Its host must be in CALLBACK_HOSTS: this computer, unless set', pattern: 'https?://\\S{1,500}' }
const winChance: Param = { name: 'win_chance', description: 'Add each score as a win chance from 0 to 100, by Lichess’s formula', oneOf: ['true', 'false'], default: 'false' }
const nodes: Param = { name: 'nodes', description: 'Nodes per Stockfish search. 50000 is the usual; more is deeper and slower', oneOf: NODE_LEVELS, default: '50000' }
const timeClass: Param = { name: 'time_class', description: 'Only these time classes, comma separated', someOf: TIME_CLASSES }
const yesNo = ['true', 'false'] as const
const fen = (example: string): Param => ({ name: 'fen', description: 'Position as a FEN. The two move counters can be left out', example, required: true })
const limit = (fallback: number, max: number, what: string): Param => ({ name: 'limit', description: `${what}, up to ${max}`, range: [1, max], default: String(fallback) })
const month = (name: string, description: string): Param => ({ name, description, pattern: '\\d{4}-(0[1-9]|1[0-2])' })
const minRating: Param = { name: 'min_rating', description: 'Lowest puzzle rating', range: [0, 4000], default: '1000' }
const maxRating: Param = { name: 'max_rating', description: 'Highest puzzle rating', range: [0, 4000], default: '2000' }
const themes: Param = { name: 'themes', description: 'Theme keys, comma separated', pattern: '\\w+(,\\w+){0,19}' }
/** Which puzzles, besides their rating: shared by every way of finding them. */
const puzzleFilters = (plays?: string, popularity?: string): Param[] => [
  { name: 'themes_match', description: 'Whether a puzzle needs any of the themes, or all of them', oneOf: ['any', 'all'], default: 'any' },
  { name: 'without_themes', description: 'Leave out puzzles with any of these themes, comma separated', pattern: '\\w+(,\\w+){0,19}' },
  { name: 'min_plays', description: 'Only puzzles played at least this many times', range: [0, 100_000_000], default: plays },
  { name: 'min_popularity', description: 'Only puzzles at least this popular, on Lichess’s scale up to 100', range: [0, 100], default: popularity }
]
const nameSearch = (what: string): Param => ({ name: 'name', description: `Only ${what} with these words in the name`, pattern: '.{1,100}' })
const opening: Param = { name: 'opening', description: 'Opening tag, from the puzzle openings list', pattern: '[\\w-]{1,100}' }

/** Which of a player's games: shared by every endpoint about them, and by the job that analyses them. */
export const gameFilters: Param[] = [
  timeClass,
  { name: 'time_control', description: 'Only these time controls, comma separated: base seconds and increment such as 180+2 or 600', pattern: '\\d{1,6}(\\+\\d{1,4})?(,\\d{1,6}(\\+\\d{1,4})?){0,19}' },
  { name: 'rated', description: 'Only rated, or only casual, games', oneOf: ['true', 'false'] },
  { name: 'rules', description: 'Only these rules, comma separated: chess for standard games, or a variant such as chess960', pattern: '\\w+(,\\w+){0,19}', transform: 'lower' },
  { name: 'colour', description: 'Only games the player had this colour in', oneOf: ['white', 'black'] },
  { name: 'result', description: 'Only games the player won, drew or lost, comma separated', someOf: ['win', 'draw', 'loss'] },
  { name: 'ending', description: 'Only games that ended these ways, comma separated: the result code of the side that didn’t win, such as timeout or resigned', pattern: '\\w+(,\\w+){0,19}', transform: 'lower' },
  { name: 'eco', description: 'Only games the site gave this ECO code, or one starting with it', pattern: '[A-Ea-e]\\d{0,2}', transform: 'upper' },
  { name: 'opponent', description: 'Only games against this opponent', pattern: '[\\w-]{1,50}', transform: 'lower' },
  { name: 'min_opponent_rating', description: 'Only opponents rated at least this', range: [0, 4000] },
  { name: 'max_opponent_rating', description: 'Only opponents rated at most this', range: [0, 4000] },
  { name: 'min_player_rating', description: 'Only games where the player was rated at least this', range: [0, 4000] },
  { name: 'max_player_rating', description: 'Only games where the player was rated at most this', range: [0, 4000] },
  { name: 'min_plies', description: 'Only games of at least this many half-moves', range: [0, 2000] },
  { name: 'max_plies', description: 'Only games of at most this many half-moves', range: [0, 2000] },
  { name: 'analysed', description: 'Only games that have, or have not, been analysed', oneOf: ['true', 'false'] },
  { name: 'from', description: 'Ended at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'to', description: 'Ended before this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'analysed_after', description: 'Only games analysed at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'updated_after', description: 'Only games stored, changed or analysed at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'skip', description: 'Leave out this many of the most recent games, of those the other filters leave. With last, gives an earlier stretch of games', range: [0, 100_000] },
  { name: 'last', description: 'Only the most recent games, this many, of those the other filters leave', range: [1, 100_000] }
]
/** Only games that reached a position. For endpoints where `fen` doesn't mean something else. */
const reached: Param = { name: 'fen', description: 'Only games that reached this position, in any move order' }
const without = (...names: string[]) => gameFilters.filter((p) => !names.includes(p.name))

/** Which positions of a game. A position is known by the half-moves played before it: 0 is the start, 20 is after 10 moves each. */
const fromPly: Param = { name: 'from_ply', description: 'Start at the position after this many half-moves', range: [0, 2000] }
const toPly: Param = { name: 'to_ply', description: 'Stop at the position after this many half-moves. 20 is after 10 moves each', range: [0, 2000] }
const plies = [fromPly, toPly]
const atPly: Param = { name: 'at_ply', description: 'Add the player’s average win chance after this many half-moves, over the games evaluated there', range: [1, 2000] }
const openingRule: Param = { name: 'opening_rule', description: 'How a game’s Lichess opening is named: book is the last name before the game left the openings list, last is the last name it reached at all', oneOf: ['book', 'last'], default: 'book' }
/** Which moves of the games: shared by the endpoints that count moves. */
const moveFilters: Param[] = [
  ...plies,
  { name: 'phases', description: 'Only moves in these phases of the game, comma separated', someOf: PHASES },
  { name: 'min_clock', description: 'Only moves started with at least this many seconds left', range: [0, 100_000] },
  { name: 'max_clock', description: 'Only moves started with less than this many seconds left', range: [0, 100_000] },
  { name: 'skip_book', description: 'Leave out moves still on a named Lichess opening line', oneOf: ['true', 'false'], default: 'false' }
]
const sources: Param = { name: 'source', description: 'Whose evaluations to use: any prefers Lichess’s, which are usually deeper', oneOf: ['any', 'lichess', 'stockfish'], default: 'any' }
const searchSource: Param = { name: 'source', description: 'any uses Lichess’s evaluations where there are some. stockfish searches every position here, so all come from the same engine', oneOf: ['any', 'stockfish'], default: 'any' }
const search: Param = { name: 'search', description: 'false to use only what is already known, without starting Stockfish', oneOf: ['true', 'false'], default: 'true' }
const byColour: Param = { name: 'colour', description: 'Only positions with this side to move', oneOf: ['white', 'black'] }
const gameView: Param[] = [
  { name: 'include', description: 'What to add to each game, comma separated. fens adds the moves with the position after each', someOf: ['moves', 'fens', 'lichess_opening', 'phases', 'pgn'] },
  { ...fromPly, description: 'With moves or fens: only moves after this many half-moves' },
  { ...toPly, description: 'With moves or fens: only this many half-moves of each game' },
  openingRule
]
const eventFilters: Param[] = [
  { name: 'username', description: 'Only games this player played', pattern: '[\\w-]{1,50}', transform: 'lower' },
  { name: 'round', description: 'Tournaments: only this round', range: [1, 1000] },
  { name: 'group', description: 'Tournaments: only this group of each round', range: [1, 100_000] },
  { name: 'board', description: 'Team matches: only this board', range: [1, 10_000] }
]
const analysisOptions: Param[] = [nodes, searchSource, ...plies, { name: 'tablebase', description: 'Ask Lichess for exact results in endgames', oneOf: ['true', 'false'], default: 'true' }]
const analysisView: Param[] = [
  ...plies,
  { name: 'include', description: 'What to send, comma separated. win_chances is White’s win chance at every position, clock adds the clock to each move', someOf: ['evaluations', 'tablebase', 'clock', 'win_chances'], default: 'evaluations,tablebase' },
  { name: 'partial', description: 'Also show games that have not been analysed as a whole, with whatever is known', oneOf: ['true', 'false'], default: 'false' },
  sources,
  openingRule,
  winChance
]

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const ITALIAN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3'

const list = [
  { id: 'players/sync', group: 'players', title: 'Download a player', summary: 'Fetch a player and their games from Chess.com or Lichess', method: 'POST', path: '/player/{site}/{username}/sync', params: player, query: [
    month('since', 'Only games from this month on, as YYYY-MM'),
    month('until', 'Only games up to this month, as YYYY-MM'),
    { name: 'profile_only', description: 'Only the profile and ratings, no games', oneOf: yesNo, default: 'false' },
    { name: 'full', description: 'Check everything again, not only what is new', oneOf: ['true', 'false'], default: 'false' }
  ], format: 'JSON', response: 'Job' },
  { id: 'players/list', group: 'players', title: 'List of players', summary: 'Every downloaded player', method: 'GET', path: '/players', params: [], query: [
    { name: 'site', description: 'Only players from this site', oneOf: SITES },
    { name: 'username', description: 'Only usernames with this in them', pattern: '[\\w-]{1,50}', transform: 'lower' }
  ], format: 'JSON', response: 'PlayerList' },
  { id: 'players/profile', group: 'players', title: 'Player', summary: 'Account details and game counts', method: 'GET', path: '/player/{site}/{username}', params: player, query: [], format: 'JSON', response: 'Player' },
  { id: 'players/stats', group: 'players', title: 'Player stats', summary: 'Ratings and records, as the site gives them', method: 'GET', path: '/player/{site}/{username}/stats', params: player, query: [], format: 'JSON', response: 'PlayerStats' },
  { id: 'players/delete', group: 'players', title: 'Delete a player', summary: 'Remove a player and the games only they had', method: 'DELETE', path: '/player/{site}/{username}', params: player, query: [], format: 'JSON', response: 'DeletedPlayer' },
  { id: 'players/events', group: 'players', title: 'Player’s clubs and events', summary: 'The clubs, tournaments and team matches a Chess.com player is in', method: 'GET', path: '/player/{site}/{username}/events', params: player, query: [
    { name: 'include', description: 'Which lists to read, comma separated. The others are left empty', someOf: ['clubs', 'tournaments', 'matches'], default: 'clubs,tournaments,matches' },
    { name: 'state', description: 'Only tournaments and matches in these states, comma separated', someOf: ['in_progress', 'registered', 'finished'] }
  ], format: 'JSON', response: 'PlayerEvents', searches: true },
  { id: 'players/group-sync', group: 'players', title: 'Download a club or country', summary: 'Download the players of a Chess.com club or country', method: 'POST', path: '/group/{type}/{id}/sync', params: group, query: [
    { name: 'members', description: 'Clubs: only members active this week, this month, or all', oneOf: ['weekly', 'monthly', 'all'], default: 'all' },
    { name: 'downloaded', description: 'Only members who are, or are not, downloaded already', oneOf: yesNo },
    { name: 'limit', description: 'How many players to download, most active first, up to 1000. 0 only reads the member list', range: [0, 1000], default: '100' },
    { name: 'offset', description: 'Members to pass over first, of those the other options leave', range: [0, 10_000_000], default: '0' },
    month('since', 'Each player: only games from this month on, as YYYY-MM'),
    month('until', 'Each player: only games up to this month, as YYYY-MM')
  ], format: 'JSON', response: 'Job' },
  { id: 'players/groups', group: 'players', title: 'List of clubs and countries', summary: 'Every club and country whose members were read', method: 'GET', path: '/groups', params: [], query: [
    { name: 'type', description: 'Only clubs, or only countries', oneOf: GROUP_TYPES }
  ], format: 'JSON', response: 'GroupList' },
  { id: 'players/group', group: 'players', title: 'Club or country', summary: 'Its details and members, and which of them are downloaded', method: 'GET', path: '/group/{type}/{id}', params: group, query: [
    { name: 'downloaded', description: 'Only members who are, or are not, downloaded', oneOf: ['true', 'false'] },
    { name: 'activity', description: 'Clubs: only members last active in these spans, comma separated', someOf: ['weekly', 'monthly', 'all_time'] },
    { name: 'username', description: 'Only usernames with this in them', pattern: '[\\w-]{1,50}', transform: 'lower' },
    limit(100, 1000, 'Members per page'),
    { name: 'offset', description: 'Members to skip. Use the `next` link instead of building this', range: [0, 10_000_000] }
  ], format: 'JSON', response: 'Group' },
  { id: 'players/group-delete', group: 'players', title: 'Delete a club or country', summary: 'Forget its member list. The players stay', method: 'DELETE', path: '/group/{type}/{id}', params: group, query: [], format: 'JSON', response: 'DeletedGroup' },

  { id: 'games/list', group: 'games', title: 'List of games', summary: 'A player’s games, newest first', method: 'GET', path: '/player/{site}/{username}/games', params: player, query: [
    ...gameFilters,
    reached,
    ...gameView,
    { name: 'order', description: 'Newest or oldest first', oneOf: ['newest', 'oldest'], default: 'newest' },
    limit(50, 200, 'Games per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~[\\w:-]+' }
  ], format: 'JSON', response: 'GameList' },
  { id: 'games/export', group: 'games', title: 'Export games', summary: 'Many games as one PGN, CSV or NDJSON file', method: 'GET', path: '/player/{site}/{username}/games/export', params: player, query: [
    { name: 'format', description: 'File format. ndjson is one game per line, as in the list of games', oneOf: ['pgn', 'csv', 'ndjson'], default: 'pgn' },
    { name: 'columns', description: 'CSV: which columns, comma separated, in the order wanted. Default: all', someOf: CSV_COLUMNS },
    { name: 'order', description: 'Newest or oldest first', oneOf: ['newest', 'oldest'], default: 'oldest' },
    ...gameView.map((p) => ({ ...p, description: `NDJSON: ${p.description}` })),
    ...gameFilters,
    reached
  ], format: 'PGN, CSV or NDJSON', response: 'string' },
  { id: 'games/archives', group: 'games', title: 'Games by month', summary: 'How many games are stored for each month', method: 'GET', path: '/player/{site}/{username}/games/archives', params: player, query: [...gameFilters, reached], format: 'JSON', response: 'ArchiveList' },
  { id: 'games/moves', group: 'games', title: 'Moves from a position', summary: 'What a player, or their opponents, played from a position', method: 'GET', path: '/player/{site}/{username}/moves', params: player, query: [
    fen(START),
    { name: 'by', description: 'Whose moves: the player’s, or their opponents’', oneOf: ['player', 'opponent'], default: 'player' },
    atPly,
    { name: 'min_games', description: 'Leave out moves played in fewer games', range: [1, 100_000], default: '1' },
    ...without('colour')
  ], format: 'JSON', response: 'PlayerMoves' },
  { id: 'games/tree', group: 'games', title: 'Opening tree', summary: 'The moves played from a position in a player’s games, and after them', method: 'GET', path: '/player/{site}/{username}/tree', params: player, query: [
    ...gameFilters,
    { name: 'fen', description: 'Where the tree starts, in any move order. Default: the starting position' },
    { name: 'depth', description: 'Half-moves from there, up to 20', range: [1, 20], default: '4' },
    { name: 'min_games', description: 'Leave out moves played in fewer games', range: [1, 100_000], default: '1' },
    { name: 'top', description: 'Only the most played moves in each position, this many', range: [1, 100] },
    { name: 'win_chance', description: `Add White’s win chance after each move, where it has been evaluated. For trees of up to ${MAX_TREE_CHANCES} moves`, oneOf: yesNo, default: 'false' }
  ], format: 'JSON', response: 'PlayerTree' },
  { id: 'games/clock', group: 'games', title: 'Clock use', summary: 'Time spent on moves, by phase, time left or move number, for a player and their opponents', method: 'GET', path: '/player/{site}/{username}/clock', params: player, query: [
    ...gameFilters,
    reached,
    ...moveFilters,
    { name: 'include', description: 'What to break the times down by, comma separated', someOf: ['phase', 'time_left', 'ply'], default: 'phase,time_left' },
    { name: 'edges', description: 'Where the bands of time left start, in per cent of the starting time, comma separated and going up', pattern: '\\d{1,3}(,\\d{1,3}){0,19}', default: '0,10,25,50,75' }
  ], format: 'JSON', response: 'ClockStats' },
  { id: 'games/openings', group: 'games', title: 'Results by opening', summary: 'The Lichess openings a player’s games went into, and how those games ended', method: 'GET', path: '/player/{site}/{username}/openings', params: player, query: [
    { name: 'by', description: 'Count by full name, or by family: the name up to its colon', oneOf: ['name', 'family'], default: 'name' },
    openingRule,
    atPly,
    { name: 'min_games', description: 'Leave out openings with fewer games', range: [1, 100_000], default: '1' },
    { name: 'limit', description: 'Only the most played openings, this many', range: [1, 10_000] },
    ...gameFilters,
    reached
  ], format: 'JSON', response: 'PlayerOpenings' },
  { id: 'games/results', group: 'games', title: 'Results in groups', summary: 'A player’s results by how games ended, when they were played, or what came before', method: 'GET', path: '/player/{site}/{username}/results', params: player, query: [
    { name: 'by', description: 'What to group by. Several, comma separated, make a group for each combination', someOf: RESULT_GROUPS, default: 'ending' },
    atPly,
    { name: 'min_games', description: 'Leave out groups with fewer games', range: [1, 100_000], default: '1' },
    { name: 'band', description: 'For opponent_rating: how many points wide each group is', range: [1, 1000], default: '100' },
    { name: 'time_zone', description: 'For hour, weekday, date, month and year: a time zone name', pattern: '[\\w+/-]{1,64}', default: 'UTC' },
    { name: 'session_gap', description: 'For previous: games ending within this many seconds of each other are in the same session', range: [1, 604_800], default: '3600' },
    ...gameFilters,
    reached
  ], format: 'JSON', response: 'PlayerResults' },
  { id: 'games/opponents', group: 'games', title: 'Opponents', summary: 'Who a player has played, and how it went', method: 'GET', path: '/player/{site}/{username}/opponents', params: player, query: [
    ...gameFilters,
    reached,
    { name: 'order', description: 'What to put first: most games, most recently played, or highest rated in their last game', oneOf: ['games', 'recent', 'rating'], default: 'games' },
    { name: 'min_games', description: 'Leave out opponents with fewer games', range: [1, 100_000], default: '1' },
    limit(100, 1000, 'Opponents')
  ], format: 'JSON', response: 'OpponentList' },
  { id: 'games/head-to-head', group: 'games', title: 'Head to head', summary: 'A player’s games against one opponent', method: 'GET', path: '/player/{site}/{username}/vs/{opponent}', params: [...player,
    { name: 'opponent', description: 'The opponent’s username on the same site', example: 'alice', pattern: '[\\w-]{1,50}', transform: 'lower' }
  ], query: [...without('opponent'), reached, { name: 'limit', description: 'Recent games to list, up to 200', range: [0, 200], default: '50' }], format: 'JSON', response: 'HeadToHead' },
  { id: 'games/game', group: 'games', title: 'Game', summary: 'One game, with moves and clock times', method: 'GET', path: '/game/{id}', params: [gameId], query: [
    { name: 'include', description: 'What to add, comma separated. fens is the position after each move', someOf: ['fens', 'lichess_opening', 'phases', 'pgn'] },
    { ...fromPly, description: 'Only moves after this many half-moves' },
    { ...toPly, description: 'Only this many half-moves' },
    openingRule
  ], format: 'JSON', response: 'Game' },
  { id: 'games/pgn', group: 'games', title: 'Game PGN', summary: 'One game as a PGN file', method: 'GET', path: '/game/{id}/pgn', params: [gameId], query: [
    { name: 'clocks', description: 'false to leave out the clock times', oneOf: yesNo, default: 'true' },
    { name: 'evals', description: 'Write White’s score after each move, where it is known, as [%eval] comments', oneOf: yesNo, default: 'false' },
    sources
  ], format: 'PGN', response: 'string' },

  { id: 'events/sync', group: 'events', title: 'Download an event', summary: 'Fetch a Chess.com tournament or team match and every finished game in it', method: 'POST', path: '/event/{type}/{id}/sync', params: event, query: [
    { name: 'full', description: 'Download a finished event again', oneOf: ['true', 'false'], default: 'false' }
  ], format: 'JSON', response: 'Job' },
  { id: 'events/list', group: 'events', title: 'List of events', summary: 'Every downloaded tournament and match', method: 'GET', path: '/events', params: [], query: [
    { name: 'type', description: 'Only this kind of event', oneOf: EVENT_TYPES },
    { name: 'status', description: 'Only events with this status, such as finished', pattern: '\\w{1,50}', transform: 'lower' },
    timeClass,
    nameSearch('events')
  ], format: 'JSON', response: 'EventList' },
  { id: 'events/event', group: 'events', title: 'Event', summary: 'An event with its standings or teams', method: 'GET', path: '/event/{type}/{id}', params: event, query: [
    { name: 'include', description: 'Which of the long lists to send, comma separated', someOf: ['players', 'rounds', 'teams'], default: 'players,rounds,teams' }
  ], format: 'JSON', response: 'Event' },
  { id: 'events/games', group: 'events', title: 'Event games', summary: 'The finished games of an event, oldest first', method: 'GET', path: '/event/{type}/{id}/games', params: event, query: [
    { name: 'analysed', description: 'Only games that have, or have not, been analysed', oneOf: ['true', 'false'] },
    ...eventFilters,
    ...gameView,
    limit(50, 200, 'Games per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~[\\w:-]+' }
  ], format: 'JSON', response: 'EventGameList' },
  { id: 'events/delete', group: 'events', title: 'Delete an event', summary: 'Remove an event and the games only it had', method: 'DELETE', path: '/event/{type}/{id}', params: event, query: [], format: 'JSON', response: 'DeletedEvent' },

  { id: 'analysis/start-player', group: 'analysis', title: 'Analyse a player’s games', summary: 'Analyse the most recent games', method: 'POST', path: '/player/{site}/{username}/analysis', params: player, query: [
    limit(100, 1000, 'How many recent games, of those the filters leave'),
    ...analysisOptions,
    ...without('last'),
    reached
  ], format: 'JSON', response: 'Job' },
  { id: 'analysis/start-game', group: 'analysis', title: 'Analyse one game', summary: 'Analyse a single game', method: 'POST', path: '/game/{id}/analysis', params: [gameId], query: analysisOptions, format: 'JSON', response: 'Job' },
  { id: 'analysis/start-games', group: 'analysis', title: 'Analyse a list of games', summary: 'Analyse the games you name, in the order given', method: 'POST', path: '/games/analysis', params: [], query: analysisOptions, body: {
    description: `One game ID per line, up to ${MAX_BATCH}`,
    example: '8fd45e96-d74f-11f1-aff3-2bec8d01000b',
    maxBytes: 128 * 1024
  }, format: 'JSON', response: 'Job' },
  { id: 'analysis/start-event', group: 'analysis', title: 'Analyse an event', summary: 'Analyse the games of a downloaded tournament or match', method: 'POST', path: '/event/{type}/{id}/analysis', params: event, query: [limit(100, 1000, 'How many of the most recent games'), ...eventFilters, ...analysisOptions], format: 'JSON', response: 'Job' },
  { id: 'analysis/game', group: 'analysis', title: 'Game analysis', summary: 'Every position of a game, with its evaluations', method: 'GET', path: '/game/{id}/analysis', params: [gameId], query: analysisView, format: 'JSON', response: 'GameAnalysis' },
  { id: 'analysis/player-analyses', group: 'analysis', title: 'A player’s analyses', summary: 'Every analysed game of a player, one per line, in the order they were analysed', method: 'GET', path: '/player/{site}/{username}/analyses', params: player, query: [
    ...without('analysed'),
    reached,
    { name: 'limit', description: 'At most this many games', range: [1, 100_000] },
    ...analysisView
  ], format: 'NDJSON', response: 'GameAnalysisLine' },
  { id: 'analysis/score-loss', group: 'analysis', title: 'Score loss', summary: 'How much each move of a player’s analysed games lost, counted in buckets, for them and their opponents', method: 'GET', path: '/player/{site}/{username}/score-loss', params: player, query: [
    ...without('analysed'),
    reached,
    ...moveFilters,
    sources,
    { name: 'unit', description: 'Count centipawns, or win chance from 0 to 100, lost', oneOf: ['cp', 'win_chance'], default: 'cp' },
    { name: 'min_win_chance', description: 'Only moves played with at least this win chance, for the side moving', range: [0, 100] },
    { name: 'max_win_chance', description: 'Only moves played with less than this win chance', range: [0, 101] },
    { name: 'cap', description: 'With cp: count mates and bigger scores as this many centipawns', range: [100, 100_000], default: '1000' },
    { name: 'by', description: 'Also count in these groups, or not. result is the game’s for the player, and colour is the side moving', oneOf: ['phase', 'time_class', 'time_control', 'colour', 'result', 'ply', 'none'], default: 'phase' },
    { name: 'edges', description: 'Bucket edges in the unit, comma separated and going up. Default: 0,1,10,25,50,100,200,300,500 centipawns, or 0,1,2,5,10,15,20,30,50 win chance', pattern: '\\d{1,4}(,\\d{1,4}){0,19}' },
    limit(500, 5000, 'How many of the most recent analysed games')
  ], format: 'JSON', response: 'ScoreLoss' },
  { id: 'analysis/position', group: 'analysis', title: 'Evaluate a position', summary: 'Evaluations of any position', method: 'GET', path: '/position/evaluation', params: [], query: [
    fen(ITALIAN),
    { name: 'source', description: 'Which evaluations to return', oneOf: ['any', 'lichess', 'stockfish'], default: 'any' },
    nodes,
    search,
    winChance
  ], format: 'JSON', response: 'PositionEvaluation', searches: true },
  { id: 'analysis/move', group: 'analysis', title: 'Evaluate a move', summary: 'The score of one move, for the side playing it', method: 'GET', path: '/position/move', params: [], query: [
    fen(ITALIAN),
    { name: 'move', description: 'The move, in SAN (Nf6) or UCI (g8f6)', example: 'Nf6', pattern: '[\\w+#=-]{2,10}', required: true },
    nodes,
    search,
    sources,
    winChance
  ], format: 'JSON', response: 'MoveEvaluation', searches: true },
  { id: 'analysis/top-moves', group: 'analysis', title: 'Top moves', summary: 'The best few moves in a position', method: 'GET', path: '/position/top-moves', params: [], query: [
    fen(ITALIAN),
    limit(3, 10, 'Moves'),
    { name: 'moves', description: 'Rank these moves only, comma separated, in SAN or UCI. All of them are listed, whatever the limit', pattern: '[\\w+#=-]{2,10}(,[\\w+#=-]{2,10}){0,19}' },
    nodes,
    { ...searchSource, description: 'any scores the moves with Lichess’s evaluations if it has one for each. stockfish always uses the search made here' },
    winChance
  ], format: 'JSON', response: 'TopMoves', searches: true },
  { id: 'analysis/start-batch', group: 'analysis', title: 'Evaluate many positions', summary: 'Evaluate a list of positions as a job', method: 'POST', path: '/positions/evaluation', params: [], query: [nodes, searchSource], body: {
    description: `One FEN per line, up to ${MAX_BATCH}`,
    example: `${START}\n${ITALIAN}`,
    maxBytes: 256 * 1024
  }, format: 'JSON', response: 'Job' },
  { id: 'analysis/batch', group: 'analysis', title: 'Batch results', summary: 'The evaluations from a batch job', method: 'GET', path: '/job/{id}/evaluations', params: [jobId], query: [sources, winChance], format: 'JSON', response: 'BatchEvaluations' },
  { id: 'analysis/game-human-moves', group: 'analysis', title: 'Likely human moves in a game', summary: 'How likely each move of a game was for a player of the mover’s rating', method: 'GET', path: '/game/{id}/human-moves', params: [gameId], query: [
    { name: 'speed', description: 'Which Maia-2 model. Default: blitz for blitz and bullet games, else rapid', oneOf: ['rapid', 'blitz'] },
    { name: 'white_rating', description: 'White’s rating. Default: the game’s', range: [0, 4000] },
    { name: 'black_rating', description: 'Black’s rating. Default: the game’s', range: [0, 4000] },
    ...plies,
    byColour,
    { name: 'top', description: 'Most likely moves to list in each position, up to 20', range: [0, 20], default: '3' }
  ], format: 'JSON', response: 'GameHumanMoves', searches: true },
  { id: 'analysis/human-moves', group: 'analysis', title: 'Likely human moves', summary: 'How likely a player of a given rating is to play each move', method: 'GET', path: '/position/human-moves', params: [], query: [
    fen(ITALIAN),
    { name: 'rating', description: 'The rating of the player to move', range: [0, 4000], default: '1500' },
    { name: 'opponent_rating', description: 'Their opponent’s rating. Default: the same', range: [0, 4000] },
    { name: 'speed', description: 'Which Maia-2 model', oneOf: ['rapid', 'blitz'], default: 'rapid' },
    { name: 'top', description: 'Only the most likely moves, this many. Default: every legal move', range: [1, 250] }
  ], format: 'JSON', response: 'HumanMoves', searches: true },

  { id: 'chesscom/titled', group: 'chesscom', title: 'Titled players', summary: 'Every Chess.com account with a title', method: 'GET', path: '/chesscom/titled/{title}', params: [
    { name: 'title', description: 'The title', example: 'GM', oneOf: TITLES, transform: 'upper' }
  ], query: [
    { name: 'downloaded', description: 'Only players who are, or are not, downloaded', oneOf: yesNo }
  ], format: 'JSON', response: 'TitledPlayers', searches: true },
  { id: 'chesscom/leaderboards', group: 'chesscom', title: 'Leaderboards', summary: 'The top 50 on each Chess.com leaderboard', method: 'GET', path: '/chesscom/leaderboards', params: [], query: [
    { name: 'boards', description: 'Only these boards, comma separated', someOf: LEADERBOARDS },
    { name: 'country', description: 'Only players from this country, as a two-letter code', pattern: '[A-Za-z]{2}', transform: 'upper' },
    limit(50, 50, 'Players on each board')
  ], format: 'JSON', response: 'Leaderboards', searches: true },
  { id: 'chesscom/streamers', group: 'chesscom', title: 'Streamers', summary: 'Chess.com’s streamers, and who is live', method: 'GET', path: '/chesscom/streamers', params: [], query: [
    { name: 'live', description: 'Only streamers who are, or are not, live', oneOf: ['true', 'false'] },
    { name: 'platform', description: 'Only streamers on this platform, such as twitch or youtube', pattern: '\\w{1,30}', transform: 'lower' }
  ], format: 'JSON', response: 'Streamers', searches: true },
  { id: 'chesscom/puzzle-daily', group: 'chesscom', title: 'Daily puzzle', summary: 'Chess.com’s puzzle of the day', method: 'GET', path: '/chesscom/puzzles/daily', params: [], query: [], format: 'JSON', response: 'ChesscomPuzzle', searches: true },
  { id: 'chesscom/puzzle-random', group: 'chesscom', title: 'Random Chess.com puzzle', summary: 'One of Chess.com’s puzzles, at random', method: 'GET', path: '/chesscom/puzzles/random', params: [], query: [], format: 'JSON', response: 'ChesscomPuzzle', searches: true },

  { id: 'lichess/game-explorer', group: 'lichess', title: 'A game in the explorer', summary: 'What Lichess players of each mover’s rating played in each position of a game', method: 'GET', path: '/game/{id}/explorer', params: [gameId], query: [
    { ...fromPly, default: '0' },
    { name: 'plies', description: 'How many positions from there, up to 60', range: [1, 60], default: '20' },
    byColour,
    { name: 'database', description: 'Lichess games at the players’ level, or masters’ over-the-board games', oneOf: ['lichess', 'masters'], default: 'lichess' },
    { name: 'speeds', description: 'Lichess speeds, comma separated. Default: the game’s', someOf: EXPLORER_SPEEDS },
    { name: 'ratings', description: 'Lichess rating bands, comma separated. Default: the band of each mover’s rating', someOf: EXPLORER_RATINGS },
    month('since', 'Explorer games from this month on, as YYYY-MM. Masters: from that year'),
    month('until', 'Explorer games up to this month, as YYYY-MM. Masters: up to that year'),
    { name: 'top', description: 'Most played moves to list in each position, up to 20', range: [0, 20], default: '5' }
  ], format: 'JSON', response: 'GameExplorer', searches: true },
  { id: 'lichess/player-puzzles', group: 'lichess', title: 'Puzzles from a player’s games', summary: 'Lichess puzzles whose position came up in a player’s games', method: 'GET', path: '/player/{site}/{username}/puzzles', params: player, query: [
    ...gameFilters,
    reached,
    { ...fromPly, description: 'Only puzzles met after at least this many half-moves' },
    { ...toPly, description: 'Only puzzles met after at most this many half-moves' },
    { name: 'solver', description: 'Only puzzles the player, or their opponent, was the one to solve', oneOf: ['player', 'opponent'] },
    themes,
    { ...minRating, default: '0' },
    { ...maxRating, default: '4000' },
    ...puzzleFilters(),
    limit(50, 500, 'Puzzles')
  ], format: 'JSON', response: 'PlayerPuzzles' },
  { id: 'lichess/opening', group: 'lichess', title: 'Opening of a position', summary: 'Whether a position is in the openings list', method: 'GET', path: '/position/opening', params: [], query: [fen(ITALIAN)], format: 'JSON', response: 'PositionOpening' },
  { id: 'lichess/openings', group: 'lichess', title: 'Search openings', summary: 'Named opening lines', method: 'GET', path: '/openings', params: [], query: [
    { name: 'name', description: 'Words in the name', example: 'Italian', pattern: '.{1,100}' },
    { name: 'eco', description: 'ECO code, or the start of one', pattern: '[A-Ea-e]\\d{0,2}', transform: 'upper' },
    { name: 'moves', description: 'Only lines that start with these moves, in UCI, comma separated', pattern: '[a-h][1-8][a-h][1-8](,[a-h][1-8][a-h][1-8]){0,39}' },
    limit(50, 200, 'Lines')
  ], format: 'JSON', response: 'OpeningList' },
  { id: 'lichess/explorer', group: 'lichess', title: 'Opening explorer', summary: 'How often each move was played, and the results', method: 'GET', path: '/position/explorer', params: [], query: [
    fen(ITALIAN),
    { name: 'database', description: 'Masters’ over-the-board games, or Lichess games', oneOf: ['lichess', 'masters'], default: 'lichess' },
    { name: 'speeds', description: 'Lichess only. Game speeds, comma separated', someOf: EXPLORER_SPEEDS },
    { name: 'ratings', description: 'Lichess only. Rating groups, comma separated, each the bottom of its range', someOf: EXPLORER_RATINGS },
    month('since', 'Games from this month on, as YYYY-MM. Masters: from that year'),
    month('until', 'Games up to this month, as YYYY-MM. Masters: up to that year'),
    limit(12, 50, 'Moves'),
    { name: 'top_games', description: 'Notable games to list, up to 15. Lichess may give fewer', range: [0, 15], default: '5' }
  ], format: 'JSON', response: 'Explorer', searches: true },
  { id: 'lichess/tablebase', group: 'lichess', title: 'Endgame tablebase', summary: 'Exact result with 7 or fewer pieces', method: 'GET', path: '/position/tablebase', params: [], query: [fen('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')], format: 'JSON', response: 'Tablebase', searches: true },
  { id: 'lichess/puzzle', group: 'lichess', title: 'Puzzle', summary: 'One puzzle by its ID', method: 'GET', path: '/puzzle/{id}', params: [{ name: 'id', description: 'Lichess puzzle ID', example: '00008', pattern: '\\w{1,10}' }], query: [], format: 'JSON', response: 'Puzzle' },
  { id: 'lichess/puzzles', group: 'lichess', title: 'Find puzzles', summary: 'Puzzles from an opening, or from a position', method: 'GET', path: '/puzzles', params: [], query: [
    { ...opening, example: 'Italian_Game' },
    { name: 'fen', description: 'Puzzles that start from this position, after the opponent’s move' },
    themes, minRating, maxRating, ...puzzleFilters(),
    limit(20, 100, 'Puzzles per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~\\w+' }
  ], format: 'JSON', response: 'PuzzleList' },
  { id: 'lichess/puzzle-random', group: 'lichess', title: 'Random puzzle', summary: 'A puzzle by theme, opening and rating', method: 'GET', path: '/puzzles/random', params: [], query: [
    { ...themes, example: 'fork' }, opening, minRating, maxRating, ...puzzleFilters('100', '50'),
    { name: 'exclude', description: 'Puzzle IDs not to give, comma separated, such as ones already seen', pattern: '\\w{1,10}(,\\w{1,10}){0,499}' }
  ], format: 'JSON', response: 'Puzzle' },
  { id: 'lichess/puzzle-themes', group: 'lichess', title: 'Puzzle themes', summary: 'Every theme and how many puzzles it has', method: 'GET', path: '/puzzles/themes', params: [], query: [nameSearch('themes')], format: 'JSON', response: 'PuzzleThemes' },
  { id: 'lichess/puzzle-openings', group: 'lichess', title: 'Puzzle openings', summary: 'Every opening tag and how many puzzles it has', method: 'GET', path: '/puzzles/openings', params: [], query: [nameSearch('openings')], format: 'JSON', response: 'PuzzleOpenings' },

  { id: 'jobs/list', group: 'jobs', title: 'List of jobs', summary: 'Downloads, analyses and batches, newest first', method: 'GET', path: '/jobs', params: [], query: [
    { name: 'username', description: 'Only this player’s jobs', pattern: '[\\w-]{1,50}', transform: 'lower' },
    { name: 'status', description: 'Only jobs with these statuses, comma separated', someOf: JOB_STATUSES },
    { name: 'kind', description: 'Only this kind of job', oneOf: ['sync', 'analysis', 'evaluate'] },
    { name: 'before', description: 'Only jobs older than the one with this ID, to see further back', range: [1, 999_999_999] },
    limit(20, 100, 'Jobs')
  ], format: 'JSON', response: 'JobList' },
  { id: 'jobs/job', group: 'jobs', title: 'Job', summary: 'Progress or result of one job', method: 'GET', path: '/job/{id}', params: [jobId], query: [], format: 'JSON', response: 'Job' },
  { id: 'jobs/events', group: 'jobs', title: 'Follow a job', summary: 'A job’s progress as it happens, as server-sent events', method: 'GET', path: '/job/{id}/events', params: [jobId], query: [], format: 'Event stream', response: 'Job' },
  { id: 'jobs/cancel', group: 'jobs', title: 'Cancel a job', summary: 'Stop a job, keeping what it has done', method: 'DELETE', path: '/job/{id}', params: [jobId], query: [], format: 'JSON', response: 'Job' },
  { id: 'jobs/status', group: 'jobs', title: 'Server status', summary: 'What is installed and imported', method: 'GET', path: '/status', params: [], query: [], format: 'JSON', response: 'Status' },
  { id: 'jobs/openapi', group: 'jobs', title: 'OpenAPI description', summary: 'This API as an OpenAPI 3.1 file', method: 'GET', path: '/openapi.json', params: [], query: [], format: 'JSON', response: 'OpenApi' }
] as const satisfies Endpoint[]

export type EndpointId = (typeof list)[number]['id']
/** Every POST starts a job, so each can be given a callback. */
export const endpoints: (Endpoint & { id: EndpointId })[] = (list as readonly Endpoint[])
  .map((e) => (e.method === 'POST' ? { ...e, query: [...e.query, callback] } : e)) as never

export function getEndpoint(id: string): Endpoint {
  const found = endpoints.find((e) => e.id === id)
  if (!found) throw new Error(`Unknown endpoint id: ${id}`)
  return found
}
