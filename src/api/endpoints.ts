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
  format: 'JSON' | 'PGN' | 'PGN or CSV' | 'Event stream' | 'NDJSON'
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
export const EVENT_TYPES = ['tournament', 'match', 'live-match'] as const
export const TITLES = ['GM', 'WGM', 'IM', 'WIM', 'FM', 'WFM', 'NM', 'WNM', 'CM', 'WCM'] as const
export const LEADERBOARDS = ['daily', 'daily960', 'live_rapid', 'live_blitz', 'live_bullet', 'live_bughouse', 'live_blitz960', 'live_threecheck',
  'live_crazyhouse', 'live_kingofthehill', 'lessons', 'tactics', 'rush', 'battle'] as const
export const TIME_CLASSES = ['daily', 'classical', 'rapid', 'blitz', 'bullet'] as const
export const JOB_STATUSES = ['queued', 'running', 'cancelling', 'done', 'failed', 'cancelled'] as const
export const EXPLORER_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'] as const
export const EXPLORER_RATINGS = ['0', '1000', '1200', '1400', '1600', '1800', '2000', '2200', '2500'] as const
/** Node budgets a search can be asked for. The first is the usual one. */
export const NODE_LEVELS = ['50000', '250000', '1000000', '5000000'] as const
/** Largest batch evaluation. */
export const MAX_BATCH = 1000

const site: Param = { name: 'site', description: 'Where the player plays: chesscom or lichess', example: 'chesscom', oneOf: SITES }
const username: Param = { name: 'username', description: 'Username on that site', example: 'erik', pattern: '[\\w-]{1,50}', transform: 'lower' }
const player = [site, username]
const gameId: Param = { name: 'id', description: 'Game ID, from the game list', example: '', pattern: '[\\w:-]{1,80}' }
const jobId: Param = { name: 'id', description: 'Job ID, from the request that started it', example: '1', pattern: '\\d{1,15}' }
const eventType: Param = { name: 'type', description: 'tournament, match (a daily team match) or live-match', example: 'tournament', oneOf: EVENT_TYPES }
const eventId: Param = { name: 'id', description: 'Chess.com’s ID: the tournament’s name from its address, or the match number', example: '-33rd-chesscom-quick-knockouts-1401-1600', pattern: '[\\w-]{1,200}' }
const event = [eventType, eventId]
const groupType: Param = { name: 'type', description: 'club, or country for the players who give it on their profile', example: 'club', oneOf: GROUP_TYPES }
const groupId: Param = { name: 'id', description: 'The club’s name from its address, or a two-letter country code', example: 'chess-com-developer-community', pattern: '[\\w-]{1,100}' }
const group = [groupType, groupId]
const callback: Param = { name: 'callback', description: 'An address to POST the job to when it ends. Its host must be in CALLBACK_HOSTS: this computer, unless set', pattern: 'https?://\\S{1,500}' }
const winChance: Param = { name: 'win_chance', description: 'Add each score as a win chance from 0 to 100, by Lichess’s formula', oneOf: ['true', 'false'], default: 'false' }
const nodes: Param = { name: 'nodes', description: 'Nodes per Stockfish search. 50000 is the usual; more is deeper and slower', oneOf: NODE_LEVELS, default: '50000' }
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
  { name: 'time_control', description: 'Only this time control: base seconds and increment such as 180+2 or 600, or 1/86400 for daily games (seconds a move)', pattern: '\\d{1,6}(\\+\\d{1,4})?|1/\\d{1,7}' },
  { name: 'rated', description: 'Only rated, or only casual, games', oneOf: ['true', 'false'] },
  { name: 'analysed', description: 'Only games that have, or have not, been analysed', oneOf: ['true', 'false'] },
  { name: 'from', description: 'Ended at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'to', description: 'Ended before this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'analysed_after', description: 'Only games analysed at or after this time, in Unix seconds', range: [0, 99999999999] },
  { name: 'updated_after', description: 'Only games stored, changed or analysed at or after this time, in Unix seconds', range: [0, 99999999999] }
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
  { id: 'players/events', group: 'players', title: 'Player’s clubs and events', summary: 'The clubs, tournaments and team matches a Chess.com player is in', method: 'GET', path: '/player/{site}/{username}/events', params: player, query: [], format: 'JSON', response: 'PlayerEvents', searches: true },
  { id: 'players/group-sync', group: 'players', title: 'Download a club or country', summary: 'Download the players of a Chess.com club or country', method: 'POST', path: '/group/{type}/{id}/sync', params: group, query: [
    { name: 'members', description: 'Clubs: only members active this week, this month, or all', oneOf: ['weekly', 'monthly', 'all'], default: 'all' },
    limit(100, 1000, 'How many players to download, most active first'),
    month('since', 'Each player: only games from this month on, as YYYY-MM')
  ], format: 'JSON', response: 'Job' },
  { id: 'players/groups', group: 'players', title: 'List of clubs and countries', summary: 'Every club and country whose members were read', method: 'GET', path: '/groups', params: [], query: [
    { name: 'type', description: 'Only clubs, or only countries', oneOf: GROUP_TYPES }
  ], format: 'JSON', response: 'GroupList' },
  { id: 'players/group', group: 'players', title: 'Club or country', summary: 'Its details and members, and which of them are downloaded', method: 'GET', path: '/group/{type}/{id}', params: group, query: [
    { name: 'downloaded', description: 'Only members who are, or are not, downloaded', oneOf: ['true', 'false'] },
    limit(100, 1000, 'Members per page'),
    { name: 'offset', description: 'Members to skip. Use the `next` link instead of building this', range: [0, 10_000_000] }
  ], format: 'JSON', response: 'Group' },
  { id: 'players/group-delete', group: 'players', title: 'Delete a club or country', summary: 'Forget its member list. The players stay', method: 'DELETE', path: '/group/{type}/{id}', params: group, query: [], format: 'JSON', response: 'DeletedGroup' },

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
  { id: 'games/current', group: 'games', title: 'Games in progress', summary: 'A Chess.com player’s daily games still being played', method: 'GET', path: '/player/{site}/{username}/games/current', params: player, query: [], format: 'JSON', response: 'CurrentGames', searches: true },
  { id: 'games/tree', group: 'games', title: 'Opening tree', summary: 'The moves played from a position in a player’s games, and after them', method: 'GET', path: '/player/{site}/{username}/tree', params: player, query: [
    ...gameFilters,
    { name: 'fen', description: 'Where the tree starts, in any move order. Default: the starting position' },
    { name: 'colour', description: 'Only games the player had this colour in', oneOf: ['white', 'black'] },
    { name: 'depth', description: 'Half-moves from there, up to 12', range: [1, 12], default: '4' },
    { name: 'min_games', description: 'Leave out moves played in fewer games', range: [1, 100_000], default: '1' }
  ], format: 'JSON', response: 'PlayerTree' },
  { id: 'games/clock', group: 'games', title: 'Clock use', summary: 'Time spent on moves, by phase and by time left, for a player and their opponents', method: 'GET', path: '/player/{site}/{username}/clock', params: player, query: [...gameFilters], format: 'JSON', response: 'ClockStats' },
  { id: 'games/opponents', group: 'games', title: 'Opponents', summary: 'Who a player has played, and how it went', method: 'GET', path: '/player/{site}/{username}/opponents', params: player, query: [
    ...gameFilters,
    { name: 'min_games', description: 'Leave out opponents with fewer games', range: [1, 100_000], default: '1' },
    limit(100, 1000, 'Opponents')
  ], format: 'JSON', response: 'OpponentList' },
  { id: 'games/head-to-head', group: 'games', title: 'Head to head', summary: 'A player’s games against one opponent', method: 'GET', path: '/player/{site}/{username}/vs/{opponent}', params: [...player,
    { name: 'opponent', description: 'The opponent’s username on the same site', example: 'alice', pattern: '[\\w-]{1,50}', transform: 'lower' }
  ], query: [...gameFilters, limit(50, 200, 'Recent games to list')], format: 'JSON', response: 'HeadToHead' },
  { id: 'games/game', group: 'games', title: 'Game', summary: 'One game, with moves and clock times', method: 'GET', path: '/game/{id}', params: [gameId], query: [], format: 'JSON', response: 'Game' },
  { id: 'games/pgn', group: 'games', title: 'Game PGN', summary: 'One game as a PGN file', method: 'GET', path: '/game/{id}/pgn', params: [gameId], query: [], format: 'PGN', response: 'string' },

  { id: 'events/sync', group: 'events', title: 'Download an event', summary: 'Fetch a Chess.com tournament or team match and every finished game in it', method: 'POST', path: '/event/{type}/{id}/sync', params: event, query: [
    { name: 'full', description: 'Download a finished event again', oneOf: ['true', 'false'], default: 'false' }
  ], format: 'JSON', response: 'Job' },
  { id: 'events/list', group: 'events', title: 'List of events', summary: 'Every downloaded tournament and match', method: 'GET', path: '/events', params: [], query: [
    { name: 'type', description: 'Only this kind of event', oneOf: EVENT_TYPES }
  ], format: 'JSON', response: 'EventList' },
  { id: 'events/event', group: 'events', title: 'Event', summary: 'An event with its standings or teams', method: 'GET', path: '/event/{type}/{id}', params: event, query: [], format: 'JSON', response: 'Event' },
  { id: 'events/games', group: 'events', title: 'Event games', summary: 'The finished games of an event, oldest first', method: 'GET', path: '/event/{type}/{id}/games', params: event, query: [
    { name: 'analysed', description: 'Only games that have, or have not, been analysed', oneOf: ['true', 'false'] },
    { name: 'username', description: 'Only games this player played', pattern: '[\\w-]{1,50}', transform: 'lower' },
    limit(50, 200, 'Games per page'),
    { name: 'cursor', description: 'Where to carry on. Use the `next` link instead of building this', pattern: '\\d+~[\\w:-]+' }
  ], format: 'JSON', response: 'EventGameList' },
  { id: 'events/delete', group: 'events', title: 'Delete an event', summary: 'Remove an event and the games only it had', method: 'DELETE', path: '/event/{type}/{id}', params: event, query: [], format: 'JSON', response: 'DeletedEvent' },

  { id: 'analysis/start-player', group: 'analysis', title: 'Analyse a player’s games', summary: 'Analyse the most recent games', method: 'POST', path: '/player/{site}/{username}/analysis', params: player, query: [timeClass, limit(100, 1000, 'How many recent games'), nodes], format: 'JSON', response: 'Job' },
  { id: 'analysis/start-game', group: 'analysis', title: 'Analyse one game', summary: 'Analyse a single game', method: 'POST', path: '/game/{id}/analysis', params: [gameId], query: [nodes], format: 'JSON', response: 'Job' },
  { id: 'analysis/start-event', group: 'analysis', title: 'Analyse an event', summary: 'Analyse the games of a downloaded tournament or match', method: 'POST', path: '/event/{type}/{id}/analysis', params: event, query: [limit(100, 1000, 'How many of the most recent games'), nodes], format: 'JSON', response: 'Job' },
  { id: 'analysis/game', group: 'analysis', title: 'Game analysis', summary: 'Every position of a game, with its evaluations', method: 'GET', path: '/game/{id}/analysis', params: [gameId], query: [winChance], format: 'JSON', response: 'GameAnalysis' },
  { id: 'analysis/player-analyses', group: 'analysis', title: 'A player’s analyses', summary: 'Every analysed game of a player, one per line, in the order they were analysed', method: 'GET', path: '/player/{site}/{username}/analyses', params: player, query: [
    ...gameFilters.filter((p) => p.name !== 'analysed'),
    { name: 'limit', description: 'At most this many games', range: [1, 100_000] },
    winChance
  ], format: 'NDJSON', response: 'GameAnalysisLine' },
  { id: 'analysis/score-loss', group: 'analysis', title: 'Score loss', summary: 'How much each move of a player’s analysed games lost, counted in buckets, for them and their opponents', method: 'GET', path: '/player/{site}/{username}/score-loss', params: player, query: [
    ...gameFilters.filter((p) => p.name !== 'analysed'),
    { name: 'by', description: 'Also count by phase, by time class, or not', oneOf: ['phase', 'time_class', 'none'], default: 'phase' },
    { name: 'edges', description: 'Bucket edges in centipawns, comma separated and going up. Default: 0,1,10,25,50,100,200,300,500', pattern: '\\d{1,4}(,\\d{1,4}){0,19}' },
    limit(500, 5000, 'How many of the most recent analysed games')
  ], format: 'JSON', response: 'ScoreLoss' },
  { id: 'analysis/position', group: 'analysis', title: 'Evaluate a position', summary: 'Evaluations of any position', method: 'GET', path: '/position/evaluation', params: [], query: [
    fen(ITALIAN),
    { name: 'source', description: 'Which evaluations to return', oneOf: ['any', 'lichess', 'stockfish'], default: 'any' },
    nodes,
    winChance
  ], format: 'JSON', response: 'PositionEvaluation', searches: true },
  { id: 'analysis/move', group: 'analysis', title: 'Evaluate a move', summary: 'The score of one move, for the side playing it', method: 'GET', path: '/position/move', params: [], query: [
    fen(ITALIAN),
    { name: 'move', description: 'The move, in SAN (Nf6) or UCI (g8f6)', example: 'Nf6', pattern: '[\\w+#=-]{2,10}', required: true },
    nodes,
    winChance
  ], format: 'JSON', response: 'MoveEvaluation', searches: true },
  { id: 'analysis/start-batch', group: 'analysis', title: 'Evaluate many positions', summary: 'Evaluate a list of positions as a job', method: 'POST', path: '/positions/evaluation', params: [], query: [nodes], body: {
    description: `One FEN per line, up to ${MAX_BATCH}`,
    example: `${START}\n${ITALIAN}`,
    maxBytes: 256 * 1024
  }, format: 'JSON', response: 'Job' },
  { id: 'analysis/batch', group: 'analysis', title: 'Batch results', summary: 'The evaluations from a batch job', method: 'GET', path: '/job/{id}/evaluations', params: [jobId], query: [winChance], format: 'JSON', response: 'BatchEvaluations' },
  { id: 'analysis/game-human-moves', group: 'analysis', title: 'Likely human moves in a game', summary: 'How likely each move of a game was for a player of the mover’s rating', method: 'GET', path: '/game/{id}/human-moves', params: [gameId], query: [
    { name: 'speed', description: 'Which Maia-2 model. Default: blitz for blitz and bullet games, else rapid', oneOf: ['rapid', 'blitz'] },
    { name: 'white_rating', description: 'White’s rating. Default: the game’s', range: [0, 4000] },
    { name: 'black_rating', description: 'Black’s rating. Default: the game’s', range: [0, 4000] },
    { name: 'top', description: 'Most likely moves to list in each position, up to 20', range: [0, 20], default: '3' }
  ], format: 'JSON', response: 'GameHumanMoves', searches: true },
  { id: 'analysis/human-moves', group: 'analysis', title: 'Likely human moves', summary: 'How likely a player of a given rating is to play each move', method: 'GET', path: '/position/human-moves', params: [], query: [
    fen(ITALIAN),
    { name: 'rating', description: 'The rating of the player to move', range: [0, 4000], default: '1500' },
    { name: 'opponent_rating', description: 'Their opponent’s rating. Default: the same', range: [0, 4000] },
    { name: 'speed', description: 'Which Maia-2 model', oneOf: ['rapid', 'blitz'], default: 'rapid' }
  ], format: 'JSON', response: 'HumanMoves', searches: true },

  { id: 'chesscom/titled', group: 'chesscom', title: 'Titled players', summary: 'Every Chess.com account with a title', method: 'GET', path: '/chesscom/titled/{title}', params: [
    { name: 'title', description: 'The title', example: 'GM', oneOf: TITLES, transform: 'upper' }
  ], query: [], format: 'JSON', response: 'TitledPlayers', searches: true },
  { id: 'chesscom/leaderboards', group: 'chesscom', title: 'Leaderboards', summary: 'The top 50 on each Chess.com leaderboard', method: 'GET', path: '/chesscom/leaderboards', params: [], query: [
    { name: 'boards', description: 'Only these boards, comma separated', someOf: LEADERBOARDS }
  ], format: 'JSON', response: 'Leaderboards', searches: true },
  { id: 'chesscom/streamers', group: 'chesscom', title: 'Streamers', summary: 'Chess.com’s streamers, and who is live', method: 'GET', path: '/chesscom/streamers', params: [], query: [
    { name: 'live', description: 'Only streamers who are, or are not, live', oneOf: ['true', 'false'] }
  ], format: 'JSON', response: 'Streamers', searches: true },
  { id: 'chesscom/puzzle-daily', group: 'chesscom', title: 'Daily puzzle', summary: 'Chess.com’s puzzle of the day', method: 'GET', path: '/chesscom/puzzles/daily', params: [], query: [], format: 'JSON', response: 'ChesscomPuzzle', searches: true },
  { id: 'chesscom/puzzle-random', group: 'chesscom', title: 'Random Chess.com puzzle', summary: 'One of Chess.com’s puzzles, at random', method: 'GET', path: '/chesscom/puzzles/random', params: [], query: [], format: 'JSON', response: 'ChesscomPuzzle', searches: true },

  { id: 'lichess/game-explorer', group: 'lichess', title: 'A game in the explorer', summary: 'What Lichess players of each mover’s rating played in each position of a game', method: 'GET', path: '/game/{id}/explorer', params: [gameId], query: [
    { name: 'plies', description: 'How many positions from the start, up to 60', range: [1, 60], default: '20' },
    { name: 'speeds', description: 'Lichess speeds, comma separated. Default: the game’s', someOf: EXPLORER_SPEEDS },
    { name: 'ratings', description: 'Lichess rating bands, comma separated. Default: the band of each mover’s rating', someOf: EXPLORER_RATINGS },
    { name: 'top', description: 'Most played moves to list in each position, up to 20', range: [0, 20], default: '5' }
  ], format: 'JSON', response: 'GameExplorer', searches: true },
  { id: 'lichess/player-puzzles', group: 'lichess', title: 'Puzzles from a player’s games', summary: 'Lichess puzzles whose position came up in a player’s games', method: 'GET', path: '/player/{site}/{username}/puzzles', params: player, query: [
    ...gameFilters,
    { name: 'solver', description: 'Only puzzles the player, or their opponent, was the one to solve', oneOf: ['player', 'opponent'] },
    themes,
    { ...minRating, default: '0' },
    { ...maxRating, default: '4000' },
    limit(50, 500, 'Puzzles')
  ], format: 'JSON', response: 'PlayerPuzzles' },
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
/** Every POST starts a job, so each can be given a callback. */
export const endpoints: (Endpoint & { id: EndpointId })[] = (list as readonly Endpoint[])
  .map((e) => (e.method === 'POST' ? { ...e, query: [...e.query, callback] } : e)) as never

export function getEndpoint(id: string): Endpoint {
  const found = endpoints.find((e) => e.id === id)
  if (!found) throw new Error(`Unknown endpoint id: ${id}`)
  return found
}
