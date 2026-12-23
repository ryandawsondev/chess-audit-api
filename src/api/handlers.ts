/** What each endpoint returns. Parameters have been checked against the catalogue by then. */
import { createHash } from 'node:crypto'
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { deleteEvent, EVENT_NAME, type EventInfo, type EventType } from '../chesscom/events.ts'
import type { GroupInfo, GroupSyncOptions, GroupType, Member } from '../chesscom/groups.ts'
import { transaction, type Db } from '../db.ts'
import { loadGame } from '../engine/analyse.ts'
import { divide, phaseAt } from '../engine/divider.ts'
import { evaluationsOf, isCovered, lichessEvaluations, moveScore, NODES, stockfishEvaluations, topMoves } from '../engine/evaluations.ts'
import { MaiaError } from '../engine/maia.ts'
import { fenKey, positionKey, STANDARD_START, terminalState } from '../engine/replay.ts'
import { deletePlayer, outcomeOf, type Site } from '../games/store.ts'
import { activeJobsFor, activeJobsForEvent, cancelJob, enqueue, getJob, listJobs, type Job, type JobKind, type JobParams } from '../jobs/queue.ts'
import { addCallback, callbackProblem, presentJob } from '../jobs/callbacks.ts'
import { batchPositions } from '../jobs/run.ts'
import { importInfo, type LichessData } from '../lichess/db.ts'
import { fetchExplorer } from '../lichess/explorer.ts'
import { LichessError } from '../lichess/http.ts'
import { bookLength, openingName } from '../lichess/openings.ts'
import { openingTagName, puzzleIndexInfo } from '../lichess/puzzleIndex.ts'
import { puzzleById, puzzleThemeCounts, QUALITY, randomPuzzle, themeName, type Puzzle } from '../lichess/puzzles.ts'
import { fetchTablebase, inTablebase, readTablebase, resultOf, type TablebaseEntry } from '../lichess/tablebase.ts'
import { chesscomHandlers } from './chesscom.ts'
import { gameHandlers } from './games.ts'
import { statsHandlers } from './stats.ts'
import { ByteStream, EventStream, HttpError, LOOPBACK_HOSTS, opt, Reply, seconds, sleep, type AppContext, type Handler, type Request, type Row } from './common.ts'
import { evaluation, gameFilter, gameRow, gameSummary, materialOf, playerRow, readPosition, scored, side, wantsWin, type SqlValue } from './lookup.ts'
import { MAX_BATCH, type EndpointId } from './endpoints.ts'

export { EventStream, HttpError, Reply, type AppContext, type Request } from './common.ts'
export { clockOf, materialOf, readPosition, sanLine } from './lookup.ts'

// ---------- Players ----------

function player(ctx: AppContext, base: string, row: Row): Api.Player {
  const site = row.site as Site
  const username = String(row.username)
  const p = JSON.parse(String(row.profile_json))
  const counts = ctx.db.prepare(`
    SELECT pg.time_class, COUNT(*) AS total, COUNT(g.analysed_at) AS analysed
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE pg.site = ? AND pg.username = ? GROUP BY pg.time_class`).all(site, username)
  const details = site === 'chesscom'
    ? { url: p.url, player_id: p.player_id, title: p.title, name: p.name, avatar: p.avatar, joined: p.joined, last_online: p.last_online }
    : { url: p.url ?? `https://lichess.org/@/${username}`, title: p.title, name: p.profile?.realName, joined: seconds(p.createdAt), last_online: seconds(p.seenAt) }
  return {
    '@id': `${base}/player/${site}/${username}`,
    site,
    username,
    ...details,
    synced_at: seconds(row.synced_at),
    games: {
      total: counts.reduce((n, c) => n + Number(c.total), 0),
      analysed: counts.reduce((n, c) => n + Number(c.analysed), 0),
      by_time_class: Object.fromEntries(counts.map((c) => [c.time_class, Number(c.total)]))
    }
  }
}

function removePlayer(ctx: AppContext, { args }: Request): Api.DeletedPlayer {
  const site = args.site as Site
  playerRow(ctx, site, args.username)
  const active = activeJobsFor(ctx.db, site, args.username)
  if (active.length) throw new HttpError(409, `Jobs for this player are still running: ${active.map((j) => j.id).join(', ')}. Cancel them first.`)
  const { games_deleted } = transaction(ctx.db, () => deletePlayer(ctx.db, site, args.username))
  return { site, username: args.username, games_deleted }
}

// ---------- Clubs and countries ----------

function groupRow(ctx: AppContext, type: GroupType, id: string): Row {
  const row = ctx.db.prepare('SELECT * FROM player_groups WHERE type = ? AND id = ?').get(type, id)
  if (!row) throw new HttpError(404, `The ${type} "${id}" has not been read. Send POST /group/${type}/${id}/sync first.`)
  return row
}

/** Club IDs are kept as given, country codes in capitals, as Chess.com writes them. */
const groupId = (type: GroupType, id: string) => {
  if (type === 'country' && !/^[A-Za-z]{2}$/.test(id)) throw new HttpError(400, '"id" is not valid. A country is its two-letter code, such as GB.')
  return type === 'country' ? id.toUpperCase() : id
}

function presentGroup(ctx: AppContext, base: string, row: Row, page?: { args: Record<string, string> }): Api.Group | Api.GroupSummary {
  const type = row.type as GroupType
  const info = JSON.parse(String(row.info_json)) as GroupInfo
  const members = JSON.parse(String(row.members_json)) as Member[]
  const downloaded = new Map(ctx.db.prepare(`SELECT p.username, (SELECT COUNT(*) FROM player_games pg WHERE pg.site = 'chesscom' AND pg.username = p.username) AS games
    FROM players p WHERE p.site = 'chesscom' AND p.username IN (SELECT value ->> 'username' FROM json_each(?))`).all(String(row.members_json))
    .map((r) => [String(r.username), Number(r.games)]))
  const self = `${base}/group/${type}/${encodeURIComponent(String(row.id))}`
  const { members_count: _, ...details } = info
  const summary: Api.GroupSummary = {
    '@id': self, type, id: String(row.id), name: info.name, url: info.url,
    members_count: members.length, downloaded: downloaded.size, synced_at: seconds(row.synced_at)!
  }
  if (!page) return summary
  const { args } = page
  const filtered = args.downloaded ? members.filter((m) => downloaded.has(m.username) === (args.downloaded === 'true')) : members
  const [offset, limit] = [Number(args.offset ?? 0), Number(args.limit)]
  const { type: __, id: ___, ...query } = args
  return {
    ...summary,
    ...details,
    members: filtered.slice(offset, offset + limit).map((m) => ({
      ...m,
      player: downloaded.has(m.username) ? `${base}/player/chesscom/${m.username}` : undefined,
      games: downloaded.get(m.username)
    })),
    next: offset + limit < filtered.length ? `${self}?${new URLSearchParams({ ...query, offset: String(offset + limit) })}` : undefined
  }
}

// ---------- Games ----------

function listGames(ctx: AppContext, { base, args }: Request): Api.GameList {
  const filter = gameFilter(ctx, args)
  const limit = Number(args.limit)
  let where = filter.where
  const params = { ...filter.params, limit: limit + 1 }
  if (args.cursor) {
    const [time, id] = args.cursor.split('~')
    where += ' AND (pg.end_time, pg.game_id) < ($cursor_time, $cursor_id)'
    Object.assign(params, { cursor_time: Number(time), cursor_id: id })
  }
  const reached = filter.position === null ? '' : ', (SELECT MIN(ply) FROM game_positions gp WHERE gp.game_id = g.id AND gp.key = $position) AS reached_ply'
  const rows = ctx.db.prepare(`SELECT g.*${reached} FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${where} ORDER BY pg.end_time DESC, pg.game_id DESC LIMIT $limit`).all(params)
  const page = rows.slice(0, limit)
  let next: string | undefined
  if (rows.length > limit) {
    const { site, username, ...query } = args
    const last = page[page.length - 1]
    next = `${base}/player/${site}/${username}/games?${new URLSearchParams({ ...query, cursor: `${last.end_time}~${last.id}` })}`
  }
  return { games: page.map((g) => gameSummary(base, g)), next }
}

const CSV_COLUMNS = ['id', 'site', 'url', 'end_time', 'time_class', 'time_control', 'rules', 'rated', 'white', 'white_rating', 'white_result',
  'black', 'black_rating', 'black_result', 'eco', 'opening', 'termination', 'plies', 'analysed'] as const

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportGames(ctx: AppContext, { args }: Request): Reply {
  const { where, params } = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.* FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${where} ORDER BY pg.end_time, pg.game_id`).all(params)
  const name = `${args.site}-${args.username}-games.${args.format}`
  if (args.format === 'pgn') {
    const body = rows.map((g) => String(g.pgn).trim()).filter(Boolean).join('\n\n') + '\n'
    return new Reply(200, body, { 'Content-Type': 'application/x-chess-pgn; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` })
  }
  const lines = rows.map((g) => [
    g.id, g.site, g.url, g.end_time, g.time_class, g.time_control, g.rules, g.rated === null ? '' : g.rated === 1,
    g.white_username, g.white_rating, g.white_result, g.black_username, g.black_rating, g.black_result,
    g.eco, g.opening_name, g.termination, g.ply_count, g.analysed_at !== null
  ].map(csvCell).join(','))
  return new Reply(200, [CSV_COLUMNS.join(','), ...lines].join('\r\n') + '\r\n', {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`
  })
}

function archives(ctx: AppContext, { args }: Request): Api.ArchiveList {
  const site = args.site as Site
  playerRow(ctx, site, args.username)
  const rows = ctx.db.prepare(`
    SELECT CAST(strftime('%Y', end_time, 'unixepoch') AS INTEGER) AS year, CAST(strftime('%m', end_time, 'unixepoch') AS INTEGER) AS month, COUNT(*) AS games
    FROM player_games WHERE site = ? AND username = ? GROUP BY year, month ORDER BY year, month`).all(site, args.username)
  const fetched = new Map(site === 'chesscom'
    ? ctx.db.prepare('SELECT year, month, fetched_at FROM archives WHERE username = ?').all(args.username).map((r) => [`${r.year}-${r.month}`, Number(r.fetched_at)])
    : [])
  return {
    archives: rows.map((r) => ({ year: Number(r.year), month: Number(r.month), games: Number(r.games), fetched_at: seconds(fetched.get(`${r.year}-${r.month}`)) }))
  }
}

const results = (): Api.Results => ({ games: 0, wins: 0, draws: 0, losses: 0 })
function count(into: Api.Results, outcome: string) {
  into.games++
  if (outcome === 'win') into.wins++
  else if (outcome === 'draw') into.draws++
  else if (outcome === 'loss') into.losses++
}

function playerMoves(ctx: AppContext, { args }: Request): Api.PlayerMoves {
  const { fen, chess } = readPosition(args.fen)
  const filter = gameFilter(ctx, args)
  const toMove: Api.Colour = chess.turn() === 'w' ? 'white' : 'black'
  const colour: Api.Colour = args.by === 'player' ? toMove : toMove === 'white' ? 'black' : 'white'
  // A game can pass through the position twice; the first time counts.
  const rows = ctx.db.prepare(`
    SELECT g.white_result, g.black_result, g.end_time,
      (SELECT move FROM game_positions gp WHERE gp.game_id = g.id AND gp.key = $position ORDER BY ply LIMIT 1) AS move
    FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND lower(g.${colour}_username) = $username`).all(filter.params)
  const total = results()
  const byMove = new Map<string, Api.Results & { last_played: number }>()
  let endedHere = 0
  for (const r of rows) {
    const outcome = outcomeOf(String(r[`${colour}_result`]))
    count(total, outcome)
    if (r.move === null) { endedHere++; continue }
    const m = byMove.get(String(r.move)) ?? { ...results(), last_played: 0 }
    count(m, outcome)
    m.last_played = Math.max(m.last_played, Number(r.end_time))
    byMove.set(String(r.move), m)
  }
  const san = new Map(chess.moves({ verbose: true }).map((m) => [m.lan, m.san]))
  return {
    fen, side_to_move: toMove, by: args.by as 'player' | 'opponent', ...total, ended_here: endedHere,
    moves: [...byMove].map(([uci, m]) => ({ uci, san: san.get(uci) ?? uci, ...m })).sort((a, b) => b.games - a.games || b.last_played - a.last_played)
  }
}

function game(ctx: AppContext, { base, args }: Request): Api.Game {
  const g = gameRow(ctx, args.id)
  const moves = ctx.db.prepare('SELECT ply, color, san, clock_ms, spent_ms FROM moves WHERE game_id = ? ORDER BY ply').all(args.id)
  return {
    ...gameSummary(base, g),
    initial_fen: g.initial_fen === STANDARD_START ? undefined : opt(g.initial_fen),
    final_fen: String(g.final_fen),
    tournament: opt(g.tournament),
    match: opt(g.match),
    moves: moves.map((m) => ({
      ply: Number(m.ply), colour: m.color as Api.Colour, san: String(m.san), clock_ms: opt(m.clock_ms), spent_ms: opt(m.spent_ms)
    }))
  }
}

// ---------- Events ----------

function eventRow(ctx: AppContext, type: EventType, id: string): Row {
  const row = ctx.db.prepare('SELECT * FROM events WHERE type = ? AND id = ?').get(type, id)
  if (!row) throw new HttpError(404, `The ${EVENT_NAME[type]} "${id}" has not been downloaded. Send POST /event/${type}/${id}/sync first.`)
  return row
}

function checkEventId(type: EventType, id: string) {
  if (type === 'live-match' && !/^\d+$/.test(id)) throw new HttpError(400, `"id" is not valid. A team match's ID is its number.`)
}

function presentEvent(ctx: AppContext, base: string, row: Row, full: boolean): Api.Event {
  const info = JSON.parse(String(row.info_json)) as EventInfo
  const counts = ctx.db.prepare(`SELECT COUNT(*) AS games, COUNT(g.analysed_at) AS analysed FROM event_games eg JOIN games g ON g.id = eg.game_id
    WHERE eg.type = ? AND eg.event_id = ?`).get(String(row.type), String(row.id))!
  const { description, players, rounds, boards, teams, ...summary } = info
  return {
    '@id': `${base}/event/${row.type}/${encodeURIComponent(String(row.id))}`,
    ...summary,
    synced_at: seconds(row.synced_at),
    games: Number(counts.games),
    analysed: Number(counts.analysed),
    ...(full ? { description, players, rounds, boards, teams } : {})
  }
}

function eventGames(ctx: AppContext, { base, args }: Request): Api.EventGameList {
  const type = args.type as EventType
  eventRow(ctx, type, args.id)
  const limit = Number(args.limit)
  const where = ['eg.type = $type', 'eg.event_id = $id']
  const params: Record<string, SqlValue> = { type, id: args.id, limit: limit + 1 }
  if (args.analysed) where.push(args.analysed === 'true' ? 'g.analysed_at IS NOT NULL' : 'g.analysed_at IS NULL')
  if (args.username) { where.push('(lower(g.white_username) = $username OR lower(g.black_username) = $username)'); params.username = args.username }
  if (args.cursor) {
    const [time, id] = args.cursor.split('~')
    where.push('(g.end_time, g.id) > ($cursor_time, $cursor_id)')
    Object.assign(params, { cursor_time: Number(time), cursor_id: id })
  }
  const rows = ctx.db.prepare(`SELECT g.*, eg.round, eg.grp, eg.board FROM event_games eg JOIN games g ON g.id = eg.game_id
    WHERE ${where.join(' AND ')} ORDER BY g.end_time, g.id LIMIT $limit`).all(params)
  const page = rows.slice(0, limit)
  let next: string | undefined
  if (rows.length > limit) {
    const { type: _, id, ...query } = args
    const last = page[page.length - 1]
    next = `${base}/event/${type}/${encodeURIComponent(id)}/games?${new URLSearchParams({ ...query, cursor: `${last.end_time}~${last.id}` })}`
  }
  return {
    games: page.map((g) => ({ ...gameSummary(base, g), round: opt(g.round), group: opt(g.grp), board: opt(g.board) })),
    next
  }
}

function removeEvent(ctx: AppContext, { args }: Request): Api.DeletedEvent {
  const type = args.type as EventType
  eventRow(ctx, type, args.id)
  const active = activeJobsForEvent(ctx.db, type, args.id)
  if (active.length) throw new HttpError(409, `Jobs for this event are still running: ${active.map((j) => j.id).join(', ')}. Cancel them first.`)
  const { games_deleted } = transaction(ctx.db, () => deleteEvent(ctx.db, type, args.id))
  return { type, id: args.id, games_deleted }
}

// ---------- Jobs ----------

/** 202 with the job, whether it is new or the same work was already under way. A `callback` is added either way. */
function startJob(ctx: AppContext, { base, args }: Pick<Request, 'base' | 'args'>, kind: JobKind, params: JobParams, created?: (job: Job) => void): Reply {
  if (args.callback) {
    const problem = callbackProblem(args.callback, ctx.callbackHosts ?? LOOPBACK_HOSTS)
    if (problem) throw new HttpError(400, problem)
  }
  const queued = transaction(ctx.db, () => {
    const r = enqueue(ctx.db, kind, params)
    if (r.created) created?.(r.job)
    if (args.callback) addCallback(ctx.db, r.job.id, args.callback, base)
    return r.job
  })
  const job = presentJob(base, queued, ctx.db)
  return new Reply(202, job, { Location: job['@id'] })
}

function jobOr404(job: Job | null, id: string): Job {
  if (!job) throw new HttpError(404, `There is no job ${id}.`)
  return job
}

const FINISHED = new Set(['done', 'failed', 'cancelled'])

function followJob(ctx: AppContext, { base, args }: Request): EventStream {
  jobOr404(getJob(ctx.db, Number(args.id)), args.id)
  return new EventStream(async (send, closed) => {
    let last = ''
    let quietSince = Date.now()
    while (!closed()) {
      const job = getJob(ctx.db, Number(args.id))
      if (!job) return
      const shown = presentJob(base, job, ctx.db)
      const text = JSON.stringify(shown)
      if (text !== last) {
        send('job', shown)
        last = text
        quietSince = Date.now()
      } else if (Date.now() - quietSince > 15_000) {
        send('ping', {})
        quietSince = Date.now()
      }
      if (FINISHED.has(job.status)) return
      await sleep(500)
    }
  })
}

// ---------- Positions ----------

/** Search now with Stockfish, at `nodes`, unless a search of ours that deep is stored. */
async function search(ctx: AppContext, fen: string, nodes: number): Promise<void> {
  if (!ctx.evaluator) throw new HttpError(503, 'Stockfish is not installed. Run `npm run install-stockfish` and restart.')
  try {
    await ctx.evaluator.ensure(fen, nodes)
  } catch {
    throw new HttpError(500, 'Stockfish could not evaluate this position.')
  }
}

/** Make sure some search of at least `nodes` ranked two moves here, searching now if needed. */
async function ensureCovered(ctx: AppContext, fen: string, key: string, nodes = NODES): Promise<void> {
  if (isCovered(evaluationsOf(ctx.db, ctx.lichess, key), nodes > NODES ? nodes : 0)) return
  await search(ctx, fen, nodes)
}

async function evaluatePosition(ctx: AppContext, { args }: Request): Promise<Api.PositionEvaluation> {
  const { fen, key, chess } = readPosition(args.fen)
  const terminal = terminalState(chess) ?? undefined
  const head = { fen, side_to_move: side(chess), terminal }
  if (terminal) return { ...head, evaluations: [] }
  const nodes = Number(args.nodes)
  const read = () => {
    if (args.source === 'lichess') return lichessEvaluations(ctx.lichess, key)
    if (args.source === 'stockfish') return stockfishEvaluations(ctx.db, key)
    return evaluationsOf(ctx.db, ctx.lichess, key)
  }
  if (args.source === 'lichess') lichessData(ctx, 'evals')
  else if (args.source === 'stockfish') await search(ctx, fen, nodes)
  else await ensureCovered(ctx, fen, key, nodes)
  return { ...head, evaluations: read().map(evaluation(fen, wantsWin(args))) }
}

async function evaluateMove(ctx: AppContext, { args }: Request): Promise<Api.MoveEvaluation> {
  const { fen, key, chess } = readPosition(args.fen)
  if (terminalState(chess)) throw new HttpError(400, 'The game is over in this position.')
  const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(args.move) ? args.move : null
  let move
  try {
    move = chess.move(uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] } : args.move)
  } catch {
    throw new HttpError(400, `"${args.move}" is not a legal move here.`)
  }
  const nodes = Number(args.nodes)
  await ensureCovered(ctx, fen, key, nodes)
  const here = evaluationsOf(ctx.db, ctx.lichess, key)
  let score = moveScore(here, move.lan, { terminal: null, evaluations: [] })
  if (score?.from !== 'ranked_line') {
    const terminal = terminalState(chess)
    if (!terminal) await ensureCovered(ctx, chess.fen(), fenKey(chess.fen()), nodes)
    score = moveScore(here, move.lan, { terminal, evaluations: terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, fenKey(chess.fen())) })
  }
  return { fen, move: { san: move.san, uci: move.lan }, score: scored(score!, wantsWin(args)), evaluations: here.map(evaluation(fen, wantsWin(args))) }
}

async function bestMoves(ctx: AppContext, { args }: Request): Promise<Api.TopMoves> {
  const { fen, chess } = readPosition(args.fen)
  if (terminalState(chess)) throw new HttpError(400, 'The game is over in this position.')
  if (!ctx.evaluator) throw new HttpError(503, 'Stockfish is not installed. Run `npm run install-stockfish` and restart.')
  let found
  try {
    found = await ctx.evaluator.rank(fen)
  } catch {
    throw new HttpError(500, 'Stockfish could not evaluate this position.')
  }
  const { source, moves } = topMoves(ctx.lichess, fen, found)
  return { fen, side_to_move: side(chess), source, moves: moves.map((m) => ({ ...m, cp: opt(m.cp), mate: opt(m.mate) })) }
}

/** A job's node budget: left out at the usual one, so the same work is still recognised as the same. */
const deeper = (args: Record<string, string>) => (Number(args.nodes) > NODES ? Number(args.nodes) : undefined)

function startBatch(ctx: AppContext, { base, args, body }: Request): Reply {
  const lines = (body ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (!lines.length) throw new HttpError(400, 'Send the positions in the body, one FEN per line.')
  if (lines.length > MAX_BATCH) throw new HttpError(400, `A batch can have up to ${MAX_BATCH} positions. This one has ${lines.length}.`)
  const fens = lines.map((line, i) => {
    try {
      return readPosition(line).fen
    } catch (error) {
      throw new HttpError(400, `Line ${i + 1}: ${error instanceof Error ? error.message.replace('"fen" is', 'the FEN is') : error}`)
    }
  })
  const checksum = createHash('sha1').update(fens.join('\n')).digest('hex').slice(0, 16)
  return startJob(ctx, { base, args }, 'evaluate', { positions: fens.length, checksum, nodes: deeper(args) }, (job) => {
    const insert = ctx.db.prepare('INSERT INTO job_positions (job_id, idx, fen) VALUES (?, ?, ?)')
    fens.forEach((fen, i) => insert.run(job.id, i, fen))
  })
}

function batchResults(ctx: AppContext, { base, args }: Request): Api.BatchEvaluations {
  const job = jobOr404(getJob(ctx.db, Number(args.id)), args.id)
  if (job.kind !== 'evaluate') throw new HttpError(404, `Job ${args.id} is not a batch evaluation.`)
  return {
    job: `${base}/job/${job.id}`,
    positions: batchPositions(ctx.db, job.id).map((fen) => {
      const chess = new Chess(fen)
      const terminal = terminalState(chess) ?? undefined
      return { fen, side_to_move: side(chess), terminal, evaluations: terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, fenKey(fen)).map(evaluation(fen, wantsWin(args))) }
    })
  }
}

async function humanMoves(ctx: AppContext, { args }: Request): Promise<Api.HumanMoves> {
  if (!ctx.maia) throw new HttpError(503, 'Maia-2 is not set up. Set MAIA_PYTHON and MAIA_MODELS in .env and restart.')
  const { fen, chess } = readPosition(args.fen)
  if (terminalState(chess)) throw new HttpError(400, 'The game is over in this position.')
  const rating = Number(args.rating)
  const opponent = args.opponent_rating ? Number(args.opponent_rating) : rating
  const speed = args.speed as 'rapid' | 'blitz'
  let reply
  try {
    reply = await ctx.maia.ask({ fen, speed, elo: rating, opponent_elo: opponent })
  } catch (error) {
    throw new HttpError(503, error instanceof MaiaError ? error.message : 'Maia-2 could not answer.')
  }
  const san = new Map(chess.moves({ verbose: true }).map((m) => [m.lan, m.san]))
  return {
    fen, side_to_move: side(chess), model: `Maia-2 ${speed}`, rating, opponent_rating: opponent,
    expected_score: Math.round((chess.turn() === 'w' ? reply.white_score : 1 - reply.white_score) * 10000) / 10000,
    moves: Object.entries(reply.moves).filter(([uci]) => san.has(uci))
      .map(([uci, probability]) => ({ uci, san: san.get(uci)!, probability })).sort((a, b) => b.probability - a.probability)
  }
}

function gameAnalysis(ctx: AppContext, { base, args }: Request): Api.GameAnalysis {
  const row = gameRow(ctx, args.id)
  const self = `${base}/game/${encodeURIComponent(args.id)}`
  if (row.analysed_at === null) throw new HttpError(404, `Game "${args.id}" has not been analysed. Send POST /game/${args.id}/analysis first.`)
  const { positions, complete } = loadGame(ctx.db, args.id)
  const keys = positions.map((p) => p.fenKey)
  const openings = importInfo(ctx.lichess, 'openings') ? ctx.lichess : null
  const book = openings ? bookLength(openings, keys) : 0
  const evaluations = positions.map((p) => (p.terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, p.fenKey)))
  const division = divide(positions.map((p) => p.fen))
  return {
    '@id': `${self}/analysis`,
    game: self,
    analysed_at: seconds(row.analysed_at)!,
    complete,
    opening: (openings && openingName(openings, keys.slice(0, book + 1))) ?? undefined,
    phases: { middlegame: opt(division.middle), endgame: opt(division.end) },
    positions: positions.map((p, i) => {
      const tb = inTablebase(p.fen) ? readTablebase(ctx.db, p.fen) : null
      const next = positions[i + 1]
      const score = p.moveUci && next ? moveScore(evaluations[i], p.moveUci, { terminal: next.terminal, evaluations: evaluations[i + 1] }) : null
      return {
        ply: p.ply,
        phase: phaseAt(p.ply, division),
        fen: p.fen,
        side_to_move: p.sideToMove,
        legal_moves: p.legalMoves,
        material: materialOf(p.fen),
        terminal: p.terminal ?? undefined,
        move: p.moveSan && p.moveUci ? { san: p.moveSan, uci: p.moveUci, score: score ? scored(score, wantsWin(args)) : undefined } : undefined,
        in_book: openings !== null && book > 0 && p.ply <= book,
        evaluations: evaluations[i].map(evaluation(p.fen, wantsWin(args))),
        tablebase: tb ? { ...tablebaseResult(tb), moves: tablebaseMoves(tb) } : undefined
      }
    })
  }
}

/** Every analysed game of a player, oldest analysis first, so a client can carry on with `analysed_after`. */
function playerAnalyses(ctx: AppContext, { base, args }: Request): ByteStream {
  const filter = gameFilter(ctx, args)
  const ids = ctx.db.prepare(`SELECT g.id FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND g.analysed_at IS NOT NULL ORDER BY g.analysed_at, g.id LIMIT $limit`)
    .all({ ...filter.params, limit: args.limit ? Number(args.limit) : -1 }).map((r) => String(r.id))
  return new ByteStream({ 'Content-Type': 'application/x-ndjson; charset=utf-8' }, async function* () {
    for (const id of ids) {
      let line: Api.GameAnalysisLine
      try {
        line = { id, ...gameAnalysis(ctx, { base, args: { id, win_chance: args.win_chance } }) }
      } catch (error) {
        if (error instanceof HttpError) continue // deleted while this was being sent
        throw error
      }
      yield JSON.stringify(line) + '\n'
      await new Promise((resolve) => setImmediate(resolve))
    }
  })
}

// ---------- Lichess data ----------

function lichessData(ctx: AppContext, data: LichessData): Db {
  if (!ctx.lichess || !importInfo(ctx.lichess, data)) {
    throw new HttpError(503, `The Lichess ${data} have not been imported. Run \`npm run lichess -- ${data}\` and restart.`)
  }
  return ctx.lichess
}

/** Lichess couldn't help: busy, rate limited, refused the token, or unreachable. */
function lichessFailure(error: unknown): never {
  if (error instanceof LichessError) throw new HttpError(503, error.message)
  throw error
}

const tablebaseResult = (e: TablebaseEntry): Api.TablebaseResult => ({
  category: e.category, result: resultOf(e.category) ?? undefined, dtz: opt(e.dtz), dtm: opt(e.dtm)
})

/** Lichess gives each move's result for the opponent. This turns it round to the side moving. */
const FLIP = { win: 'loss', draw: 'draw', loss: 'win' } as const

async function tablebase(ctx: AppContext, { args }: Request): Promise<Api.Tablebase> {
  const { fen } = readPosition(args.fen)
  if (!inTablebase(fen)) throw new HttpError(400, 'The tablebase covers positions with 7 or fewer pieces and no castling rights.')
  const entry = await fetchTablebase(ctx.db, fen, { fetchImpl: ctx.fetchImpl }).catch(lichessFailure)
  return {
    fen,
    ...tablebaseResult(entry),
    moves: tablebaseMoves(entry)
  }
}

/** Every legal move, with its result for the side making it. */
const tablebaseMoves = (e: TablebaseEntry): Api.PositionTablebase['moves'] => e.moves.map((m) => {
  const r = resultOf(m.category)
  return { san: m.san, uci: m.uci, result: r ? FLIP[r] : undefined }
})

async function explorer(ctx: AppContext, { args }: Request): Promise<Api.Explorer> {
  const { fen } = readPosition(args.fen)
  const database = args.database as 'lichess' | 'masters'
  if (args.since && args.until && args.since > args.until) throw new HttpError(400, '"since" is after "until".')
  const result = await fetchExplorer(ctx.db, {
    fen, database, moves: Number(args.limit), since: args.since, until: args.until,
    speeds: args.speeds?.split(','), ratings: args.ratings?.split(',')
  }, { fetchImpl: ctx.fetchImpl }).catch(lichessFailure)
  return { fen, database, ...result }
}

const puzzle = (base: string, p: Puzzle): Api.Puzzle => ({
  '@id': `${base}/puzzle/${p.id}`,
  url: `https://lichess.org/training/${p.id}`,
  id: p.id, fen: p.fen, moves: p.moves, rating: p.rating, popularity: p.popularity, plays: p.plays, themes: p.themes,
  opening_tags: p.openingTags,
  game_url: p.gameUrl ?? undefined
})

interface PuzzleFilter {
  db: Db
  themes: string[]
  minRating: number
  maxRating: number
  /** Index into the puzzle index's tags. */
  tag: number | null
  tagName: string | null
}

function puzzleFilter(ctx: AppContext, args: Record<string, string>): PuzzleFilter {
  const db = lichessData(ctx, 'puzzles')
  const [minRating, maxRating] = [Number(args.min_rating), Number(args.max_rating)]
  if (minRating > maxRating) throw new HttpError(400, '"min_rating" is higher than "max_rating".')
  const themes = args.themes?.split(',') ?? []
  const known = puzzleThemeCounts(db)
  const unknown = themes.filter((t) => !(t in known))
  if (unknown.length) throw new HttpError(400, `Unknown puzzle theme: ${unknown.join(', ')}. GET /puzzles/themes lists them.`)
  let tag: number | null = null
  if (args.opening || args.fen) {
    const index = puzzleIndexInfo(ctx.db)
    if (!index) throw new HttpError(503, 'The puzzle index has not been built. Run `npm run lichess -- puzzle-index`.')
    if (args.opening) {
      tag = index.tags.indexOf(args.opening)
      if (tag < 0) throw new HttpError(400, `Unknown opening tag "${args.opening}". GET /puzzles/openings lists them.`)
    }
  }
  return { db, themes, minRating, maxRating, tag, tagName: args.opening ?? null }
}

const matches = (f: PuzzleFilter, p: Puzzle) =>
  p.rating >= f.minRating && p.rating <= f.maxRating &&
  (!f.themes.length || f.themes.some((t) => p.themes.includes(t))) &&
  (f.tagName === null || p.openingTags.includes(f.tagName))

/** Puzzle index rows read for one page at most, so a rare theme can't make a request slow. A page can then be short. */
const MAX_SCAN = 20_000

function findPuzzles(ctx: AppContext, { base, args }: Request): Api.PuzzleList {
  if (!args.opening && !args.fen) throw new HttpError(400, 'Give an "opening" or a "fen". For any puzzle, use GET /puzzles/random.')
  const f = puzzleFilter(ctx, args)
  const limit = Number(args.limit)
  const [cursorRating, cursorId] = args.cursor ? [Number(args.cursor.split('~')[0]), args.cursor.split('~')[1]] : [-1, '']
  const after = (p: { rating: number; id: string }) => p.rating > cursorRating || (p.rating === cursorRating && p.id > cursorId)
  const found: Puzzle[] = []
  let lastSeen: { rating: number; id: string } | null = null
  let more = false
  if (args.fen) {
    const key = positionKey(readPosition(args.fen).key)
    const all = ctx.db.prepare('SELECT puzzle_id FROM puzzle_positions WHERE key = ?').all(key)
      .map((r) => puzzleById(f.db, String(r.puzzle_id))).filter((p) => p !== null && matches(f, p) && after(p)) as Puzzle[]
    all.sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1))
    found.push(...all.slice(0, limit))
    more = all.length > limit
    lastSeen = found.at(-1) ?? null
  } else {
    let scanned = 0
    const rows = ctx.db.prepare(`SELECT rating, puzzle_id FROM puzzle_openings WHERE tag = ? AND rating BETWEEN ? AND ?
      AND (rating, puzzle_id) > (?, ?) ORDER BY rating, puzzle_id`).iterate(f.tag, f.minRating, f.maxRating, cursorRating, cursorId)
    for (const r of rows) {
      if (found.length === limit || scanned === MAX_SCAN) { more = true; break }
      scanned++
      lastSeen = { rating: Number(r.rating), id: String(r.puzzle_id) }
      const p = puzzleById(f.db, lastSeen.id)
      if (p && matches(f, p)) found.push(p)
    }
  }
  const { cursor: _, ...query } = args
  return {
    puzzles: found.map((p) => puzzle(base, p)),
    next: more && lastSeen ? `${base}/puzzles?${new URLSearchParams({ ...query, cursor: `${lastSeen.rating}~${lastSeen.id}` })}` : undefined
  }
}

function randomPuzzleFor(ctx: AppContext, { base, args }: Request): Api.Puzzle {
  const f = puzzleFilter(ctx, args)
  let found: Puzzle | null = null
  if (f.tag === null) {
    found = randomPuzzle(f.db, { themes: f.themes, minRating: f.minRating, maxRating: f.maxRating })
  } else {
    const near = ctx.db.prepare('SELECT puzzle_id FROM puzzle_openings WHERE tag = ? AND rating BETWEEN ? AND ? ORDER BY rating LIMIT 200')
    for (let attempt = 0; attempt < 6 && !found; attempt++) {
      const start = attempt < 3 ? Math.round(f.minRating + Math.random() * (f.maxRating - f.minRating)) : f.minRating
      const pool = near.all(f.tag, start, f.maxRating).map((r) => puzzleById(f.db, String(r.puzzle_id)))
        .filter((p): p is Puzzle => p !== null && matches(f, p) && p.plays >= QUALITY.minPlays && p.popularity >= QUALITY.minPopularity)
      if (pool.length) found = pool[Math.floor(Math.random() * pool.length)]
    }
  }
  if (!found) throw new HttpError(404, 'No puzzle matches.')
  return puzzle(base, found)
}

function searchOpenings(ctx: AppContext, { args }: Request): Api.OpeningList {
  const words = (args.name ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const rows = lichessData(ctx, 'openings')
    .prepare(`SELECT eco, name, pgn, uci, fen_key FROM opening_lines
      WHERE substr(eco, 1, length(?1)) = ?1 ORDER BY eco, name, length(uci)`).all(args.eco ?? '')
    .filter((r) => words.every((w) => String(r.name).toLowerCase().includes(w)))
  return {
    openings: rows.slice(0, Number(args.limit)).map((r) => ({
      eco: String(r.eco), name: String(r.name), pgn: String(r.pgn), uci: String(r.uci).split(' '), fen: String(r.fen_key)
    }))
  }
}

function status(ctx: AppContext): Api.Status {
  const total = (sql: string) => Number(ctx.db.prepare(sql).get()!.n)
  const info = (data: LichessData) => importInfo(ctx.lichess, data)
  const [o, p, e] = [info('openings'), info('puzzles'), info('evals')]
  const index = puzzleIndexInfo(ctx.db)
  return {
    version: ctx.version,
    stockfish: ctx.evaluator !== null,
    maia: Boolean(ctx.maia),
    chesscom_contact: ctx.chesscomContact,
    lichess_token: Boolean(ctx.lichessToken),
    keys_required: Boolean(ctx.keysRequired),
    lichess: {
      openings: o ? { lines: Number(o.lines), imported_at: seconds(o.importedAt)! } : undefined,
      puzzles: p ? { puzzles: Number(p.puzzles), imported_at: seconds(p.importedAt)! } : undefined,
      evaluations: e ? { positions: Number(e.positions), imported_at: seconds(e.importedAt)! } : undefined,
      puzzle_index: index ? { puzzles: index.puzzles, built_at: seconds(index.built_at)!, outdated: !p || Number(p.importedAt) !== index.source_imported_at } : undefined
    },
    players: total('SELECT COUNT(*) AS n FROM players'),
    games: total('SELECT COUNT(*) AS n FROM games'),
    games_analysed: total('SELECT COUNT(analysed_at) AS n FROM games')
  }
}

// ---------- All endpoints ----------

export const handlers: Record<EndpointId, Handler> = {
  ...chesscomHandlers,
  ...gameHandlers,
  ...statsHandlers,
  'players/sync': (ctx, { base, args }) =>
    startJob(ctx, { base, args }, 'sync', { site: args.site as Site, username: args.username, since: args.since, full: args.full === 'true' || undefined }),
  'players/list': (ctx, { base, args }): Api.PlayerList => ({
    players: ctx.db.prepare('SELECT * FROM players WHERE (?1 IS NULL OR site = ?1) ORDER BY username, site').all(args.site ?? null).map((r) => player(ctx, base, r))
  }),
  'players/profile': (ctx, { base, args }) => player(ctx, base, playerRow(ctx, args.site as Site, args.username)),
  'players/stats': (ctx, { args }): Api.PlayerStats => JSON.parse(String(playerRow(ctx, args.site as Site, args.username).stats_json)),
  'players/delete': removePlayer,

  'players/group-sync': (ctx, { base, args }) => {
    const type = args.type as GroupType
    return startJob(ctx, { base, args }, 'sync', { group_type: type, group_id: groupId(type, args.id), members: type === 'club' ? args.members as GroupSyncOptions['members'] : undefined, limit: Number(args.limit), since: args.since })
  },
  'players/groups': (ctx, { base, args }): Api.GroupList => ({
    groups: ctx.db.prepare('SELECT * FROM player_groups WHERE (?1 IS NULL OR type = ?1) ORDER BY type, name').all(args.type ?? null).map((r) => presentGroup(ctx, base, r))
  }),
  'players/group': (ctx, { base, args }) => presentGroup(ctx, base, groupRow(ctx, args.type as GroupType, groupId(args.type as GroupType, args.id)), { args }),
  'players/group-delete': (ctx, { args }): Api.DeletedGroup => {
    const type = args.type as GroupType
    const id = groupId(type, args.id)
    groupRow(ctx, type, id)
    ctx.db.prepare('DELETE FROM player_groups WHERE type = ? AND id = ?').run(type, id)
    return { type, id }
  },

  'games/list': listGames,
  'games/export': exportGames,
  'games/archives': archives,
  'games/moves': playerMoves,
  'games/game': game,
  'games/pgn': (ctx, { args }) => new Reply(200, String(gameRow(ctx, args.id).pgn), { 'Content-Type': 'application/x-chess-pgn; charset=utf-8' }),

  'events/sync': (ctx, { base, args }) => {
    checkEventId(args.type as EventType, args.id)
    return startJob(ctx, { base, args }, 'sync', { event_type: args.type as EventType, event_id: args.id, full: args.full === 'true' || undefined })
  },
  'events/list': (ctx, { base, args }): Api.EventList => ({
    events: ctx.db.prepare(`SELECT * FROM events WHERE (?1 IS NULL OR type = ?1)
      ORDER BY json_extract(info_json, '$.start_time') DESC NULLS LAST, name`).all(args.type ?? null).map((r) => presentEvent(ctx, base, r, false))
  }),
  'events/event': (ctx, { base, args }) => presentEvent(ctx, base, eventRow(ctx, args.type as EventType, args.id), true),
  'events/games': eventGames,
  'events/delete': removeEvent,

  'analysis/start-player': (ctx, { base, args }) => {
    const site = args.site as Site
    if (playerRow(ctx, site, args.username).synced_at === null) throw new HttpError(409, `"${args.username}" is still being downloaded for the first time.`)
    return startJob(ctx, { base, args }, 'analysis', { site, username: args.username, time_class: args.time_class, limit: Number(args.limit), nodes: deeper(args) })
  },
  'analysis/start-game': (ctx, { base, args }) => {
    const g = gameRow(ctx, args.id)
    if (g.rules !== 'chess' || g.ply_count === 0) throw new HttpError(409, 'Only standard chess games with moves can be analysed.')
    return startJob(ctx, { base, args }, 'analysis', { game_id: args.id, nodes: deeper(args) })
  },
  'analysis/start-event': (ctx, { base, args }) => {
    const type = args.type as EventType
    if (eventRow(ctx, type, args.id).synced_at === null) throw new HttpError(409, `This ${EVENT_NAME[type]} is still being downloaded for the first time.`)
    return startJob(ctx, { base, args }, 'analysis', { event_type: type, event_id: args.id, limit: Number(args.limit), nodes: deeper(args) })
  },
  'analysis/game': gameAnalysis,
  'analysis/player-analyses': playerAnalyses,
  'analysis/position': evaluatePosition,
  'analysis/move': evaluateMove,
  'analysis/top-moves': bestMoves,
  'analysis/start-batch': startBatch,
  'analysis/batch': batchResults,
  'analysis/human-moves': humanMoves,

  'lichess/opening': (ctx, { args }): Api.PositionOpening => {
    const { fen, key } = readPosition(args.fen)
    const r = lichessData(ctx, 'openings').prepare('SELECT eco, name FROM opening_positions WHERE fen_key = ?').get(key)
    return { fen, in_book: r !== undefined, opening: r?.name ? { eco: String(r.eco), name: String(r.name) } : undefined }
  },
  'lichess/openings': searchOpenings,
  'lichess/explorer': explorer,
  'lichess/tablebase': tablebase,
  'lichess/puzzle': (ctx, { base, args }) => {
    const p = puzzleById(lichessData(ctx, 'puzzles'), args.id)
    if (!p) throw new HttpError(404, `There is no puzzle "${args.id}".`)
    return puzzle(base, p)
  },
  'lichess/puzzles': findPuzzles,
  'lichess/puzzle-random': randomPuzzleFor,
  'lichess/puzzle-themes': (ctx): Api.PuzzleThemes => ({
    themes: Object.entries(puzzleThemeCounts(lichessData(ctx, 'puzzles')))
      .map(([key, puzzles]) => ({ key, name: themeName(key), puzzles })).sort((a, b) => b.puzzles - a.puzzles)
  }),
  'lichess/puzzle-openings': (ctx): Api.PuzzleOpenings => {
    const index = puzzleIndexInfo(ctx.db)
    if (!index) throw new HttpError(503, 'The puzzle index has not been built. Run `npm run lichess -- puzzle-index`.')
    return { openings: index.tags.map((key, i) => ({ key, name: openingTagName(key), puzzles: index.counts[i] })).sort((a, b) => b.puzzles - a.puzzles) }
  },

  'jobs/list': (ctx, { base, args }): Api.JobList => ({
    jobs: listJobs(ctx.db, { username: args.username, status: args.status, limit: Number(args.limit) }).map((j) => presentJob(base, j))
  }),
  'jobs/job': (ctx, { base, args }) => presentJob(base, jobOr404(getJob(ctx.db, Number(args.id)), args.id), ctx.db),
  'jobs/events': followJob,
  'jobs/cancel': (ctx, { base, args }) => presentJob(base, jobOr404(cancelJob(ctx.db, Number(args.id)), args.id), ctx.db),
  'jobs/status': status,
  'jobs/openapi': (ctx, { base }): Api.OpenApi => {
    if (!ctx.openapi) throw new HttpError(503, 'docs/public/openapi.json is missing. Run `npm run openapi`.')
    return { ...ctx.openapi, servers: [{ url: base }] }
  }
}
