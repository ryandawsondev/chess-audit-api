/**
 * An index of the Lichess puzzles by the position the solver faces and by opening tag, kept in
 * this API's own database: the Lichess file is only read, and may belong to another project.
 *
 *   npm run lichess -- puzzle-index
 */
import { Chess } from 'chess.js'
import { transaction, type Db } from '../db.ts'
import { fenKey, positionKey } from '../engine/replay.ts'
import { importInfo } from './db.ts'

/** The position after one UCI move, as a fenKey, with chess.js's rule for the en passant square. */
export function keyAfterMove(fen: string, uci: string): string {
  const [placement, side, castlingField] = fen.split(' ')
  const board: string[] = []
  for (const ch of placement) {
    if (ch === '/') continue
    if (ch >= '1' && ch <= '8') for (let i = 0; i < Number(ch); i++) board.push('.')
    else board.push(ch)
  }
  const at = (sq: string) => (8 - Number(sq[1])) * 8 + (sq.charCodeAt(0) - 97)
  const from = at(uci.slice(0, 2))
  const to = at(uci.slice(2, 4))
  const piece = board[from]
  const kind = piece.toLowerCase()
  const white = piece === piece.toUpperCase()
  const fileFrom = from % 8
  const fileTo = to % 8

  // A double push that an enemy pawn could take en passant: whether it may depends on pins, so ask chess.js.
  if (kind === 'p' && Math.abs(to - from) === 16) {
    const enemy = white ? 'p' : 'P'
    if ((fileTo > 0 && board[to - 1] === enemy) || (fileTo < 7 && board[to + 1] === enemy)) {
      const chess = new Chess(fen)
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      return fenKey(chess.fen())
    }
  }

  if (kind === 'p' && fileFrom !== fileTo && board[to] === '.') board[to + (white ? 8 : -8)] = '.' // en passant
  if (kind === 'k' && Math.abs(fileTo - fileFrom) === 2) {
    const rank = from - fileFrom
    const [rookFrom, rookTo] = fileTo === 6 ? [rank + 7, rank + 5] : [rank, rank + 3]
    board[rookTo] = board[rookFrom]
    board[rookFrom] = '.'
  }
  board[to] = uci[4] ? (white ? uci[4].toUpperCase() : uci[4]) : piece
  board[from] = '.'

  let castling = castlingField === '-' ? '' : castlingField
  const drop = (rights: string) => { castling = [...castling].filter((c) => !rights.includes(c)).join('') }
  if (piece === 'K') drop('KQ')
  if (piece === 'k') drop('kq')
  for (const sq of [from, to]) {
    if (sq === 63) drop('K')
    if (sq === 56) drop('Q')
    if (sq === 7) drop('k')
    if (sq === 0) drop('q')
  }

  const rows: string[] = []
  for (let r = 0; r < 8; r++) {
    let row = ''
    let empty = 0
    for (const ch of board.slice(r * 8, r * 8 + 8)) {
      if (ch === '.') empty++
      else { row += (empty || '') + ch; empty = 0 }
    }
    rows.push(row + (empty || ''))
  }
  return `${rows.join('/')} ${side === 'w' ? 'b' : 'w'} ${castling || '-'} -`
}

export interface PuzzleIndexInfo {
  puzzles: number
  tags: string[]
  counts: number[]
  /** The puzzle import the index was built from. */
  source_imported_at: number
  built_at: number
}

export function puzzleIndexInfo(db: Db): PuzzleIndexInfo | null {
  const r = db.prepare("SELECT value FROM meta WHERE key = 'puzzle_index'").get()
  return r ? JSON.parse(String(r.value)) : null
}

/** Rebuild the index from the Lichess puzzles. Takes a few minutes for 6 million puzzles. */
export function buildPuzzleIndex(db: Db, lichess: Db, onProgress?: (done: number) => void): PuzzleIndexInfo {
  const imported = importInfo(lichess, 'puzzles')
  if (!imported) throw new Error('The Lichess puzzles have not been imported.')
  db.exec('DELETE FROM puzzle_positions; DELETE FROM puzzle_openings; DELETE FROM meta WHERE key = \'puzzle_index\';')
  const insPosition = db.prepare('INSERT OR IGNORE INTO puzzle_positions (key, puzzle_id) VALUES (?, ?)')
  const insOpening = db.prepare('INSERT OR IGNORE INTO puzzle_openings (tag, rating, puzzle_id) VALUES (?, ?, ?)')
  const tagIds = new Map<string, number>()
  const counts: number[] = []
  let done = 0
  let batch: { id: string; key: bigint; rating: number; tags: string[] }[] = []
  const flush = () => {
    transaction(db, () => {
      for (const p of batch) {
        insPosition.run(p.key, p.id)
        for (const tag of p.tags) {
          let id = tagIds.get(tag)
          if (id === undefined) {
            id = tagIds.size
            tagIds.set(tag, id)
            counts.push(0)
          }
          counts[id]++
          insOpening.run(id, p.rating, p.id)
        }
      }
    })
    done += batch.length
    batch = []
    onProgress?.(done)
  }
  for (const r of lichess.prepare('SELECT id, fen, moves, rating, opening_tags FROM puzzles').iterate()) {
    const first = String(r.moves).split(' ')[0]
    let key: string
    try {
      key = keyAfterMove(String(r.fen), first)
    } catch {
      continue
    }
    batch.push({ id: String(r.id), key: positionKey(key), rating: Number(r.rating), tags: r.opening_tags ? String(r.opening_tags).split(' ') : [] })
    if (batch.length >= 50_000) flush()
  }
  if (batch.length) flush()
  const info: PuzzleIndexInfo = { puzzles: done, tags: [...tagIds.keys()], counts, source_imported_at: Number(imported.importedAt), built_at: Date.now() }
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('puzzle_index', ?)").run(JSON.stringify(info))
  return info
}

/** "Sicilian_Defense_Najdorf_Variation" → "Sicilian Defense Najdorf Variation". */
export const openingTagName = (tag: string) => tag.replace(/_/g, ' ')
