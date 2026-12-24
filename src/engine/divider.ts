/**
 * Game phases, the way Lichess divides a game (a port of scalachess `Divider.scala`,
 * MIT licence, copyright Thibault Duplessis and the lichess contributors).
 *
 * The middlegame starts at the first position where any of these holds:
 *   - 10 or fewer pieces left, counting both sides, kings and pawns excluded;
 *   - either side has fewer than 4 of its own men (pawns and king included) on its back rank;
 *   - "mixedness" passes 150: the armies have moved into each other (see `mixedness`).
 * The endgame starts at the first position with 6 or fewer pieces (same count), and is only
 * looked for once a middlegame start was found. A middlegame start that isn't strictly
 * before the endgame start is dropped, so the game goes straight from opening to endgame.
 *
 * Unlike a move-number cut-off, the opening ends when development is done or the armies
 * make contact; and an endgame is a count of pieces, not points (four minor pieces each is
 * still a middlegame, a queen and a rook each is an endgame).
 */
export type Phase = 'opening' | 'middlegame' | 'endgame'

/** The 64 squares of a FEN's board, a1 = 0 ... h8 = 63: 'w', 'b' or null, and the piece letter. */
interface Board {
  color: ('w' | 'b' | null)[]
  piece: (string | null)[]
}

function parseBoard(fen: string): Board {
  const color: Board['color'] = Array(64).fill(null)
  const piece: Board['piece'] = Array(64).fill(null)
  const ranks = fen.split(' ')[0].split('/')
  ranks.forEach((row, i) => {
    const rank = 7 - i
    let file = 0
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        file += Number(ch)
        continue
      }
      const sq = rank * 8 + file
      color[sq] = ch === ch.toUpperCase() ? 'w' : 'b'
      piece[sq] = ch.toLowerCase()
      file++
    }
  })
  return { color, piece }
}

/** Knights, bishops, rooks and queens of both sides. */
export function majorsAndMinors(b: Board): number {
  return b.piece.filter((p) => p !== null && p !== 'k' && p !== 'p').length
}

/** Fewer than 4 men (any kind) of a side on its own back rank: pieces have been developed. */
export function backrankSparse(b: Board): boolean {
  let white = 0
  let black = 0
  for (let file = 0; file < 8; file++) {
    if (b.color[file] === 'w') white++
    if (b.color[56 + file] === 'b') black++
  }
  return white < 4 || black < 4
}

/** Lichess's score for one 2x2 region, from the counts of white and black men in it. `y` is 1-7. */
function score(y: number, white: number, black: number): number {
  switch (white) {
    case 0:
      switch (black) {
        case 1: return 1 + y
        case 2: return y < 6 ? 2 + (6 - y) : 0
        case 3: return y < 7 ? 3 + (7 - y) : 0
        case 4: return y < 7 ? 3 + (7 - y) : 0
        default: return 0
      }
    case 1:
      switch (black) {
        case 0: return 1 + (8 - y)
        case 1: return 5 + Math.abs(4 - y)
        case 2: return 4 + (7 - y)
        case 3: return 5 + (7 - y)
        default: return 0
      }
    case 2:
      switch (black) {
        case 0: return y > 2 ? 2 + (y - 2) : 0
        case 1: return 4 + (y - 1)
        case 2: return 7
        default: return 0
      }
    case 3:
      switch (black) {
        case 0: return y > 1 ? 3 + (y - 1) : 0
        case 1: return 5 + (y - 1)
        default: return 0
      }
    case 4:
      return black === 0 && y > 1 ? 3 + (y - 1) : 0 // a group of 4 on the home row scores 0
    default:
      return 0
  }
}

/**
 * How far the two armies have moved into each other: the sum of `score` over the 49
 * overlapping 2x2 regions of the board (bottom-left corners a1..g7). White men far up the
 * board and black men far down it, and regions holding both colours, score most.
 */
export function mixedness(b: Board): number {
  let acc = 0
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      let white = 0
      let black = 0
      for (const sq of [y * 8 + x, y * 8 + x + 1, (y + 1) * 8 + x, (y + 1) * 8 + x + 1]) {
        if (b.color[sq] === 'w') white++
        else if (b.color[sq] === 'b') black++
      }
      acc += score(y + 1, white, black)
    }
  }
  return acc
}

export interface Division {
  /** Index of the first middlegame position, or null if the game never reached one (or went straight to an endgame). */
  middle: number | null
  /** Index of the first endgame position, or null. */
  end: number | null
}

/** Divide a game, given the FEN of every position in order (index = ply). */
export function divide(fens: string[]): Division {
  const mid = fens.findIndex((fen) => {
    const b = parseBoard(fen)
    return majorsAndMinors(b) <= 10 || backrankSparse(b) || mixedness(b) > 150
  })
  // No position before the middlegame has 6 pieces or fewer: it would have started the middlegame.
  const end = mid < 0 ? -1 : fens.findIndex((fen, i) => i >= mid && majorsAndMinors(parseBoard(fen)) <= 6)
  return {
    middle: mid >= 0 && (end < 0 || mid < end) ? mid : null,
    end: end >= 0 ? end : null
  }
}

/** Phase of the position at `ply`. */
export function phaseAt(ply: number, d: Division): Phase {
  if (d.end !== null && ply >= d.end) return 'endgame'
  if (d.middle !== null && ply >= d.middle) return 'middlegame'
  return 'opening'
}

export { parseBoard }
