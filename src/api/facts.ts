/** What can be worked out about one stored game: its phases, its Lichess opening, its moves, and the win chance at a ply. */
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import type { Db } from '../db.ts'
import { loadGame } from '../engine/analyse.ts'
import { divide, phaseAt, type Phase } from '../engine/divider.ts'
import { evaluationsOf, type Evaluation } from '../engine/evaluations.ts'
import { fenKey, STANDARD_START, terminalState, type ReplayedPosition } from '../engine/replay.ts'
import { winChance } from '../engine/winChance.ts'
import { importInfo } from '../lichess/db.ts'
import { bookLength, nameOpening, openingIndex, type NamedOpening, type OpeningRule } from '../lichess/openings.ts'
import { HttpError, opt, type AppContext, type Row } from './common.ts'

/** Where a game's phases start, worked out once and kept. */
export function phasesOf(db: Db, gameId: string): { middle: number | null; end: number | null } {
  const kept = db.prepare('SELECT middlegame, endgame FROM game_phases WHERE game_id = ?').get(gameId)
  if (kept) return { middle: kept.middlegame as number | null, end: kept.endgame as number | null }
  const d = divide(loadGame(db, gameId).positions.map((p) => p.fen))
  db.prepare('INSERT OR REPLACE INTO game_phases (game_id, middlegame, endgame) VALUES (?, ?, ?)').run(gameId, d.middle, d.end)
  return d
}

/** The keys of a game's positions, the start first. */
export function keysOf(db: Db, gameId: string): bigint[] {
  const read = db.prepare('SELECT key FROM game_positions WHERE game_id = ? ORDER BY ply')
  read.setReadBigInts(true)
  return read.all(gameId).map((r) => r.key as bigint)
}

/** The openings list, or null if it hasn't been imported. */
export const openingsOf = (ctx: AppContext) => (importInfo(ctx.lichess, 'openings') ? openingIndex(ctx.lichess!) : null)

export function needOpenings(ctx: AppContext) {
  const index = openingsOf(ctx)
  if (!index) throw new HttpError(503, 'The Lichess openings have not been imported. Run `npm run lichess -- openings` and restart.')
  return index
}

export function openingOf(ctx: AppContext, gameId: string, rule: OpeningRule): NamedOpening | null {
  const index = openingsOf(ctx)
  return index && nameOpening(index, keysOf(ctx.db, gameId), rule)
}

/** White's win chance in a position, by its preferred evaluation. Null if it has none. */
export function whiteWin(p: Pick<ReplayedPosition, 'terminal' | 'sideToMove'>, evaluations: Evaluation[]): number | null {
  const win = p.terminal ? (p.terminal === 'checkmate' ? 0 : 50) : evaluations[0] ? winChance(evaluations[0].lines[0]) : null
  return win === null ? null : p.sideToMove === 'white' ? win : Math.round((100 - win) * 100) / 100
}

type Reached = Pick<ReplayedPosition, 'fenKey' | 'terminal' | 'sideToMove'>
/** Positions already replayed to, since a finished game's moves don't change. */
const reached = new WeakMap<Db, Map<string, Reached | null>>()
const MAX_KEPT = 50_000

/** The position of a game after `ply` half-moves. Null if the game was shorter. */
function positionAt(db: Db, gameId: string, ply: number): Reached | null {
  if (!reached.has(db)) reached.set(db, new Map())
  const kept = reached.get(db)!
  const game = db.prepare('SELECT initial_fen, ply_count FROM games WHERE id = ?').get(gameId)
  // With the game's length, so a game whose moves changed is worked out again.
  const name = `${ply} ${game?.ply_count} ${gameId}`
  const known = kept.get(name)
  if (known !== undefined) return known
  const initial = (game?.initial_fen ?? null) as string | null
  const sans = db.prepare('SELECT san FROM moves WHERE game_id = ? AND ply <= ? ORDER BY ply').all(gameId, ply).map((r) => String(r.san))
  const chess = new Chess(initial ?? STANDARD_START)
  let found: Reached | null = null
  if (sans.length === ply) {
    try {
      for (const san of sans) chess.move(san)
      found = { fenKey: fenKey(chess.fen()), terminal: terminalState(chess), sideToMove: chess.turn() === 'w' ? 'white' : 'black' }
    } catch { /* a move that can't be read: no position */ }
  }
  if (kept.size >= MAX_KEPT) kept.clear()
  kept.set(name, found)
  return found
}

/** A player's win chance after `ply` half-moves of a game, if that position has been evaluated. */
export function winChanceAt(ctx: AppContext, gameId: string, ply: number, colour: Api.Colour): number | null {
  const p = positionAt(ctx.db, gameId, ply)
  const white = p && whiteWin(p, p.terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, p.fenKey))
  return white === null ? null : colour === 'white' ? white : 100 - white
}

/** Averages win chances at a ply over groups of games. */
export class WinChances {
  private sum = 0
  private games = 0
  add(win: number | null) {
    if (win === null) return
    this.sum += win
    this.games++
  }
  present(): Api.EvaluatedAt {
    return { evaluated: this.games, mean_win_chance: this.games ? Math.round((this.sum / this.games) * 100) / 100 : undefined }
  }
}

/** Reads `from_ply` and `to_ply`: positions, by half-moves played, both ends included. */
export function plyRange(args: Record<string, string>): { from: number; to: number } {
  const from = Number(args.from_ply ?? 0)
  const to = args.to_ply === undefined ? Infinity : Number(args.to_ply)
  if (from > to) throw new HttpError(400, '"from_ply" is after "to_ply".')
  return { from, to }
}

/**
 * Which moves to count, from the options every endpoint about moves shares. Give it a game, and it
 * says whether a move counts: `ply` is that of the position it was played from, `left` the seconds
 * the mover had. Bad options throw here, before any game is read.
 */
export function moveFilter(ctx: AppContext, args: Record<string, string>) {
  const range = plyRange(args)
  const phases = args.phases ? new Set(args.phases.split(',')) : null
  const openings = args.skip_book === 'true' ? needOpenings(ctx) : null
  const [min, max] = [Number(args.min_clock ?? 0), args.max_clock === undefined ? Infinity : Number(args.max_clock)]
  const byClock = args.min_clock !== undefined || args.max_clock !== undefined
  return {
    range, byClock,
    game(id: string, rules: unknown) {
      const standard = rules === 'chess' // variants have no phases and no book
      const book = openings && standard ? bookLength(openings, keysOf(ctx.db, id)) : 0
      let division: ReturnType<typeof phasesOf> | null = null
      const phase = (ply: number): Phase | null => (standard ? phaseAt(ply, (division ??= phasesOf(ctx.db, id))) : null)
      const counts = (ply: number, left?: number): boolean =>
        ply >= range.from && ply <= range.to && ply >= book && (!byClock || (left !== undefined && left >= min && left < max)) &&
        (!phases || phases.has(phase(ply) ?? ''))
      return { phase, counts }
    }
  }
}

/** A game's moves after `from` half-moves and up to `to`, each with the position after it if `fens` is set. */
export function movesOf(ctx: AppContext, g: Row, { from, to }: { from: number; to: number }, fens: boolean): Api.GameMove[] {
  const rows = ctx.db.prepare('SELECT ply, color, san, clock_ms, spent_ms FROM moves WHERE game_id = ? AND ply <= ? ORDER BY ply').all(String(g.id), Math.min(to, 1e6))
  // Variants have rules of their own, so their positions can't be worked out here.
  const chess = fens && g.rules === 'chess' ? new Chess(g.initial_fen === null ? STANDARD_START : String(g.initial_fen)) : null
  let readable = chess !== null
  return rows.map((m): Api.GameMove => {
    if (readable) try { chess!.move(String(m.san)) } catch { readable = false }
    return {
      ply: Number(m.ply), colour: m.color as Api.Colour, san: String(m.san), clock_ms: opt<number>(m.clock_ms), spent_ms: opt<number>(m.spent_ms),
      fen: readable ? chess!.fen() : undefined
    }
  }).slice(from)
}

/** What `include` adds to a game in a list, or to a single game. */
export function extras(ctx: AppContext, g: Row, args: Record<string, string>): Partial<Api.GameSummary> {
  const wanted = new Set((args.include ?? '').split(','))
  const standard = g.rules === 'chess'
  const id = String(g.id)
  const out: Partial<Api.GameSummary> = {}
  if (wanted.has('lichess_opening') && standard) out.lichess_opening = openingOf(ctx, id, args.opening_rule as OpeningRule) ?? undefined
  if (wanted.has('phases') && standard) {
    const { middle, end } = phasesOf(ctx.db, id)
    out.phases = { middlegame: opt(middle), endgame: opt(end) }
  }
  if (wanted.has('moves') || wanted.has('fens')) out.moves = movesOf(ctx, g, plyRange(args), wanted.has('fens'))
  if (wanted.has('pgn')) out.pgn = String(g.pgn)
  return out
}
