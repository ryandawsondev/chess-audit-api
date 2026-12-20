import { createHash } from 'node:crypto'
import { Chess } from 'chess.js'

export const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** One position in a game: the board before move `ply + 1` (ply 0 = starting position). */
export interface ReplayedPosition {
  ply: number
  fen: string
  /** FEN without the move counters, so the same position in different games matches. */
  fenKey: string
  sideToMove: 'white' | 'black'
  /** The move played from here, or null for the final position. */
  moveUci: string | null
  moveSan: string | null
  /** Game over in this position by the rules (mate, stalemate, insufficient material...). */
  terminal: 'checkmate' | 'stalemate' | 'draw' | null
  /** Legal moves available. 1 means the move was forced. */
  legalMoves: number
}

export interface ReplayedGame {
  start: string
  positions: ReplayedPosition[]
}

export function fenKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

/** A position as a 64-bit number: the first 8 bytes of the SHA-1 of its fenKey. The Lichess evaluations use it too. */
export function positionKey(key: string): bigint {
  return createHash('sha1').update(key).digest().readBigInt64LE(0)
}

/**
 * Replay SAN moves from the start position. Stops at the first move chess.js rejects,
 * returning the positions so far (rare: corrupt or variant PGNs).
 */
export function replay(sans: string[], initialFen: string | null): ReplayedGame {
  const start = initialFen && initialFen !== STANDARD_START ? initialFen : STANDARD_START
  const chess = new Chess(start)
  const positions: ReplayedPosition[] = []

  for (let ply = 0; ; ply++) {
    // Describe the position before the move...
    const fen = chess.fen()
    // One move generation gives both the legal-move count and mate/stalemate.
    const legalMoves = chess.moves().length
    const terminal = terminalState(chess, legalMoves)
    const position: ReplayedPosition = {
      ply,
      fen,
      fenKey: fenKey(fen),
      sideToMove: chess.turn() === 'w' ? 'white' : 'black',
      moveUci: null,
      moveSan: null,
      terminal,
      legalMoves
    }
    positions.push(position)

    // ...then play it (once: chess.js moves are the expensive part).
    const san = ply < sans.length ? sans[ply] : null
    if (!san || terminal) break
    try {
      const move = chess.move(san)
      position.moveUci = move.lan
      position.moveSan = move.san
    } catch {
      break
    }
  }
  return { start, positions }
}

/** How the game ends in this position by the rules, or null if it goes on. */
export function terminalState(chess: Chess, legalMoves = chess.moves().length): ReplayedPosition['terminal'] {
  if (legalMoves === 0) return chess.inCheck() ? 'checkmate' : 'stalemate'
  return chess.isInsufficientMaterial() ? 'draw' : null
}
