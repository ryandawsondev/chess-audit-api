/** Lookups and shapes several groups of endpoints share: players, games, positions and evaluations. */
import { Chess, validateFen } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { parseTimeControl } from '../chesscom/pgn.ts'
import type { Evaluation as StoredEvaluation, MoveScore } from '../engine/evaluations.ts'
import { fenKey, positionKey } from '../engine/replay.ts'
import { winChance } from '../engine/winChance.ts'
import type { Site } from '../games/store.ts'
import { HttpError, opt, seconds, type AppContext, type Row } from './common.ts'

export const SITE_NAME: Record<Site, string> = { chesscom: 'Chess.com', lichess: 'Lichess' }

export function playerRow(ctx: AppContext, site: Site, username: string): Row {
  const row = ctx.db.prepare('SELECT * FROM players WHERE site = ? AND username = ?').get(site, username)
  if (!row) throw new HttpError(404, `The ${SITE_NAME[site]} player "${username}" has not been downloaded. Send POST /player/${site}/${username}/sync first.`)
  return row
}

export function gameRow(ctx: AppContext, id: string): Row {
  const row = ctx.db.prepare('SELECT * FROM games WHERE id = ?').get(id)
  if (!row) throw new HttpError(404, `Game "${id}" is not stored.`)
  return row
}

export function gameSummary(base: string, g: Row): Api.GameSummary {
  const side = (c: Api.Colour): Api.GamePlayer => ({
    username: String(g[`${c}_username`]), rating: opt(g[`${c}_rating`]), result: String(g[`${c}_result`])
  })
  return {
    '@id': `${base}/game/${encodeURIComponent(String(g.id))}`,
    id: String(g.id),
    site: g.site as Site,
    url: String(g.url),
    white: side('white'),
    black: side('black'),
    accuracies: g.white_accuracy === null && g.black_accuracy === null ? undefined : { white: opt(g.white_accuracy), black: opt(g.black_accuracy) },
    start_time: opt(g.start_time),
    end_time: Number(g.end_time),
    time_control: String(g.time_control),
    ...clockOf(String(g.time_control)),
    time_class: String(g.time_class),
    rules: String(g.rules),
    rated: g.rated === null ? undefined : g.rated === 1,
    opening: g.eco === null && g.opening_name === null ? undefined : { eco: opt(g.eco), name: opt(g.opening_name), url: opt(g.opening_url) },
    termination: opt(g.termination),
    plies: Number(g.ply_count),
    analysed: g.analysed_at !== null,
    analysed_at: seconds(g.analysed_at),
    updated_at: seconds(g.updated_at ?? g.analysed_at),
    reached_at_ply: opt(g.reached_ply)
  }
}

/** The time control, read: a live game's starting time and increment, or a daily game's time a move. */
export function clockOf(timeControl: string): Pick<Api.GameSummary, 'clock' | 'seconds_per_move'> {
  const tc = parseTimeControl(timeControl)
  if (!tc) return {}
  return tc.daily ? { seconds_per_move: tc.baseSeconds } : { clock: { initial: tc.baseSeconds, increment: tc.incrementSeconds } }
}

export type SqlValue = string | number | bigint | null

/** The WHERE clause for a player's games, from the filters shared by the list, the export and the moves. */
export function gameFilter(ctx: AppContext, args: Record<string, string>): { where: string; params: Record<string, SqlValue>; position: bigint | null } {
  playerRow(ctx, args.site as Site, args.username)
  const where = ['pg.site = $site', 'pg.username = $username']
  const params: Record<string, SqlValue> = { site: args.site, username: args.username }
  if (args.time_class) { where.push('pg.time_class = $time_class'); params.time_class = args.time_class }
  if (args.time_control) {
    // Lichess writes 180+0 where Chess.com writes 180.
    const tc = args.time_control.replace(/\+0$/, '')
    where.push('g.time_control IN ($tc, $tc_zero)')
    Object.assign(params, { tc, tc_zero: tc.includes('/') ? tc : `${tc}+0` })
  }
  if (args.rated) { where.push('g.rated = $rated'); params.rated = Number(args.rated === 'true') }
  if (args.analysed) where.push(args.analysed === 'true' ? 'g.analysed_at IS NOT NULL' : 'g.analysed_at IS NULL')
  if (args.from) { where.push('pg.end_time >= $from'); params.from = Number(args.from) }
  if (args.to) { where.push('pg.end_time < $to'); params.to = Number(args.to) }
  if (args.analysed_after) { where.push('g.analysed_at >= $analysed_after'); params.analysed_after = Number(args.analysed_after) * 1000 }
  if (args.updated_after) { where.push('COALESCE(g.updated_at, g.analysed_at, 0) >= $updated_after'); params.updated_after = Number(args.updated_after) * 1000 }
  let position: bigint | null = null
  if (args.fen) {
    position = positionKey(readPosition(args.fen).key)
    where.push('EXISTS (SELECT 1 FROM game_positions gp WHERE gp.game_id = pg.game_id AND gp.key = $position)')
    params.position = position
  }
  return { where: where.join(' AND '), params, position }
}

/** A legal position from the `fen` parameter, with the move counters filled in. */
export function readPosition(text: string, name = 'fen'): { fen: string; key: string; chess: Chess } {
  const parts = text.trim().split(/\s+/)
  const fen = [...parts, ...['0', '1'].slice(parts.length - 4)].join(' ')
  const check = parts.length < 4 ? { ok: false, error: 'it needs at least four parts' } : validateFen(fen)
  if (!check.ok) throw new HttpError(400, `"${name}" is not valid: ${check.error}`)
  // Stockfish crashes on positions that can't happen, so turn them away here.
  const [board, side, , ...rest] = fen.split(' ')
  const tooMany = [/[A-Z]/g, /[a-z]/g].some((pieces) => (board.match(pieces) ?? []).length > 16)
  const other = new Chess(`${board} ${side === 'w' ? 'b' : 'w'} - - ${rest.slice(1).join(' ')}`, { skipValidation: true })
  if (tooMany || other.inCheck()) throw new HttpError(400, `"${name}" is not a possible position.`)
  const chess = new Chess(fen)
  // chess.js drops an en passant square no pawn can use, as it does in games, so keys match.
  return { fen: chess.fen(), key: fenKey(chess.fen()), chess }
}

export const side = (chess: Chess): Api.Colour => (chess.turn() === 'w' ? 'white' : 'black')

/** A line of UCI moves from `fen` in SAN, stopping before the first move that doesn't apply. */
export function sanLine(fen: string, pv: string[]): string[] {
  const san: string[] = []
  try {
    const chess = new Chess(fen)
    for (const uci of pv) san.push(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san)
  } catch { /* the rest of the line doesn't apply */ }
  return san
}

/** An evaluation of the position `fen`, with each line also in SAN, and with `win` its win chance. */
export const evaluation = (fen: string, win = false) => (e: StoredEvaluation): Api.Evaluation => ({
  ...e,
  lines: e.lines.map((l) => ({
    cp: opt(l.cp), mate: opt(l.mate), win_chance: win ? opt(winChance(l)) : undefined, wdl: opt(l.wdl), depth: l.depth, pv: l.pv, san: sanLine(fen, l.pv)
  }))
})

/** A move's score, with `win` its win chance: a move that mates is certain, one that draws an even half. */
export const scored = (s: MoveScore, win: boolean): Api.MoveScore => {
  if (!win) return s
  const chance = s.terminal ? (s.terminal === 'checkmate' ? 100 : 50) : winChance(s)
  return { ...s, win_chance: opt(chance) }
}
export const wantsWin = (args: Record<string, string>) => args.win_chance === 'true'

const VALUES: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 }

/** Each side's pawns, and its other pieces at the usual values (kings not counted). */
export function materialOf(fen: string): Api.Material {
  const material: Api.Material = { white: { pawns: 0, pieces: 0 }, black: { pawns: 0, pieces: 0 } }
  for (const ch of fen.split(' ')[0]) {
    const side = ch === ch.toUpperCase() ? material.white : material.black
    const piece = ch.toLowerCase()
    if (piece === 'p') side.pawns++
    else if (VALUES[piece]) side.pieces += VALUES[piece]
  }
  return material
}
