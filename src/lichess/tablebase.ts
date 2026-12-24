/**
 * Exact endgame results from the Lichess tablebase (https://tablebase.lichess.org), for positions
 * with 7 or fewer pieces, kings included. Each result is asked for once and kept for good.
 */
import { prepared, type Db } from '../db.ts'
import { lichessGetJson, type LichessGetOptions } from './http.ts'

export const TABLEBASE_MAX_PIECES = 7
const ENDPOINT = 'https://tablebase.lichess.org/standard'

export type TbResult = 'win' | 'draw' | 'loss'

/** Cache key: the FEN without its full-move number (the half-move clock matters for the 50-move rule). */
export function tablebaseKey(fen: string): string {
  return fen.split(' ').slice(0, 5).join(' ')
}

/** The tablebase covers it: 7 or fewer pieces and no castling rights. */
export function inTablebase(fen: string): boolean {
  const [board, , castling] = fen.split(' ')
  return castling === '-' && board.replace(/[^a-zA-Z]/g, '').length <= TABLEBASE_MAX_PIECES
}

/**
 * The exact result for the side the category is from. Cursed wins and blessed losses are draws
 * under the 50-move rule; "maybe" and "unknown" answers give no verdict.
 */
export function resultOf(category: string | null | undefined): TbResult | null {
  switch (category) {
    case 'win':
    case 'syzygy-win':
      return 'win'
    case 'loss':
    case 'syzygy-loss':
      return 'loss'
    case 'draw':
    case 'cursed-win':
    case 'blessed-loss':
      return 'draw'
    default:
      return null
  }
}

export interface TablebaseMove { uci: string; san: string; category: string }

export interface TablebaseEntry {
  category: string
  dtz: number | null
  dtm: number | null
  /** Each legal move, with its category from the opponent's view after it. */
  moves: TablebaseMove[]
}

export function readTablebase(db: Db, fen: string): TablebaseEntry | null {
  const r = prepared(db, 'SELECT category, dtz, dtm, moves_json FROM tablebase WHERE fen = ?').get(tablebaseKey(fen))
  if (!r) return null
  return { category: String(r.category), dtz: r.dtz as number | null, dtm: r.dtm as number | null, moves: JSON.parse(String(r.moves_json)) }
}

/** The stored answer, else Lichess's, which is then stored. */
export async function fetchTablebase(db: Db, fen: string, options: LichessGetOptions = {}): Promise<TablebaseEntry> {
  const stored = readTablebase(db, fen)
  if (stored && resultOf(stored.category)) return stored
  const reply = await lichessGetJson<TablebaseEntry>(db, `${ENDPOINT}?fen=${encodeURIComponent(fen)}`, options)
  const entry: TablebaseEntry = {
    category: reply.category,
    dtz: reply.dtz ?? null,
    dtm: reply.dtm ?? null,
    moves: reply.moves.map((m) => ({ uci: m.uci, san: m.san, category: m.category }))
  }
  // "unknown" and "maybe" answers can get better, so only a result is kept.
  if (resultOf(entry.category)) db.prepare('INSERT OR REPLACE INTO tablebase (fen, category, dtz, dtm, moves_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(tablebaseKey(fen), entry.category, entry.dtz, entry.dtm, JSON.stringify(entry.moves), Date.now())
  return entry
}
