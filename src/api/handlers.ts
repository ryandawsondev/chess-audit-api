/** What each endpoint returns. Parameters have been checked against the catalogue by then. */
import { createHash } from 'node:crypto'
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { deleteEvent, EVENT_NAME, type EventInfo, type EventType } from '../chesscom/events.ts'
import type { GroupInfo, GroupSyncOptions, GroupType, Member } from '../chesscom/groups.ts'
import { transaction, type Db } from '../db.ts'
import { loadGame } from '../engine/analyse.ts'
import { phaseAt } from '../engine/divider.ts'
import { evaluationsOf, isCovered, moveScore, NODES, stockfishEvaluations, topMoves, type EvaluationSource } from '../engine/evaluations.ts'
import { MaiaError } from '../engine/maia.ts'
import { fenKey, positionKey, terminalState } from '../engine/replay.ts'
import { buildEventFilter, NEWEST, PLAYED } from '../games/filter.ts'
import { deletePlayer, outcomeOf, type Site } from '../games/store.ts'
import { activeJobsFor, activeJobsForEvent, cancelJob, enqueue, getJob, listJobs, type Job, type JobKind, type JobParams } from '../jobs/queue.ts'
import { addCallback, callbackProblem, presentJob } from '../jobs/callbacks.ts'
import { batchPositions } from '../jobs/run.ts'
import { importInfo, type LichessData } from '../lichess/db.ts'
import { fetchExplorer } from '../lichess/explorer.ts'
import { LichessError } from '../lichess/http.ts'
import { bookLength, nameOpening, type OpeningRule } from '../lichess/openings.ts'
import { puzzleIndexInfo } from '../lichess/puzzleIndex.ts'
import { winChance } from '../engine/winChance.ts'
import { fetchTablebase, inTablebase, readTablebase, resultOf, type TablebaseEntry } from '../lichess/tablebase.ts'
import { breakdownHandlers, count, PAUSE_EVERY, pause, results } from './breakdowns.ts'
import { chesscomHandlers } from './chesscom.ts'
import { extras, keysOf, movesOf, openingsOf, phasesOf, plyRange, whiteWin, WinChances, winChanceAt } from './facts.ts'
import { gameHandlers } from './games.ts'
import { annotatedPgn } from './pgn.ts'
import { puzzleHandlers } from './puzzles.ts'
import { statsHandlers } from './stats.ts'
import { ByteStream, EventStream, HttpError, LOOPBACK_HOSTS, opt, Reply, seconds, sleep, type AppContext, type Handler, type Request, type Row } from './common.ts'
import { evaluation, gameFilter, gameRow, gameSummary, hasWords, lichessData, materialOf, playerRow, readPosition, scored, side, wantsWin } from './lookup.ts'
import { CSV_COLUMNS, gameFilters, MAX_BATCH, type EndpointId } from './endpoints.ts'

export { EventStream, HttpError, Reply, type AppContext, type Request } from './common.ts'
export { clockOf, materialOf, readPosition, sanLine } from './lookup.ts'

// ---------- Players ----------

function player(ctx: AppContext, base: string, row: Row): Api.Player {
  const site = row.site as Site
  const username = String(row.username)
  const p = JSON.parse(String(row.profile_json))
  const counts = ctx.db.prepare(`
    SELECT time_class, COUNT(*) AS total, SUM(game_id IN (SELECT id FROM games WHERE analysed_at IS NOT NULL)) AS analysed
    FROM player_games WHERE site = ? AND username = ? GROUP BY time_class`).all(site, username)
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
  const filtered = members.filter((m) => (!args.downloaded || downloaded.has(m.username) === (args.downloaded === 'true')) &&
    (!args.activity || (m.activity !== undefined && args.activity.split(',').includes(m.activity))) && (!args.username || m.username.includes(args.username)))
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

const OLDEST = 'pg.end_time, pg.game_id'

async function listGames(ctx: AppContext, { base, args }: Request): Promise<Api.GameList> {
  const filter = gameFilter(ctx, args)
  const limit = Number(args.limit)
  const oldest = args.order === 'oldest'
  let where = filter.where
  const params = { ...filter.params, limit: limit + 1 }
  if (args.cursor) {
    const [time, id] = args.cursor.split('~')
    where += ` AND (pg.end_time, pg.game_id) ${oldest ? '>' : '<'} ($cursor_time, $cursor_id)`
    Object.assign(params, { cursor_time: Number(time), cursor_id: id })
  }
  const reached = filter.position === null ? '' : ', (SELECT MIN(ply) FROM game_positions gp WHERE gp.game_id = g.id AND gp.key = $position) AS reached_ply'
  const rows = ctx.db.prepare(`SELECT g.*${reached} FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${where} ORDER BY ${oldest ? OLDEST : NEWEST} LIMIT $limit`).all(params)
  const page = rows.slice(0, limit)
  let next: string | undefined
  if (rows.length > limit) {
    const { site, username, ...query } = args
    const last = page[page.length - 1]
    next = `${base}/player/${site}/${username}/games?${new URLSearchParams({ ...query, cursor: `${last.end_time}~${last.id}` })}`
  }
  const games: Api.GameSummary[] = []
  for (const g of page) {
    if (args.include) await pause() // phases take a while the first time
    games.push({ ...gameSummary(base, g), ...extras(ctx, g, args) })
  }
  return { games, next }
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportGames(ctx: AppContext, { base, args }: Request): Reply | ByteStream {
  const { where, params } = gameFilter(ctx, args)
  const order = args.order === 'newest' ? NEWEST : OLDEST
  const name = `${args.site}-${args.username}-games.${args.format}`
  if (args.format === 'ndjson') {
    const ids = ctx.db.prepare(`SELECT g.id FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${where} ORDER BY ${order}`).all(params)
    plyRange(args) // a bad range is an error now, not halfway through the reply
    const read = ctx.db.prepare('SELECT * FROM games WHERE id = ?')
    return new ByteStream({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` }, async function* () {
      for (const { id } of ids) {
        await pause()
        const g = read.get(id)
        if (g) yield JSON.stringify({ ...gameSummary(base, g), ...extras(ctx, g, args) }) + '\n' // else deleted while this was being sent
      }
    })
  }
  const rows = ctx.db.prepare(`SELECT g.* FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${where} ORDER BY ${order}`).all(params)
  if (args.format === 'pgn') {
    const body = rows.map((g) => String(g.pgn).trim()).filter(Boolean).join('\n\n') + '\n'
    return new Reply(200, body, { 'Content-Type': 'application/x-chess-pgn; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` })
  }
  const columns = (args.columns?.split(',') ?? CSV_COLUMNS) as (typeof CSV_COLUMNS)[number][]
  const lines = rows.map((g) => [
    g.id, g.site, g.url, g.end_time, g.time_class, g.time_control, g.rules, g.rated === null ? '' : g.rated === 1,
    g.white_username, g.white_rating, g.white_result, g.black_username, g.black_rating, g.black_result,
    g.eco, g.opening_name, g.termination, g.ply_count, g.analysed_at !== null
  ]).map((cells) => columns.map((c) => csvCell(cells[CSV_COLUMNS.indexOf(c)])).join(','))
  return new Reply(200, [columns.join(','), ...lines].join('\r\n') + '\r\n', {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`
  })
}

function archives(ctx: AppContext, { args }: Request): Api.ArchiveList {
  const site = args.site as Site
  const filter = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`
    SELECT CAST(strftime('%Y', pg.end_time, 'unixepoch') AS INTEGER) AS year, CAST(strftime('%m', pg.end_time, 'unixepoch') AS INTEGER) AS month, COUNT(*) AS games
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${filter.where} GROUP BY year, month ORDER BY year, month`).all(filter.params)
  const fetched = new Map(site === 'chesscom'
    ? ctx.db.prepare('SELECT year, month, fetched_at FROM archives WHERE username = ?').all(args.username).map((r) => [`${r.year}-${r.month}`, Number(r.fetched_at)])
    : [])
  return {
    archives: rows.map((r) => ({ year: Number(r.year), month: Number(r.month), games: Number(r.games), fetched_at: seconds(fetched.get(`${r.year}-${r.month}`)) }))
  }
}

async function playerMoves(ctx: AppContext, { args }: Request): Promise<Api.PlayerMoves> {
  const { fen, key, chess } = readPosition(args.fen)
  // The position isn't one of the filters here: `last` means the latest games, whether or not they reached it.
  const { fen: _, ...filters } = args
  const filter = gameFilter(ctx, filters)
  const toMove: Api.Colour = chess.turn() === 'w' ? 'white' : 'black'
  const colour: Api.Colour = args.by === 'player' ? toMove : toMove === 'white' ? 'black' : 'white'
  // A game can pass through the position twice; the first time counts.
  const rows = ctx.db.prepare(`
    SELECT g.id, g.white_result, g.black_result, g.end_time, gp.move, m.spent_ms
    FROM (SELECT game_id, MIN(ply) AS ply FROM game_positions WHERE key = $position GROUP BY game_id) r
    JOIN game_positions gp ON gp.game_id = r.game_id AND gp.ply = r.ply
    JOIN games g ON g.id = r.game_id JOIN player_games pg ON pg.game_id = g.id
    LEFT JOIN moves m ON m.game_id = g.id AND m.ply = r.ply + 1
    WHERE ${filter.where} AND ${PLAYED} AND lower(g.${colour}_username) = $username`).all({ ...filter.params, position: positionKey(key) })
  type Played = Api.Results & { last_played: number; spent: number[]; win: WinChances }
  const total = results()
  const all = new WinChances()
  const byMove = new Map<string, Played>()
  let endedHere = 0
  for (const [i, r] of rows.entries()) {
    if (args.at_ply && i % PAUSE_EVERY === PAUSE_EVERY - 1) await pause()
    const outcome = outcomeOf(String(r[`${colour}_result`]))
    const win = args.at_ply ? winChanceAt(ctx, String(r.id), Number(args.at_ply), colour) : null
    count(total, outcome)
    all.add(win)
    if (r.move === null) { endedHere++; continue }
    const m = byMove.get(String(r.move)) ?? { ...results(), last_played: 0, spent: [], win: new WinChances() }
    count(m, outcome)
    m.win.add(win)
    if (r.spent_ms !== null) m.spent.push(Number(r.spent_ms))
    m.last_played = Math.max(m.last_played, Number(r.end_time))
    byMove.set(String(r.move), m)
  }
  const san = new Map(chess.moves({ verbose: true }).map((m) => [m.lan, m.san]))
  return {
    fen, side_to_move: toMove, by: args.by as 'player' | 'opponent', ...total, ...(args.at_ply ? all.present() : {}), ended_here: endedHere,
    moves: [...byMove].filter(([, m]) => m.games >= Number(args.min_games)).map(([uci, { spent, win, ...m }]) => ({
      uci, san: san.get(uci) ?? uci, ...m,
      mean_ms: spent.length ? Math.round(spent.reduce((a, b) => a + b, 0) / spent.length) : undefined,
      ...(args.at_ply ? win.present() : {})
    })).sort((a, b) => b.games - a.games || b.last_played - a.last_played)
  }
}

function game(ctx: AppContext, { base, args }: Request): Api.Game {
  const g = gameRow(ctx, args.id)
  return {
    ...gameSummary(base, g),
    final_fen: (g.final_fen as string | null) ?? undefined,
    ...extras(ctx, g, args),
    moves: movesOf(ctx, g, plyRange(args), (args.include ?? '').split(',').includes('fens'))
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

/** `include`: which of the long lists to send. None in a list of events. */
function presentEvent(ctx: AppContext, base: string, row: Row, include?: string): Api.Event {
  const info = JSON.parse(String(row.info_json)) as EventInfo
  const counts = ctx.db.prepare(`SELECT COUNT(*) AS games, COUNT(g.analysed_at) AS analysed FROM event_games eg JOIN games g ON g.id = eg.game_id
    WHERE eg.type = ? AND eg.event_id = ?`).get(String(row.type), String(row.id))!
  const { description, players, rounds, boards, teams, ...summary } = info
  const wanted = new Set(include?.split(','))
  return {
    '@id': `${base}/event/${row.type}/${encodeURIComponent(String(row.id))}`,
    ...summary,
    synced_at: seconds(row.synced_at),
    games: Number(counts.games),
    analysed: Number(counts.analysed),
    ...(include === undefined ? {} : {
      description, boards,
      players: wanted.has('players') ? players : undefined, rounds: wanted.has('rounds') ? rounds : undefined, teams: wanted.has('teams') ? teams : undefined
    })
  }
}

async function eventGames(ctx: AppContext, { base, args }: Request): Promise<Api.EventGameList> {
  const type = args.type as EventType
  eventRow(ctx, type, args.id)
  const limit = Number(args.limit)
  const filter = buildEventFilter(args)
  let where = filter.where
  const params = { ...filter.params, limit: limit + 1 }
  if (args.cursor) {
    const [time, id] = args.cursor.split('~')
    where += ' AND (g.end_time, g.id) > ($cursor_time, $cursor_id)'
    Object.assign(params, { cursor_time: Number(time), cursor_id: id })
  }
  const rows = ctx.db.prepare(`SELECT g.*, eg.round, eg.grp, eg.board FROM event_games eg JOIN games g ON g.id = eg.game_id
    WHERE ${where} ORDER BY g.end_time, g.id LIMIT $limit`).all(params)
  const page = rows.slice(0, limit)
  let next: string | undefined
  if (rows.length > limit) {
    const { type: _, id, ...query } = args
    const last = page[page.length - 1]
    next = `${base}/event/${type}/${encodeURIComponent(id)}/games?${new URLSearchParams({ ...query, cursor: `${last.end_time}~${last.id}` })}`
  }
  const games: Api.EventGame[] = []
  for (const g of page) {
    if (args.include) await pause()
    games.push({ ...gameSummary(base, g), ...extras(ctx, g, args), round: opt(g.round), group: opt(g.grp), board: opt(g.board) })
  }
  return { games, next }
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
async function ensureCovered(ctx: AppContext, fen: string, key: string, nodes = NODES, source: EvaluationSource = 'any'): Promise<void> {
  if (isCovered(evaluationsOf(ctx.db, ctx.lichess, key, source), nodes > NODES ? nodes : 0)) return
  await search(ctx, fen, nodes)
}

async function evaluatePosition(ctx: AppContext, { args }: Request): Promise<Api.PositionEvaluation> {
  const { fen, key, chess } = readPosition(args.fen)
  const terminal = terminalState(chess) ?? undefined
  const head = { fen, side_to_move: side(chess), terminal }
  if (terminal) return { ...head, evaluations: [] }
  const nodes = Number(args.nodes)
  if (args.source === 'lichess') lichessData(ctx, 'evals')
  else if (args.search === 'false') { /* only what is known */ }
  else if (args.source === 'stockfish') await search(ctx, fen, nodes)
  else await ensureCovered(ctx, fen, key, nodes)
  return { ...head, evaluations: evaluationsOf(ctx.db, ctx.lichess, key, args.source as EvaluationSource).map(evaluation(fen, wantsWin(args))) }
}

/** Plays a move given in SAN or UCI. */
function readMove(chess: Chess, text: string) {
  const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text) ? text : null
  try {
    return chess.move(uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] } : text)
  } catch {
    throw new HttpError(400, `"${text}" is not a legal move here.`)
  }
}

async function evaluateMove(ctx: AppContext, { args }: Request): Promise<Api.MoveEvaluation> {
  const { fen, key, chess } = readPosition(args.fen)
  if (terminalState(chess)) throw new HttpError(400, 'The game is over in this position.')
  const move = readMove(chess, args.move)
  const nodes = Number(args.nodes)
  const source = args.source as EvaluationSource
  if (source === 'lichess') lichessData(ctx, 'evals')
  // Lichess's evaluations can't be added to, so with only those there is nothing to search.
  const cover = async (fen: string, key: string) => { if (args.search !== 'false' && source !== 'lichess') await ensureCovered(ctx, fen, key, nodes, source) }
  await cover(fen, key)
  const here = evaluationsOf(ctx.db, ctx.lichess, key, source)
  let score = moveScore(here, move.lan, { terminal: null, evaluations: [] })
  if (score?.from !== 'ranked_line') {
    const terminal = terminalState(chess)
    if (!terminal) await cover(chess.fen(), fenKey(chess.fen()))
    score = moveScore(here, move.lan, { terminal, evaluations: terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, fenKey(chess.fen()), source) })
  }
  if (!score) throw new HttpError(404, `Nothing is known about "${move.san}" here${args.search === 'false' ? ', and search=false stops a search' : ' from Lichess'}.`)
  return { fen, move: { san: move.san, uci: move.lan }, score: scored(score, wantsWin(args)), evaluations: here.map(evaluation(fen, wantsWin(args))) }
}

async function bestMoves(ctx: AppContext, { args }: Request): Promise<Api.TopMoves> {
  const { fen, chess } = readPosition(args.fen)
  if (terminalState(chess)) throw new HttpError(400, 'The game is over in this position.')
  if (!ctx.evaluator) throw new HttpError(503, 'Stockfish is not installed. Run `npm run install-stockfish` and restart.')
  const only = args.moves && [...new Set(args.moves.split(',').map((text) => readMove(new Chess(fen), text).lan))]
  const limit = only ? only.length : Number(args.limit)
  let found
  try {
    found = await ctx.evaluator.rank(fen, limit, Number(args.nodes), only || undefined)
  } catch {
    throw new HttpError(500, 'Stockfish could not evaluate this position.')
  }
  const { source, moves } = topMoves(args.source === 'stockfish' ? null : ctx.lichess, fen, found, limit, only || undefined)
  return { fen, side_to_move: side(chess), source, moves: moves.map((m) => ({ ...m, cp: opt(m.cp), mate: opt(m.mate), win_chance: wantsWin(args) ? opt(winChance(m)) : undefined })) }
}

/** A job's node budget: left out at the usual one, so the same work is still recognised as the same. */
const deeper = (args: Record<string, string>) => (Number(args.nodes) > NODES ? Number(args.nodes) : undefined)

const ownSearches = (args: Record<string, string>) => (args.source === 'stockfish' ? 'stockfish' : undefined)

/** What every analysis job can be asked for: how deep, which positions, and whether to look endgames up. */
function analysisOptions(args: Record<string, string>): Pick<JobParams, 'nodes' | 'source' | 'from_ply' | 'to_ply' | 'tablebase'> {
  const { from, to } = plyRange(args)
  return { nodes: deeper(args), source: ownSearches(args), from_ply: from || undefined, to_ply: to === Infinity ? undefined : to, tablebase: args.tablebase === 'false' ? false : undefined }
}

/** The filters given that a job doesn't have a field of its own for. */
function jobFilters(args: Record<string, string>): Record<string, string> | undefined {
  const given = Object.fromEntries(gameFilters.filter((p) => p.name !== 'time_class' && args[p.name] !== undefined).map((p) => [p.name, args[p.name]]))
  if (args.fen) given.fen = readPosition(args.fen).fen
  return Object.keys(given).length ? given : undefined
}

function startGames(ctx: AppContext, { base, args, body }: Request): Reply {
  const ids = [...new Set((body ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean))]
  if (!ids.length) throw new HttpError(400, 'Send the games in the body, one ID per line.')
  if (ids.length > MAX_BATCH) throw new HttpError(400, `A job can have up to ${MAX_BATCH} games. This one has ${ids.length}.`)
  for (const id of ids) {
    const g = gameRow(ctx, id)
    if (g.rules !== 'chess' || g.ply_count === 0) throw new HttpError(409, `Only standard chess games with moves can be analysed. "${id}" isn't one.`)
  }
  const checksum = createHash('sha1').update(ids.join('\n')).digest('hex').slice(0, 16)
  return startJob(ctx, { base, args }, 'analysis', { games: ids.length, checksum, ...analysisOptions(args) }, (job) => {
    const insert = ctx.db.prepare('INSERT INTO job_games (job_id, idx, game_id) VALUES (?, ?, ?)')
    ids.forEach((id, i) => insert.run(job.id, i, id))
  })
}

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
  return startJob(ctx, { base, args }, 'evaluate', { positions: fens.length, checksum, nodes: deeper(args), source: ownSearches(args) }, (job) => {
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
      return { fen, side_to_move: side(chess), terminal, evaluations: terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, fenKey(fen), args.source as EvaluationSource).map(evaluation(fen, wantsWin(args))) }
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
      .map(([uci, probability]) => ({ uci, san: san.get(uci)!, probability })).sort((a, b) => b.probability - a.probability).slice(0, args.top ? Number(args.top) : undefined)
  }
}

function gameAnalysis(ctx: AppContext, { base, args }: Request): Api.GameAnalysis {
  const row = gameRow(ctx, args.id)
  const self = `${base}/game/${encodeURIComponent(args.id)}`
  const partial = args.partial === 'true'
  if (partial && row.rules !== 'chess') throw new HttpError(404, 'Only standard chess games can be analysed.')
  if (row.analysed_at === null && !partial) {
    throw new HttpError(404, `Game "${args.id}" has not been analysed. Send POST /game/${args.id}/analysis first, or add partial=true for what is known so far.`)
  }
  const wants = new Set(args.include.split(','))
  const range = plyRange(args)
  // One more than asked for: a move can be scored from the position after it.
  const { positions, complete } = loadGame(ctx.db, args.id, range.to + 1)
  const openings = openingsOf(ctx)
  const keys = openings ? keysOf(ctx.db, openings, args.id) : []
  const book = openings ? bookLength(openings, keys) : 0
  const opening = openings && nameOpening(openings, keys, args.opening_rule as OpeningRule)
  const evaluations = positions.map((p) => (p.terminal || p.ply < range.from ? [] : evaluationsOf(ctx.db, ctx.lichess, p.fenKey, args.source as EvaluationSource)))
  const division = phasesOf(ctx.db, args.id)
  const clocks = new Map(wants.has('clock')
    ? ctx.db.prepare('SELECT ply, clock_ms, spent_ms FROM moves WHERE game_id = ?').all(args.id).map((m) => [Number(m.ply) - 1, { clock_ms: opt<number>(m.clock_ms), spent_ms: opt<number>(m.spent_ms) }])
    : [])
  const shown = positions.filter((p) => p.ply >= range.from && p.ply <= range.to)
  return {
    '@id': `${self}/analysis`,
    game: self,
    analysed_at: seconds(row.analysed_at),
    complete,
    opening: opening ?? undefined,
    phases: { middlegame: opt(division.middle), endgame: opt(division.end) },
    win_chances: wants.has('win_chances') ? shown.map((p) => whiteWin(p, evaluations[p.ply])) : undefined,
    positions: shown.map((p) => {
      const tb = wants.has('tablebase') && inTablebase(p.fen) ? readTablebase(ctx.db, p.fen) : null
      const next = positions[p.ply + 1]
      const score = p.moveUci && next ? moveScore(evaluations[p.ply], p.moveUci, { terminal: next.terminal, evaluations: evaluations[p.ply + 1] }) : null
      return {
        ply: p.ply,
        phase: phaseAt(p.ply, division),
        fen: p.fen,
        side_to_move: p.sideToMove,
        legal_moves: p.legalMoves,
        material: materialOf(p.fen),
        terminal: p.terminal ?? undefined,
        move: p.moveSan && p.moveUci ? { san: p.moveSan, uci: p.moveUci, score: score ? scored(score, wantsWin(args)) : undefined, ...clocks.get(p.ply) } : undefined,
        in_book: book > 0 && p.ply <= book,
        evaluations: wants.has('evaluations') ? evaluations[p.ply].map(evaluation(p.fen, wantsWin(args))) : [],
        tablebase: tb ? { ...tablebaseResult(tb), moves: tablebaseMoves(tb) } : undefined
      }
    })
  }
}

/** Every analysed game of a player, oldest analysis first, so a client can carry on with `analysed_after`. */
function playerAnalyses(ctx: AppContext, { base, args }: Request): ByteStream {
  const filter = gameFilter(ctx, args)
  // With `partial`, games not analysed as a whole come too, after the ones that are.
  const which = args.partial === 'true' ? "g.rules = 'chess'" : 'g.analysed_at IS NOT NULL'
  const ids = ctx.db.prepare(`SELECT g.id FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND ${which} ORDER BY g.analysed_at IS NULL, g.analysed_at, pg.end_time, g.id LIMIT $limit`)
    .all({ ...filter.params, limit: args.limit ? Number(args.limit) : -1 }).map((r) => String(r.id))
  plyRange(args) // a bad range is an error now, not halfway through the reply
  return new ByteStream({ 'Content-Type': 'application/x-ndjson; charset=utf-8' }, async function* () {
    for (const id of ids) {
      let line: Api.GameAnalysisLine
      try {
        line = { id, ...gameAnalysis(ctx, { base, args: { ...args, id } }) }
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
    fen, database, moves: Number(args.limit), topGames: Number(args.top_games), since: args.since, until: args.until,
    speeds: args.speeds?.split(','), ratings: args.ratings?.split(',')
  }, { fetchImpl: ctx.fetchImpl }).catch(lichessFailure)
  return { fen, database, ...result }
}

function searchOpenings(ctx: AppContext, { args }: Request): Api.OpeningList {
  const start = args.moves?.replaceAll(',', ' ')
  const rows = lichessData(ctx, 'openings')
    .prepare(`SELECT eco, name, pgn, uci, fen_key FROM opening_lines
      WHERE substr(eco, 1, length(?1)) = ?1 ORDER BY eco, name, length(uci)`).all(args.eco ?? '')
    .filter((r) => hasWords(String(r.name), args.name) && (!start || `${r.uci} `.startsWith(`${start} `)))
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
    games_analysed: total('SELECT COUNT(*) AS n FROM games WHERE analysed_at IS NOT NULL')
  }
}

// ---------- All endpoints ----------

export const handlers: Record<EndpointId, Handler> = {
  ...chesscomHandlers,
  ...gameHandlers,
  ...puzzleHandlers,
  ...statsHandlers,
  ...breakdownHandlers,
  'players/sync': (ctx, { base, args }) =>
    startJob(ctx, { base, args }, 'sync', { site: args.site as Site, username: args.username, since: args.since, until: args.until, profile_only: args.profile_only === 'true' || undefined, full: args.full === 'true' || undefined }),
  'players/list': (ctx, { base, args }): Api.PlayerList => ({
    players: ctx.db.prepare('SELECT * FROM players WHERE (?1 IS NULL OR site = ?1) AND (?2 IS NULL OR instr(username, ?2) > 0) ORDER BY username, site').all(args.site ?? null, args.username ?? null).map((r) => player(ctx, base, r))
  }),
  'players/profile': (ctx, { base, args }) => player(ctx, base, playerRow(ctx, args.site as Site, args.username)),
  'players/stats': (ctx, { args }): Api.PlayerStats => JSON.parse(String(playerRow(ctx, args.site as Site, args.username).stats_json)),
  'players/delete': removePlayer,

  'players/group-sync': (ctx, { base, args }) => {
    const type = args.type as GroupType
    return startJob(ctx, { base, args }, 'sync', { group_type: type, group_id: groupId(type, args.id), members: type === 'club' ? args.members as GroupSyncOptions['members'] : undefined, limit: Number(args.limit),
      offset: Number(args.offset) || undefined, downloaded: args.downloaded ? args.downloaded === 'true' : undefined, since: args.since, until: args.until })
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
  'games/pgn': (ctx, { args }) => new Reply(200, annotatedPgn(ctx, gameRow(ctx, args.id), { clocks: args.clocks === 'true', evals: args.evals === 'true', source: args.source as EvaluationSource }), { 'Content-Type': 'application/x-chess-pgn; charset=utf-8' }),

  'events/sync': (ctx, { base, args }) => {
    checkEventId(args.type as EventType, args.id)
    return startJob(ctx, { base, args }, 'sync', { event_type: args.type as EventType, event_id: args.id, full: args.full === 'true' || undefined })
  },
  'events/list': (ctx, { base, args }): Api.EventList => ({
    events: ctx.db.prepare(`SELECT * FROM events WHERE (?1 IS NULL OR type = ?1)
      ORDER BY json_extract(info_json, '$.start_time') DESC NULLS LAST, name`).all(args.type ?? null)
      .filter((r) => (!args.status || String(r.status).toLowerCase() === args.status) && hasWords(String(r.name), args.name) &&
        (!args.time_class || args.time_class.split(',').includes(String((JSON.parse(String(r.info_json)) as EventInfo).time_class))))
      .map((r) => presentEvent(ctx, base, r))
  }),
  'events/event': (ctx, { base, args }) => presentEvent(ctx, base, eventRow(ctx, args.type as EventType, args.id), args.include),
  'events/games': eventGames,
  'events/delete': removeEvent,

  'analysis/start-player': (ctx, { base, args }) => {
    const site = args.site as Site
    if (playerRow(ctx, site, args.username).synced_at === null) throw new HttpError(409, `The games of "${args.username}" have not been downloaded yet.`)
    return startJob(ctx, { base, args }, 'analysis', { site, username: args.username, time_class: args.time_class, limit: Number(args.limit), filters: jobFilters(args), ...analysisOptions(args) })
  },
  'analysis/start-games': startGames,
  'analysis/start-game': (ctx, { base, args }) => {
    const g = gameRow(ctx, args.id)
    if (g.rules !== 'chess' || g.ply_count === 0) throw new HttpError(409, 'Only standard chess games with moves can be analysed.')
    return startJob(ctx, { base, args }, 'analysis', { game_id: args.id, ...analysisOptions(args) })
  },
  'analysis/start-event': (ctx, { base, args }) => {
    const type = args.type as EventType
    if (eventRow(ctx, type, args.id).synced_at === null) throw new HttpError(409, `This ${EVENT_NAME[type]} is still being downloaded for the first time.`)
    const filters = Object.fromEntries(['username', 'round', 'group', 'board'].filter((name) => args[name]).map((name) => [name, args[name]]))
    return startJob(ctx, { base, args }, 'analysis', { event_type: type, event_id: args.id, limit: Number(args.limit), filters: Object.keys(filters).length ? filters : undefined, ...analysisOptions(args) })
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
  'jobs/list': (ctx, { base, args }): Api.JobList => ({
    jobs: listJobs(ctx.db, { username: args.username, status: args.status?.split(','), kind: args.kind, before: args.before ? Number(args.before) : undefined, limit: Number(args.limit) }).map((j) => presentJob(base, j))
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
