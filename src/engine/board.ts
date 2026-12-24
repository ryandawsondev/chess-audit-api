/**
 * A chess.js board that plays moves faster. chess.js's own `move` lists every legal move in SAN and
 * writes the position out twice for each move it plays. This uses the parts underneath, which are
 * private, so chess.js is pinned to one exact version; tests/board.test.ts checks that the answers are
 * the same. Text that isn't a move's exact SAN is left to chess.js, so it reads what chess.js reads.
 */
import { Chess } from 'chess.js'

/** A move as chess.js keeps it. Squares are 0x88: a8 = 0, h1 = 119. */
interface RawMove { from: number; to: number; piece: string; captured?: string; promotion?: string; flags: number }

interface Internals {
  _board: ({ type: string; color: 'w' | 'b' } | undefined)[]
  _turn: 'w' | 'b'
  _moves(options?: { legal?: boolean; piece?: string }): RawMove[]
  _makeMove(move: RawMove): void
  _undoMove(): RawMove | null
  _isKingAttacked(color: 'w' | 'b'): boolean
  _moveFromSan(san: string): RawMove | null
}

const square = (i: number) => String.fromCharCode(97 + (i & 15)) + String(8 - (i >> 4))
const index = (name: string) => (8 - Number(name[1])) * 16 + name.charCodeAt(0) - 97
const SAN = /^(?:([NBRQK])?[a-h]?[1-8]?x?([a-h][1-8])(?:=[NBRQ])?|O-O(?:-O)?)$/
/** Without the marks for check, mate and comment, as chess.js compares moves. */
const bare = (san: string) => san.replace(/=/, '').replace(/[+#]?[?!]*$/, '')
const castles = (m: RawMove) => m.piece === 'k' && Math.abs(m.to - m.from) === 2

export type Terminal = 'checkmate' | 'stalemate' | 'draw'
export interface PlayedMove { uci: string; san: string }

export class Board {
  readonly chess: Chess
  private readonly inner: Internals

  constructor(fen?: string) {
    this.chess = new Chess(fen)
    this.inner = this.chess as unknown as Internals
  }

  fen(): string {
    return this.chess.fen()
  }

  get sideToMove(): 'white' | 'black' {
    return this.inner._turn === 'w' ? 'white' : 'black'
  }

  /** How many legal moves there are. */
  legalMoves(): number {
    return this.inner._moves().length
  }

  /** How the game ends here by the rules, or null if it goes on. */
  terminal(legalMoves = this.legalMoves()): Terminal | null {
    if (legalMoves === 0) return this.chess.inCheck() ? 'checkmate' : 'stalemate'
    return this.chess.isInsufficientMaterial() ? 'draw' : null
  }

  /** Play a move given in SAN. Throws, leaving the board as it was, if it isn't legal. */
  play(san: string): PlayedMove {
    const text = san.replace(/[+#]?[?!]*$/, '')
    const read = SAN.exec(text)
    if (read) {
      const castling = read[2] === undefined
      const piece = castling ? 'k' : read[1]?.toLowerCase() ?? 'p'
      const candidates = castling
        ? this.inner._moves({ piece: 'k' }).filter((m) => castles(m) && (m.to > m.from) === (text === 'O-O'))
        : this.legal(piece, index(read[2]))
      for (const m of candidates) {
        const name = this.name(m, candidates)
        if (bare(name) === bare(text)) return this.make(m, name)
      }
    }
    const move = this.inner._moveFromSan(san)
    // chess.js also reads "--", a move that passes. No game has one.
    if (!move || (move.from === 0 && move.to === 0)) throw new Error(`Invalid move: ${san}`)
    return this.make(move, this.name(move, this.legal(move.piece, move.to)))
  }

  /** Play a move given in UCI. Throws, leaving the board as it was, if it isn't legal. */
  playUci(uci: string): PlayedMove {
    const from = index(uci.slice(0, 2))
    const to = index(uci.slice(2, 4))
    const piece = this.inner._board[from]?.type
    const same = piece ? this.legal(piece, to) : []
    const move = same.find((m) => m.from === from && (!m.promotion || m.promotion === uci[4]))
    if (!move) throw new Error(`Invalid move: ${uci}`)
    return this.make(move, this.name(move, same))
  }

  undo(): void {
    this.inner._undoMove()
  }

  /** The legal moves of one kind of piece to one square. */
  private legal(piece: string, to: number): RawMove[] {
    const us = this.inner._turn
    return this.inner._moves({ legal: false, piece }).filter((m) => {
      if (m.to !== to) return false
      this.inner._makeMove(m)
      const legal = !this.inner._isKingAttacked(us)
      this.inner._undoMove()
      return legal
    })
  }

  /** SAN without the mark for check or mate. `same` has every legal move of this kind of piece to the same square. */
  private name(m: RawMove, same: RawMove[]): string {
    if (castles(m)) return m.to > m.from ? 'O-O' : 'O-O-O'
    const to = square(m.to)
    const from = square(m.from)
    if (m.piece === 'p') return `${m.captured ? `${from[0]}x` : ''}${to}${m.promotion ? `=${m.promotion.toUpperCase()}` : ''}`
    const others = same.filter((o) => o.from !== m.from)
    const sameFile = others.some((o) => (o.from & 15) === (m.from & 15))
    const sameRank = others.some((o) => o.from >> 4 === m.from >> 4)
    const which = !others.length ? '' : sameFile && sameRank ? from : sameFile ? from[1] : from[0]
    return `${m.piece.toUpperCase()}${which}${m.captured ? 'x' : ''}${to}`
  }

  private make(m: RawMove, name: string): PlayedMove {
    this.inner._makeMove(m)
    const mark = !this.chess.inCheck() ? '' : this.inner._moves().length ? '+' : '#'
    return { uci: square(m.from) + square(m.to) + (m.promotion ?? ''), san: name + mark }
  }
}
