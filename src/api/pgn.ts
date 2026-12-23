/** A game's PGN with or without its clock times, and with scores written in. */
import { parsePgn } from '../chesscom/pgn.ts'
import { loadGame } from '../engine/analyse.ts'
import { evaluationsOf, type EvaluationSource } from '../engine/evaluations.ts'
import { HttpError, type AppContext, type Row } from './common.ts'

const HEADERS = /^\[\w+\s+"(?:[^"\\]|\\.)*"\]\s*$/gm

/** 2570000 ms as 0:42:50, with tenths if there are any. */
function clockText(ms: number): string {
  const tenths = Math.round(ms / 100)
  const s = Math.floor(tenths / 10)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${tenths % 10 ? `.${tenths % 10}` : ''}`
}

/**
 * As the site gave it, unless something is to be added or left out. Then the moves are written again,
 * with comments in the form Lichess uses: `[%eval 0.25]` in pawns or `[%eval #3]` for a mate, from White's view.
 */
export function annotatedPgn(ctx: AppContext, g: Row, options: { clocks: boolean; evals: boolean; source: EvaluationSource }): string {
  const pgn = String(g.pgn)
  if (options.clocks && !options.evals) return pgn
  if (options.evals && g.rules !== 'chess') throw new HttpError(409, 'Only standard chess games have scores.')
  const id = String(g.id)
  const positions = options.evals ? loadGame(ctx.db, id).positions : []
  const scoreAfter = (ply: number): string | null => {
    const p = positions[ply]
    const line = p && !p.terminal ? evaluationsOf(ctx.db, ctx.lichess, p.fenKey, options.source)[0]?.lines[0] : undefined
    if (!line) return null
    const sign = p.sideToMove === 'white' ? 1 : -1
    if (line.mate !== null && line.mate !== undefined) return `[%eval #${line.mate * sign}]`
    return line.cp === null || line.cp === undefined ? null : `[%eval ${((line.cp * sign) / 100 + 0).toFixed(2)}]`
  }
  const headers = pgn.match(HEADERS)?.map((h) => h.trim()) ?? []
  const [, turn, , , , fullMove] = String(g.initial_fen ?? '').split(' ')
  const offset = turn === 'b' ? 1 : 0
  const first = Number(fullMove) || 1
  const moves = ctx.db.prepare('SELECT ply, san, clock_ms FROM moves WHERE game_id = ? ORDER BY ply').all(id)
  let commented = true // so that a game starting with Black's move gets its number
  const text = moves.map((m) => {
    const half = Number(m.ply) - 1 + offset
    const number = `${first + Math.floor(half / 2)}.`
    const label = half % 2 === 0 ? `${number} ` : commented ? `${number}.. ` : ''
    const notes = [scoreAfter(Number(m.ply)), options.clocks && m.clock_ms !== null ? `[%clk ${clockText(Number(m.clock_ms))}]` : null].filter((n) => n !== null)
    commented = notes.length > 0
    return `${label}${m.san}${commented ? ` { ${notes.join(' ')} }` : ''}`
  })
  const result = parsePgn(pgn).headers.Result ?? /(1-0|0-1|1\/2-1\/2|\*)\s*$/.exec(pgn)?.[1] ?? '*'
  return `${headers.length ? `${headers.join('\n')}\n\n` : ''}${[...text, result].join(' ')}\n`
}
