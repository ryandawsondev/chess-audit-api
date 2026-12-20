/**
 * Parsing for Chess.com PGNs: headers, moves and the per-move clock comments
 * (`{[%clk 0:02:58.7]}`) that Chess.com includes in live games.
 */

export interface ParsedMove {
  /** 1-based half-move number. */
  ply: number
  color: 'white' | 'black'
  san: string
  /** Clock remaining after the move, in ms. Null when the PGN has no clocks. */
  clockMs: number | null
}

export interface ParsedPgn {
  headers: Record<string, string>
  moves: ParsedMove[]
}

const HEADER_RE = /^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm
const CLOCK_RE = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/

export function parsePgn(pgn: string): ParsedPgn {
  const headers: Record<string, string> = {}
  for (const match of pgn.matchAll(HEADER_RE)) headers[match[1]] = match[2].replace(/\\"/g, '"')

  // Movetext is everything after the last header line.
  const movetext = pgn.replace(HEADER_RE, '').trim()
  const moves: ParsedMove[] = []

  // Tokens: comments, move numbers, results, NAGs, variations, SAN moves.
  const TOKEN_RE = /\{([^}]*)\}|(\d+)\.(?:\.\.)?|(1-0|0-1|1\/2-1\/2|\*)|\$\d+|[()]|([^\s{}()]+)/g
  let depth = 0
  for (const token of movetext.matchAll(TOKEN_RE)) {
    const [whole, comment, , , san] = token
    if (whole === '(') { depth++; continue }
    if (whole === ')') { depth--; continue }
    if (depth > 0) continue
    if (comment !== undefined) {
      const last = moves[moves.length - 1]
      const clock = CLOCK_RE.exec(comment)
      if (last && clock) {
        last.clockMs = Math.round((Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000)
      }
      continue
    }
    if (san) {
      const ply = moves.length + 1
      moves.push({ ply, color: ply % 2 === 1 ? 'white' : 'black', san: san.replace(/[!?]+$/, ''), clockMs: null })
    }
  }

  // A game from a custom position can start with black to move.
  if (headers.SetUp === '1' && headers.FEN?.split(' ')[1] === 'b') {
    for (const move of moves) move.color = move.ply % 2 === 1 ? 'black' : 'white'
  }

  return { headers, moves }
}

export interface TimeControl {
  /** Base time in seconds (live games), or seconds per move (daily). */
  baseSeconds: number
  incrementSeconds: number
  daily: boolean
}

/** "180", "180+2", or daily "1/259200". */
export function parseTimeControl(tc: string): TimeControl | null {
  const daily = /^1\/(\d+)$/.exec(tc)
  if (daily) return { baseSeconds: Number(daily[1]), incrementSeconds: 0, daily: true }
  const live = /^(\d+)(?:\+(\d+))?$/.exec(tc)
  if (live) return { baseSeconds: Number(live[1]), incrementSeconds: Number(live[2] ?? 0), daily: false }
  return null
}

/**
 * Time spent on each move, from consecutive clock readings of the same side.
 * spent = previous clock - this clock + increment.
 */
export function timeSpent(moves: ParsedMove[], tc: TimeControl | null): (number | null)[] {
  if (!tc || tc.daily) return moves.map(() => null)
  const last: Record<'white' | 'black', number> = {
    white: tc.baseSeconds * 1000,
    black: tc.baseSeconds * 1000
  }
  return moves.map((move) => {
    if (move.clockMs === null) return null
    const spent = last[move.color] - move.clockMs + tc.incrementSeconds * 1000
    last[move.color] = move.clockMs
    return Math.max(0, spent)
  })
}
