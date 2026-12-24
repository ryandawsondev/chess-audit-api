/**
 * Named opening lines from lichess-org/chess-openings (CC0), and book moves.
 *
 * A move is a book move when the position it reaches lies on a named line: at the end of one or
 * anywhere along the way, reached by any move order (transpositions count). Book ends at the first
 * move that isn't book, even if the game later returns to a book position. How often a move is
 * played never makes it book.
 */
import { Chess } from 'chess.js'
import { transaction, type Db } from '../db.ts'
import { fenKey, positionKey, STANDARD_START } from '../engine/replay.ts'
import { lichessUserAgent } from './http.ts'

/** Pinned so an import is reproducible; bump to take newer names. */
export const OPENINGS_COMMIT = '48a8c0e733facfdc9a3723fe882e51ec28014074'
export const OPENINGS_FILES = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv']

export interface OpeningLine {
  eco: string
  name: string
  pgn: string
  uci: string[]
  /** fen_key after each move of the line, in order. */
  positions: string[]
}

/** Parse one TSV file (header `eco name pgn`). Lines whose moves don't replay are reported, not imported. */
export function parseOpeningsTsv(text: string): { lines: OpeningLine[]; errors: string[] } {
  const lines: OpeningLine[] = []
  const errors: string[] = []
  const rows = text.split(/\r?\n/).filter((r) => r.trim() !== '')
  const header = rows.shift()?.split('\t') ?? []
  const col = (name: string) => header.indexOf(name)
  const [ecoAt, nameAt, pgnAt] = [col('eco'), col('name'), col('pgn')]
  if (ecoAt < 0 || nameAt < 0 || pgnAt < 0) throw new Error(`Unexpected openings header: ${header.join(', ')}`)
  for (const row of rows) {
    const cells = row.split('\t')
    const [eco, name, pgn] = [cells[ecoAt], cells[nameAt], cells[pgnAt]]
    const chess = new Chess()
    const uci: string[] = []
    const positions: string[] = []
    try {
      for (const token of pgn.split(/\s+/)) {
        if (token === '' || /^\d+\.+$/.test(token)) continue
        const m = chess.move(token.replace(/^\d+\.+/, ''))
        uci.push(m.from + m.to + (m.promotion ?? ''))
        positions.push(fenKey(chess.fen()))
      }
    } catch (error) {
      errors.push(`${eco} ${name}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (positions.length) lines.push({ eco, name, pgn, uci, positions })
  }
  return { lines, errors }
}

/** Replace the stored openings with these lines. */
export function storeOpenings(db: Db, lines: OpeningLine[], source: string): { lines: number; positions: number } {
  const positions = new Map<string, { eco: string | null; name: string | null; ply: number; namedPly: number }>()
  for (const line of lines) {
    line.positions.forEach((key, i) => {
      const ply = i + 1
      const end = i === line.positions.length - 1
      const p = positions.get(key) ?? { eco: null, name: null, ply, namedPly: Infinity }
      p.ply = Math.min(p.ply, ply)
      // A position can end several lines (transpositions): keep the name of the shortest one.
      if (end && ply < p.namedPly) Object.assign(p, { eco: line.eco, name: line.name, namedPly: ply })
      positions.set(key, p)
    })
  }
  transaction(db, () => {
    db.exec('DELETE FROM opening_lines; DELETE FROM opening_positions;')
    const insLine = db.prepare('INSERT OR IGNORE INTO opening_lines (eco, name, pgn, uci, fen_key) VALUES (?, ?, ?, ?, ?)')
    for (const l of lines) insLine.run(l.eco, l.name, l.pgn, l.uci.join(' '), l.positions[l.positions.length - 1])
    const insPos = db.prepare('INSERT INTO opening_positions (fen_key, eco, name, ply) VALUES (?, ?, ?, ?)')
    for (const [key, p] of positions) insPos.run(key, p.eco, p.name, p.ply)
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('openings', ?)").run(
      JSON.stringify({ source, lines: lines.length, positions: positions.size, importedAt: Date.now() })
    )
  })
  return { lines: lines.length, positions: positions.size }
}

/** Download the pinned chess-openings files and store them. */
export async function importOpenings(db: Db, commit = OPENINGS_COMMIT): Promise<{ lines: number; positions: number; errors: string[] }> {
  const all: OpeningLine[] = []
  const errors: string[] = []
  for (const file of OPENINGS_FILES) {
    const url = `https://raw.githubusercontent.com/lichess-org/chess-openings/${commit}/${file}`
    const res = await fetch(url, { headers: { 'User-Agent': lichessUserAgent() } })
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
    const parsed = parseOpeningsTsv(await res.text())
    all.push(...parsed.lines)
    errors.push(...parsed.errors)
  }
  return { ...storeOpenings(db, all, `lichess-org/chess-openings@${commit}`), errors }
}

/** True once openings have been imported, so callers can tell "no book moves" from "no data". */
export function hasOpenings(db: Db): boolean {
  return db.prepare('SELECT 1 FROM opening_positions LIMIT 1').get() !== undefined
}

/** How a game's opening is named: by the last named position before it left the list, or the last it reached at all. */
export type OpeningRule = 'book' | 'last'

export interface NamedOpening { eco: string; name: string; ply: number }

export interface OpeningIndex {
  /** Every position on a named line, by positionKey, with its name if a line ends there. */
  positions: Map<bigint, { eco: string; name: string } | null>
  /** The position each opening is known by: where its shortest line ends. */
  usual: Map<string, string>
  /** Half-moves in the longest line. */
  longest: number
}

const indexes = new WeakMap<Db, OpeningIndex>()

/** The openings list in memory, read once: naming a game looks up dozens of positions. */
export function openingIndex(db: Db): OpeningIndex {
  const kept = indexes.get(db)
  if (kept) return kept
  const index: OpeningIndex = { positions: new Map(), usual: new Map(), longest: 0 }
  const rows = db.prepare('SELECT fen_key, eco, name, ply FROM opening_positions ORDER BY ply, eco, name, fen_key').all()
  for (const r of rows) {
    index.positions.set(positionKey(String(r.fen_key)), r.name === null ? null : { eco: String(r.eco), name: String(r.name) })
    index.longest = Math.max(index.longest, Number(r.ply))
    if (r.name !== null && !index.usual.has(String(r.name))) index.usual.set(String(r.name), String(r.fen_key))
  }
  // A family with no line of its own is known by its shortest variation.
  for (const r of rows) {
    if (r.name === null) continue
    const family = openingFamily(String(r.name))
    if (!index.usual.has(family)) index.usual.set(family, String(r.fen_key))
  }
  indexes.set(db, index)
  return index
}

/** "Sicilian Defense: Najdorf Variation" -> "Sicilian Defense". */
export const openingFamily = (name: string) => name.split(': ')[0]

const START_KEY = positionKey(fenKey(STANDARD_START))

/**
 * Which moves of a game are book: `keys` are its positions' keys from ply 0. Returns how many moves
 * from the start are book (0 if the game didn't start from the standard position).
 */
export function bookLength(index: OpeningIndex, keys: bigint[]): number {
  if (keys[0] !== START_KEY) return 0
  let n = 0
  while (n + 1 < keys.length && index.positions.has(keys[n + 1])) n++
  return n
}

/**
 * As many of a game's keys as its book moves and name need: up to the longest line, or all of them for
 * the rare game that is still on named positions there. `read` gives the keys up to a ply.
 */
export function openingKeys(index: OpeningIndex, read: (toPly?: number) => bigint[]): bigint[] {
  const keys = read(index.longest)
  return keys.length > index.longest && bookLength(index, keys) === keys.length - 1 ? read() : keys
}

/**
 * The name of the opening played. `book`: the last named position on the book stretch, as the
 * chess-openings README suggests. `last`: the last named position reached, even after leaving book,
 * looking as far as the longest line goes.
 */
export function nameOpening(index: OpeningIndex, keys: bigint[], rule: OpeningRule): NamedOpening | null {
  for (let ply = rule === 'book' ? bookLength(index, keys) : Math.min(keys.length - 1, index.longest); ply > 0; ply--) {
    const named = index.positions.get(keys[ply])
    if (named) return { ...named, ply }
  }
  return null
}
