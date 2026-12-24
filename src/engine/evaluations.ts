/**
 * Every evaluation known for a position: Lichess's, then ours. These are engine results as they
 * came, with no judgement added. Scores and lines are from the side to move's view.
 */
import { Chess } from 'chess.js'
import { prepared, type Db } from '../db.ts'
import { lookupEval, lookupEvalByKey, type LichessEval } from '../lichess/evals.ts'
import { fenKey as keyOf, positionKey, terminalState } from './replay.ts'
import type { SearchResult } from './uci.ts'

/** Nodes per search. A node budget gives the same answer however busy the computer is. */
export const NODES = 50_000
/** Moves ranked per search. */
export const MULTIPV = 2
/** Moves ranked when a position's top moves are asked for, unless another number is. */
export const TOP_MOVES = 3

export interface Line {
  cp: number | null
  mate: number | null
  /** Stockfish's win, draw and loss estimate, per 1000. */
  wdl?: [number, number, number] | null
  /** Our own searches only: a line can come from a shallower depth than the search. */
  depth?: number
  pv: string[]
}

export interface Evaluation {
  source: 'lichess' | 'stockfish'
  engine: string
  depth: number
  nodes: number
  lines: Line[]
}

/**
 * Lichess's evaluations of a position. Its deepest search often ranked only one move. Then the
 * deepest search that ranked two, if there is one, is returned as well. Two searches are never mixed.
 */
export function lichessEvaluations(lichess: Db | null, fenKey: string): Evaluation[] {
  return fromLichess(lichess && lookupEval(lichess, fenKey))
}

function fromLichess(e: LichessEval | null): Evaluation[] {
  if (!e) return []
  const make = (depth: number, knodes: number, lines: Line[]): Evaluation =>
    ({ source: 'lichess', engine: 'Stockfish, run by Lichess users', depth, nodes: knodes * 1000, lines })
  const deepest = make(e.depth, e.knodes, [{ ...e.score, pv: e.pv }])
  if (!e.two) return [deepest]
  const { best, second } = e.two
  const secondLine = { cp: second.cp, mate: second.mate, pv: [second.uci] }
  if (e.two.depth === e.depth && e.two.knodes === e.knodes && best.uci === e.pv[0]) {
    deepest.lines.push(secondLine)
    return [deepest]
  }
  return [deepest, make(e.two.depth, e.two.knodes, [{ cp: best.cp, mate: best.mate, pv: [best.uci] }, secondLine])]
}

const ours = (r: Record<string, unknown>): Evaluation =>
  ({ source: 'stockfish', engine: String(r.engine), depth: Number(r.depth), nodes: Number(r.nodes), lines: JSON.parse(String(r.lines_json)) })

/** Our search at the usual node budget. */
export function stockfishEvaluation(db: Db, fenKey: string): Evaluation | null {
  const r = prepared(db, 'SELECT engine, nodes, depth, lines_json FROM evals WHERE fen_key = ?').get(fenKey)
  return r ? ours(r) : null
}

/** Every search of ours, deepest first. */
export function stockfishEvaluations(db: Db, fenKey: string): Evaluation[] {
  const deep = prepared(db, 'SELECT engine, nodes, depth, lines_json FROM deep_evals WHERE fen_key = ? ORDER BY nodes DESC').all(fenKey).map(ours)
  const usual = stockfishEvaluation(db, fenKey)
  return usual ? [...deep, usual] : deep
}

/** Whose evaluations to use. */
export type EvaluationSource = 'any' | Evaluation['source']

/** Preferred first: Lichess's searches are usually far deeper than ours, and our deeper ones come before the usual one. */
export function evaluationsOf(db: Db, lichess: Db | null, fenKey: string, source: EvaluationSource = 'any'): Evaluation[] {
  if (source === 'lichess') return lichessEvaluations(lichess, fenKey)
  if (source === 'stockfish') return stockfishEvaluations(db, fenKey)
  return [...lichessEvaluations(lichess, fenKey), ...stockfishEvaluations(db, fenKey)]
}

/** The same, for a position known by its key, as games keep it. */
export function evaluationsByKey(db: Db, lichess: Db | null, key: bigint): Evaluation[] {
  const read = (table: string) => prepared(db, `SELECT engine, nodes, depth, lines_json FROM ${table} WHERE key = ? ORDER BY nodes DESC`).all(key).map(ours)
  return [...fromLichess(lichess && lookupEvalByKey(lichess, key)), ...read('deep_evals'), ...read('evals')]
}

/**
 * Enough is known when one search ranked two moves, or ours has run (a forced move has only one line).
 * With `nodes`, only searches of at least that many nodes count.
 */
export const isCovered = (evaluations: Evaluation[], nodes = 0) =>
  evaluations.some((e) => e.nodes >= nodes && (e.source === 'stockfish' || e.lines.length >= 2))

export function storeEvaluation(db: Db, fenKey: string, engine: string, result: SearchResult, nodes = NODES): void {
  if (!result.lines.length) throw new Error(`Engine returned no lines for ${fenKey}`)
  const lines: Line[] = result.lines.map((l) => ({ cp: l.cp, mate: l.mate, wdl: l.wdl, depth: l.depth, pv: l.pv.slice(0, 12) }))
  if (nodes === NODES) {
    prepared(db, 'INSERT OR REPLACE INTO evals (fen_key, engine, nodes, depth, lines_json, created_at, key) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(fenKey, engine, NODES, result.depth, JSON.stringify(lines), Date.now(), positionKey(fenKey))
  } else {
    prepared(db, 'INSERT OR REPLACE INTO deep_evals (fen_key, nodes, engine, depth, lines_json, created_at, key) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(fenKey, nodes, engine, result.depth, JSON.stringify(lines), Date.now(), positionKey(fenKey))
  }
}

/** The score of one move, for the side that played it. */
export interface MoveScore {
  cp?: number
  mate?: number
  wdl?: [number, number, number]
  /** The move ends the game: checkmate, stalemate or a draw by material. */
  terminal?: 'checkmate' | 'stalemate' | 'draw'
  /**
   * `ranked_line`: the position's preferred search ranked this move, so it is scored by the same
   * search as the best move. `next_position`: the preferred search of the position after it, turned round.
   */
  from: 'ranked_line' | 'next_position'
  /** Where it was ranked, 1 being the best. `ranked_line` only. */
  rank?: number
  source?: Evaluation['source']
  depth?: number
}

/**
 * Score a move from the position's own evaluations, else from the position it leads to. Null when
 * neither has been evaluated.
 */
export function moveScore(here: Evaluation[], uci: string, next: { terminal: MoveScore['terminal'] | null; evaluations: Evaluation[] }): MoveScore | null {
  const preferred = here[0]
  const rank = preferred?.lines.findIndex((l) => l.pv[0] === uci) ?? -1
  if (preferred && rank >= 0) {
    const l = preferred.lines[rank]
    return { cp: l.cp ?? undefined, mate: l.mate ?? undefined, wdl: l.wdl ?? undefined, from: 'ranked_line', rank: rank + 1, source: preferred.source, depth: l.depth ?? preferred.depth }
  }
  if (next.terminal) return { terminal: next.terminal, from: 'next_position' }
  const after = next.evaluations[0]
  if (!after) return null
  const l = after.lines[0]
  return {
    cp: l.cp === null || l.cp === undefined ? undefined : -l.cp,
    // A mate this move leads to is one move longer from here, as in topMoves.
    mate: l.mate === null || l.mate === undefined ? undefined : l.mate < 0 ? 1 - l.mate : -l.mate,
    wdl: l.wdl ? [l.wdl[2], l.wdl[1], l.wdl[0]] : undefined,
    from: 'next_position',
    source: after.source,
    depth: l.depth ?? after.depth
  }
}

/** One of a position's best moves, for the side to move. */
export interface TopMove { uci: string; san: string; cp: number | null; mate: number | null; depth: number }

/** Best first: mates, quickest first, then scores, then getting mated, latest first. */
const worth = (m: { cp: number | null; mate: number | null }) => (m.mate === null ? m.cp ?? 0 : m.mate > 0 ? 1e6 - m.mate : -1e6 - m.mate)

/** A move neither search ranked needs a Lichess evaluation this deep to be listed: shallower ones can flatter a poor move. */
const UNRANKED_DEPTH = 30

/**
 * The best few moves. Lichess's evaluations of the positions after each move, far deeper than our
 * search, rank every move that has a good one, but only if all the moves our search or Lichess ranked do:
 * otherwise every score is our search's, so that moves scored in two ways are never compared. Every
 * move, because a short search can miss a good one, and rescoring only its own picks would hide that.
 * With `only`, no other move is considered. Without `lichess`, every score is our search's.
 */
export function topMoves(lichess: Db | null, fen: string, search: SearchResult, count = TOP_MOVES, only?: string[]): { source: Evaluation['source']; moves: TopMove[] } {
  const sanOf = new Map(new Chess(fen).moves({ verbose: true }).filter((m) => !only || only.includes(m.lan)).map((m) => [m.lan, m]))
  const lines = search.lines.filter((l) => sanOf.has(l.pv[0]))
  const ranked = new Set([...lines.map((l) => l.pv[0]), ...lichessEvaluations(lichess, keyOf(fen)).flatMap((e) => e.lines.map((l) => l.pv[0]))].filter((uci) => sanOf.has(uci)))
  const deep: TopMove[] = []
  let missing = !lichess || ranked.size === 0
  // The ranked ones first, so they stay ahead of other moves with the same score.
  for (const uci of missing ? [] : new Set([...ranked, ...sanOf.keys()])) {
    const move = sanOf.get(uci)!
    const after = new Chess(move.after)
    const over = terminalState(after)
    const e = over ? null : lichess && lookupEval(lichess, keyOf(move.after))
    if (over) deep.push({ uci, san: move.san, cp: over === 'checkmate' ? null : 0, mate: over === 'checkmate' ? 1 : null, depth: 0 })
    else if (e && (ranked.has(uci) || e.depth >= UNRANKED_DEPTH)) {
      // Turned round to the side that moved. A mate it gives is one move longer from here.
      const { cp, mate } = e.score
      deep.push({ uci, san: move.san, cp: cp === null ? null : 0 - cp, mate: mate === null ? null : mate < 0 ? 1 - mate : -mate, depth: e.depth })
    } else if (ranked.has(uci)) {
      missing = true
      break
    }
  }
  const moves = !missing ? deep : lines.map((l) => ({ uci: l.pv[0], san: sanOf.get(l.pv[0])!.san, cp: l.cp, mate: l.mate, depth: l.depth }))
  return { source: !missing ? 'lichess' : 'stockfish', moves: moves.sort((a, b) => worth(b) - worth(a)).slice(0, count) }
}
