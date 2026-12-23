/**
 * Importing the Lichess puzzle database (CC0, https://database.lichess.org/#puzzles) into
 * lichess.puzzles and puzzle_themes. See puzzles.ts for how puzzles are chosen.
 */
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { transaction, type Db } from '../db.ts'
import { PUZZLE_INDEXES, PUZZLE_TABLES } from './db.ts'
import { lichessUserAgent } from './http.ts'
import { zstdLines } from './zstd.ts'

export const PUZZLES_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst'

export interface PuzzleRow {
  id: string
  fen: string
  moves: string[]
  rating: number
  ratingDev: number
  popularity: number
  plays: number
  themes: string[]
  gameUrl: string | null
  openingTags: string[]
}

/** Parse the CSV header into column positions. */
export function puzzleColumns(header: string): (line: string) => PuzzleRow | null {
  const cols = header.split(',')
  const at = (name: string) => {
    const i = cols.indexOf(name)
    if (i < 0) throw new Error(`Puzzle CSV has no ${name} column (header: ${header})`)
    return i
  }
  const [id, fen, moves, rating, dev, pop, plays, themes, url, opening] =
    ['PuzzleId', 'FEN', 'Moves', 'Rating', 'RatingDeviation', 'Popularity', 'NbPlays', 'Themes', 'GameUrl', 'OpeningTags'].map(at)
  return (line) => {
    // No field contains a comma: FENs, UCI moves, themes and tags are space separated.
    const c = line.split(',')
    if (c.length < cols.length - 1 || !c[id]) return null
    const words = (s: string | undefined) => (s ? s.split(' ').filter(Boolean) : [])
    return {
      id: c[id],
      fen: c[fen],
      moves: words(c[moves]),
      rating: Number(c[rating]),
      ratingDev: Number(c[dev]),
      popularity: Number(c[pop]),
      plays: Number(c[plays]),
      themes: words(c[themes]),
      gameUrl: c[url] || null,
      openingTags: words(c[opening])
    }
  }
}

export interface ImportProgress { rows: number }

/**
 * Replace the stored puzzles with the given file (a path to the .csv.zst, or the URL to stream
 * it straight from Lichess without keeping the download).
 */
export async function importPuzzles(db: Db, source: string = PUZZLES_URL, onProgress?: (p: ImportProgress) => void): Promise<{ puzzles: number; themes: number }> {
  let input: Readable
  if (/^https?:/.test(source)) {
    const res = await fetch(source, { headers: { 'User-Agent': lichessUserAgent() } })
    if (!res.ok || !res.body) throw new Error(`${source}: HTTP ${res.status}`)
    input = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
  } else {
    input = createReadStream(source)
  }
  const lines = zstdLines(input)

  // Load into fresh tables without indexes, with a large cache meanwhile. They take the old ones' place
  // once everything has arrived, so a download that fails leaves the old puzzles as they were.
  const dropNew = () => db.exec('DROP TABLE IF EXISTS new_puzzle_themes; DROP TABLE IF EXISTS new_puzzles;')
  dropNew()
  db.exec(PUZZLE_TABLES.replaceAll('IF NOT EXISTS ', 'new_'))
  db.exec('PRAGMA cache_size = -512000; PRAGMA synchronous = OFF;')
  const insPuzzle = db.prepare(`INSERT INTO new_puzzles
    (id, fen, moves, rating, rating_dev, popularity, plays, themes, game_url, opening_tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insTheme = db.prepare('INSERT INTO new_puzzle_themes (theme, rating, puzzle_id) VALUES (?, ?, ?)')

  let parse: ((line: string) => PuzzleRow | null) | null = null
  let batch: PuzzleRow[] = []
  let rows = 0
  const themeCounts = new Map<string, number>()
  const flush = () => {
    transaction(db, () => {
      for (const p of batch) {
        insPuzzle.run(p.id, p.fen, p.moves.join(' '), p.rating, p.ratingDev, p.popularity, p.plays, p.themes.join(' '), p.gameUrl, p.openingTags.join(' ') || null)
        for (const t of p.themes) {
          insTheme.run(t, p.rating, p.id)
          themeCounts.set(t, (themeCounts.get(t) ?? 0) + 1)
        }
      }
    })
    rows += batch.length
    batch = []
    onProgress?.({ rows })
  }
  try {
    for await (const line of lines) {
      if (!parse) {
        parse = puzzleColumns(line)
        continue
      }
      if (!line) continue
      const p = parse(line)
      if (p && p.moves.length >= 2) batch.push(p)
      if (batch.length >= 50_000) flush()
    }
    if (batch.length) flush()
    if (!rows) throw new Error(`${source} has no puzzles in it.`)
    db.exec('PRAGMA synchronous = FULL;')
    transaction(db, () => {
      db.exec('DROP TABLE IF EXISTS puzzle_themes; DROP TABLE IF EXISTS puzzles;')
      db.exec('ALTER TABLE new_puzzles RENAME TO puzzles; ALTER TABLE new_puzzle_themes RENAME TO puzzle_themes;')
      db.exec(PUZZLE_INDEXES)
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('puzzles', ?)").run(JSON.stringify({
        source: /^https?:/.test(source) ? source : PUZZLES_URL, puzzles: rows, themes: Object.fromEntries(themeCounts), importedAt: Date.now()
      }))
    })
  } catch (error) {
    dropNew()
    throw error
  } finally {
    db.exec('PRAGMA synchronous = FULL;')
  }
  return { puzzles: rows, themes: themeCounts.size }
}

