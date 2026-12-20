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
  format: 'JSON' | 'PGN' | 'PGN or CSV' | 'Event stream'
  /** The type in chess-audit-api-types.ts that a 2xx reply has, or `string` for files. */
  response: string
  /** Counts against the search limit as well: it may start an engine or ask Lichess. */
  searches?: boolean
}

export const DEFAULT_BASE_URL = 'http://127.0.0.1:3200'

export const groups = [
  { id: 'players', title: 'Players' },
  { id: 'games', title: 'Games' },
  { id: 'analysis', title: 'Engine analysis' },
  { id: 'lichess', title: 'Lichess data' },
  { id: 'jobs', title: 'Jobs and server' }
] as const

export type GroupId = (typeof groups)[number]['id']

export const SITES = ['chesscom', 'lichess'] as const
export const TIME_CLASSES = ['daily', 'classical', 'rapid', 'blitz', 'bullet'] as const
export const JOB_STATUSES = ['queued', 'running', 'cancelling', 'done', 'failed', 'cancelled'] as const
export const EXPLORER_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'] as const
export const EXPLORER_RATINGS = ['0', '1000', '1200', '1400', '1600', '1800', '2000', '2200', '2500'] as const
/** Largest batch evaluation. */
export const MAX_BATCH = 1000

const site: Param = { name: 'site', description: 'Where the player plays: chesscom or lichess', example: 'chesscom', oneOf: SITES }
const username: Param = { name: 'username', description: 'Username on that site', example: 'erik', pattern: '[\\w-]{1,50}', transform: 'lower' }
const player = [site, username]
const gameId: Param = { name: 'id', description: 'Game ID, from the game list', example: '', pattern: '[\\w:-]{1,80}' }
const jobId: Param = { name: 'id', description: 'Job ID, from the request that started it', example: '1', pattern: '\\d{1,15}' }
const timeClass: Param = { name: 'time_class', description: 'Only this time class', oneOf: TIME_CLASSES }
const fen = (example: string): Param => ({ name: 'fen', description: 'Position as a FEN. The two move counters can be left out', example, required: true })
const limit = (fallback: number, max: number, what: string): Param => ({ name: 'limit', description: `${what}, up to ${max}`, range: [1, max], default: String(fallback) })
const month = (name: string, description: string): Param => ({ name, description, pattern: '\\d{4}-(0[1-9]|1[0-2])' })
const minRating: Param = { name: 'min_rating', description: 'Lowest puzzle rating', range: [0, 4000], default: '1000' }
const maxRating: Param = { name: 'max_rating', description: 'Highest puzzle rating', range: [0, 4000], default: '2000' }
const themes: Param = { name: 'themes', description: 'Theme keys, comma separated. A puzzle needs one of them', pattern: '\\w+(,\\w+){0,19}' }
const opening: Param = { name: 'opening', description: 'Opening tag, from the puzzle openings list', pattern: '[\\w-]{1,100}' }

/** Filters shared by the game list, the export and the moves from a position. */
const gameFilters: Param[] = [
  timeClass,
  { name: 'rated', description: 'Only rated, or only casual, games', oneOf: ['true', 'false'] },
  { name: 'analysed', description: 'Only games that have, or have not, been analysed', oneOf: ['true', 'false'] },
  { name: 'from', description: 'Ended at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'to', description: 'Ended before this time, in Unix seconds', range: [0, 99999999999] }
]

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const ITALIAN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3'

const list = [
  { id: 'players/sync', group: 'players', title: 'Download a player', summary: 'Fetch a player and their games from Chess.com or Lichess', method: 'POST', path: '/player/{site}/{username}/sync', params: player, query: [
    month('since', 'Only games from this month on, as YYYY-MM'),
    { name: 'full', description: 'Check everything again, not only what is new', oneOf: ['true', 'false'], default: 'false' }
  ], format: 'JSON', response: 'Job' },
  { id: 'players/list', group: 'players', title: 'List of players', summary: 'Every downloaded player', method: 'GET', path: '/players', params: [], query: [
    { name: 'site', description: 'Only players from this site', oneOf: SITES }
  ], format: 'JSON', response: 'PlayerList' },
  { id: 'players/profile', group: 'players', title: 'Player', summary: 'Account details and game counts', method: 'GET', path: '/player/{site}/{username}', params: player, query: [], format: 'JSON', response: 'Player' },
  { id: 'players/stats', group: 'players', title: 'Player stats', summary: 'Ratings and records, as the site gives them', method: 'GET', path: '/player/{site}/{username}/stats', params: player, query: [], format: 'JSON', response: 'PlayerStats' },
  { id: 'players/delete', group: 'players', title: 'Delete a player', summary: 'Remove a player and the games only they had', method: 'DELETE', path: '/player/{site}/{username}', params: player, query: [], format: 'JSON', response: 'DeletedPlayer' },

  { id: 'games/list', group: 'games', title: 'List of games', summary: 'A player’s games, newest first', method: 'GET', path: '/player/{site}/{username}/games', params: player, query: [
    ...gameFilters,
    { name: 'fen', description: 'Only games that reached this position, in any move order' },
    limit(50, 200, 'Games per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~[\\w:-]+' }
  ], format: 'JSON', response: 'GameList' },
  { id: 'games/export', group: 'games', title: 'Export games', summary: 'Many games as one PGN or CSV file', method: 'GET', path: '/player/{site}/{username}/games/export', params: player, query: [
    { name: 'format', description: 'File format', oneOf: ['pgn', 'csv'], default: 'pgn' },
    ...gameFilters,
    { name: 'fen', description: 'Only games that reached this position' }
  ], format: 'PGN or CSV', response: 'string' },
  { id: 'games/archives', group: 'games', title: 'Games by month', summary: 'How many games are stored for each month', method: 'GET', path: '/player/{site}/{username}/games/archives', params: player, query: [], format: 'JSON', response: 'ArchiveList' },
  { id: 'games/moves', group: 'games', title: 'Moves from a position', summary: 'What a player, or their opponents, played from a position', method: 'GET', path: '/player/{site}/{username}/moves', params: player, query: [
    fen(START),
    { name: 'by', description: 'Whose moves: the player’s, or their opponents’', oneOf: ['player', 'opponent'], default: 'player' },
    ...gameFilters.filter((p) => p.name !== 'analysed')
  ], format: 'JSON', response: 'PlayerMoves' },
  { id: 'games/game', group: 'games', title: 'Game', summary: 'One game, with moves and clock times', method: 'GET', path: '/game/{id}', params: [gameId], query: [], format: 'JSON', response: 'Game' },
  { id: 'games/pgn', group: 'games', title: 'Game PGN', summary: 'One game as a PGN file', method: 'GET', path: '/game/{id}/pgn', params: [gameId], query: [], format: 'PGN', response: 'string' },

  { id: 'analysis/start-player', group: 'analysis', title: 'Analyse a player’s games', summary: 'Analyse the most recent games', method: 'POST', path: '/player/{site}/{username}/analysis', params: player, query: [timeClass, limit(100, 1000, 'How many recent games')], format: 'JSON', response: 'Job' },
  { id: 'analysis/start-game', group: 'analysis', title: 'Analyse one game', summary: 'Analyse a single game', method: 'POST', path: '/game/{id}/analysis', params: [gameId], query: [], format: 'JSON', response: 'Job' },
  { id: 'analysis/game', group: 'analysis', title: 'Game analysis', summary: 'Every position of a game, with its evaluations', method: 'GET', path: '/game/{id}/analysis', params: [gameId], query: [], format: 'JSON', response: 'GameAnalysis' },
  { id: 'analysis/position', group: 'analysis', title: 'Evaluate a position', summary: 'Evaluations of any position', method: 'GET', path: '/position/evaluation', params: [], query: [
    fen(ITALIAN),
    { name: 'source', description: 'Which evaluations to return', oneOf: ['any', 'lichess', 'stockfish'], default: 'any' }
  ], format: 'JSON', response: 'PositionEvaluation', searches: true },
  { id: 'analysis/move', group: 'analysis', title: 'Evaluate a move', summary: 'The score of one move, for the side playing it', method: 'GET', path: '/position/move', params: [], query: [
    fen(ITALIAN),
    { name: 'move', description: 'The move, in SAN (Nf6) or UCI (g8f6)', example: 'Nf6', pattern: '[\\w+#=-]{2,10}', required: true }
  ], format: 'JSON', response: 'MoveEvaluation', searches: true },
  { id: 'analysis/start-batch', group: 'analysis', title: 'Evaluate many positions', summary: 'Evaluate a list of positions as a job', method: 'POST', path: '/positions/evaluation', params: [], query: [], body: {
    description: `One FEN per line, up to ${MAX_BATCH}`,
    example: `${START}\n${ITALIAN}`,
    maxBytes: 256 * 1024
  }, format: 'JSON', response: 'Job' },
  { id: 'analysis/batch', group: 'analysis', title: 'Batch results', summary: 'The evaluations from a batch job', method: 'GET', path: '/job/{id}/evaluations', params: [jobId], query: [], format: 'JSON', response: 'BatchEvaluations' },
  { id: 'analysis/human-moves', group: 'analysis', title: 'Likely human moves', summary: 'How likely a player of a given rating is to play each move', method: 'GET', path: '/position/human-moves', params: [], query: [
    fen(ITALIAN),
    { name: 'rating', description: 'The rating of the player to move', range: [0, 4000], default: '1500' },
    { name: 'opponent_rating', description: 'Their opponent’s rating. Default: the same', range: [0, 4000] },
    { name: 'speed', description: 'Which Maia-2 model', oneOf: ['rapid', 'blitz'], default: 'rapid' }
  ], format: 'JSON', response: 'HumanMoves', searches: true },

  { id: 'lichess/opening', group: 'lichess', title: 'Opening of a position', summary: 'Whether a position is in the openings list', method: 'GET', path: '/position/opening', params: [], query: [fen(ITALIAN)], format: 'JSON', response: 'PositionOpening' },
  { id: 'lichess/openings', group: 'lichess', title: 'Search openings', summary: 'Named opening lines', method: 'GET', path: '/openings', params: [], query: [
    { name: 'name', description: 'Words in the name', example: 'Italian', pattern: '.{1,100}' },
    { name: 'eco', description: 'ECO code, or the start of one', pattern: '[A-Ea-e]\\d{0,2}', transform: 'upper' },
    limit(50, 200, 'Lines')
  ], format: 'JSON', response: 'OpeningList' },
  { id: 'lichess/explorer', group: 'lichess', title: 'Opening explorer', summary: 'How often each move was played, and the results', method: 'GET', path: '/position/explorer', params: [], query: [
    fen(ITALIAN),
    { name: 'database', description: 'Masters’ over-the-board games, or Lichess games', oneOf: ['lichess', 'masters'], default: 'lichess' },
    { name: 'speeds', description: 'Lichess only. Game speeds, comma separated', someOf: EXPLORER_SPEEDS },
    { name: 'ratings', description: 'Lichess only. Rating groups, comma separated, each the bottom of its range', someOf: EXPLORER_RATINGS },
    month('since', 'Games from this month on, as YYYY-MM. Masters: from that year'),
    month('until', 'Games up to this month, as YYYY-MM. Masters: up to that year'),
    limit(12, 50, 'Moves')
  ], format: 'JSON', response: 'Explorer', searches: true },
  { id: 'lichess/tablebase', group: 'lichess', title: 'Endgame tablebase', summary: 'Exact result with 7 or fewer pieces', method: 'GET', path: '/position/tablebase', params: [], query: [fen('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')], format: 'JSON', response: 'Tablebase', searches: true },
  { id: 'lichess/puzzle', group: 'lichess', title: 'Puzzle', summary: 'One puzzle by its ID', method: 'GET', path: '/puzzle/{id}', params: [{ name: 'id', description: 'Lichess puzzle ID', example: '00008', pattern: '\\w{1,10}' }], query: [], format: 'JSON', response: 'Puzzle' },
  { id: 'lichess/puzzles', group: 'lichess', title: 'Find puzzles', summary: 'Puzzles from an opening, or from a position', method: 'GET', path: '/puzzles', params: [], query: [
    { ...opening, example: 'Italian_Game' },
    { name: 'fen', description: 'Puzzles that start from this position, after the opponent’s move' },
    themes, minRating, maxRating,
    limit(20, 100, 'Puzzles per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~\\w+' }
  ], format: 'JSON', response: 'PuzzleList' },
  { id: 'lichess/puzzle-random', group: 'lichess', title: 'Random puzzle', summary: 'A puzzle by theme, opening and rating', method: 'GET', path: '/puzzles/random', params: [], query: [
    { ...themes, example: 'fork' }, opening, minRating, maxRating
  ], format: 'JSON', response: 'Puzzle' },
  { id: 'lichess/puzzle-themes', group: 'lichess', title: 'Puzzle themes', summary: 'Every theme and how many puzzles it has', method: 'GET', path: '/puzzles/themes', params: [], query: [], format: 'JSON', response: 'PuzzleThemes' },
  { id: 'lichess/puzzle-openings', group: 'lichess', title: 'Puzzle openings', summary: 'Every opening tag and how many puzzles it has', method: 'GET', path: '/puzzles/openings', params: [], query: [], format: 'JSON', response: 'PuzzleOpenings' },

  { id: 'jobs/list', group: 'jobs', title: 'List of jobs', summary: 'Downloads, analyses and batches, newest first', method: 'GET', path: '/jobs', params: [], query: [
    { name: 'username', description: 'Only this player’s jobs', pattern: '[\\w-]{1,50}', transform: 'lower' },
    { name: 'status', description: 'Only jobs with this status', oneOf: JOB_STATUSES },
    limit(20, 100, 'Jobs')
  ], format: 'JSON', response: 'JobList' },
  { id: 'jobs/job', group: 'jobs', title: 'Job', summary: 'Progress or result of one job', method: 'GET', path: '/job/{id}', params: [jobId], query: [], format: 'JSON', response: 'Job' },
  { id: 'jobs/events', group: 'jobs', title: 'Follow a job', summary: 'A job’s progress as it happens, as server-sent events', method: 'GET', path: '/job/{id}/events', params: [jobId], query: [], format: 'Event stream', response: 'Job' },
  { id: 'jobs/cancel', group: 'jobs', title: 'Cancel a job', summary: 'Stop a job, keeping what it has done', method: 'DELETE', path: '/job/{id}', params: [jobId], query: [], format: 'JSON', response: 'Job' },
  { id: 'jobs/status', group: 'jobs', title: 'Server status', summary: 'What is installed and imported', method: 'GET', path: '/status', params: [], query: [], format: 'JSON', response: 'Status' },
  { id: 'jobs/openapi', group: 'jobs', title: 'OpenAPI description', summary: 'This API as an OpenAPI 3.1 file', method: 'GET', path: '/openapi.json', params: [], query: [], format: 'JSON', response: 'OpenApi' }
] as const satisfies Endpoint[]

export type EndpointId = (typeof list)[number]['id']
export const endpoints: (Endpoint & { id: EndpointId })[] = list as never

export function getEndpoint(id: string): Endpoint {
  const found = endpoints.find((e) => e.id === id)
  if (!found) throw new Error(`Unknown endpoint id: ${id}`)
  return found
}
