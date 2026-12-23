/** Lookups and shapes several groups of endpoints share: players, games, positions and evaluations. */
import { Chess, validateFen } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { parseTimeControl } from '../chesscom/pgn.ts'
import type { Evaluation as StoredEvaluation, MoveScore } from '../engine/evaluations.ts'
import { fenKey, positionKey, STANDARD_START } from '../engine/replay.ts'
import { winChance } from '../engine/winChance.ts'
import { buildFilter, type GameFilter } from '../games/filter.ts'
import type { Site } from '../games/store.ts'
import type { Db } from '../db.ts'
import { importInfo, type LichessData } from '../lichess/db.ts'
import { HttpError, opt, seconds, type AppContext, type Row } from './common.ts'

export const SITE_NAME: Record<Site, string> = { chesscom: 'Chess.com', lichess: 'Lichess' }

export function playerRow(ctx: AppContext, site: Site, username: string): Row {
  const row = ctx.db.prepare('SELECT * FROM players WHERE site = ? AND username = ?').get(site, username)
  if (!row) throw new HttpError(404, `The ${SITE_NAME[site]} player "${username}" has not been downloaded. Send POST /player/${site}/${username}/sync first.`)
  return row
}

/** The Lichess database, once `data` has been imported into it. */
export function lichessData(ctx: AppContext, data: LichessData): Db {
  if (!ctx.lichess || !importInfo(ctx.lichess, data)) {
    throw new HttpError(503, `The Lichess ${data} have not been imported. Run \`npm run lichess -- ${data}\` and restart.`)
  }
  return ctx.lichess
}

/** Every word of a search is somewhere in the name. */
export const hasWords = (name: string, search = '') => search.toLowerCase().split(/\s+/).every((w) => name.toLowerCase().includes(w))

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
    end_time: Number(g.end_time),
    time_control: String(g.time_control),
    ...clockOf(String(g.time_control)),
    time_class: String(g.time_class),
    rules: String(g.rules),
    rated: g.rated === null ? undefined : g.rated === 1,
    opening: g.eco === null && g.opening_name === null ? undefined : { eco: opt(g.eco), name: opt(g.opening_name), url: opt(g.opening_url) },
    termination: opt(g.termination),
    initial_fen: g.initial_fen === STANDARD_START ? undefined : opt(g.initial_fen),
    tournament: opt(g.tournament),
    match: opt(g.match),
    plies: Number(g.ply_count),
    analysed: g.analysed_at !== null,
    analysed_at: seconds(g.analysed_at),
    updated_at: seconds(g.updated_at ?? g.analysed_at),
    reached_at_ply: opt(g.reached_ply)
  }
}

/** The time control, read: the starting time and increment. */
export function clockOf(timeControl: string): Pick<Api.GameSummary, 'clock'> {
  const tc = parseTimeControl(timeControl)
  return tc ? { clock: { initial: tc.baseSeconds, increment: tc.incrementSeconds } } : {}
}

/** The WHERE clause for a player's games, from the filters every endpoint about them shares. Checks that the player is there. */
export function gameFilter(ctx: AppContext, args: Record<string, string>): GameFilter & { position: bigint | null } {
  playerRow(ctx, args.site as Site, args.username)
  const position = args.fen ? positionKey(readPosition(args.fen).key) : null
  return { ...buildFilter(args, position), position }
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
