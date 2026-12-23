/**
 * The Lichess puzzle database (CC0, https://database.lichess.org/#puzzles).
 *
 * Each puzzle's FEN is the position before the opponent's move; the first UCI move is that
 * move, and the solver plays every second move after it. Every solving move is the only good
 * one, except that any mate on the last move also solves a mate puzzle.
 * Puzzle ratings are their own Glicko-2 pool, unrelated to Chess.com or Lichess game ratings.
 * Importing is in puzzleImport.ts.
 */
import type { Db } from '../db.ts'

// ---------- Choosing puzzles ----------

/** Puzzles worth showing: played enough and liked (Popularity runs -100 to 100). */
export const QUALITY = { minPlays: 100, minPopularity: 50 }

export interface Puzzle {
  id: string
  fen: string
  moves: string[]
  rating: number
  popularity: number
  plays: number
  themes: string[]
  gameUrl: string | null
  openingTags: string[]
}

const toPuzzle = (r: Record<string, unknown>): Puzzle => ({
  id: String(r.id),
  fen: String(r.fen),
  moves: String(r.moves).split(' '),
  rating: Number(r.rating),
  popularity: Number(r.popularity),
  plays: Number(r.plays),
  themes: String(r.themes).split(' ').filter(Boolean),
  gameUrl: r.game_url === null ? null : String(r.game_url),
  openingTags: r.opening_tags ? String(r.opening_tags).split(' ') : []
})

export function puzzleById(db: Db, id: string): Puzzle | null {
  const r = db.prepare('SELECT * FROM puzzles WHERE id = ?').get(id)
  return r ? toPuzzle(r) : null
}

/** Which puzzles. Every way of choosing puzzles takes these. */
export interface PuzzleFilter {
  /** Lichess theme keys. Empty = any theme. */
  themes?: string[]
  /** All of `themes`, not just one of them. */
  allThemes?: boolean
  withoutThemes?: string[]
  minRating: number
  maxRating: number
  minPlays?: number
  minPopularity?: number
}

export function puzzleMatches(f: PuzzleFilter, p: Puzzle): boolean {
  const has = (t: string) => p.themes.includes(t)
  return p.rating >= f.minRating && p.rating <= f.maxRating &&
    (!f.themes?.length || (f.allThemes ? f.themes.every(has) : f.themes.some(has))) &&
    !f.withoutThemes?.some(has) && p.plays >= (f.minPlays ?? 0) && p.popularity >= (f.minPopularity ?? -100)
}

export interface PuzzleQuery extends PuzzleFilter {
  /** Puzzle ids to skip (already seen this session). */
  exclude?: string[]
  /** Random source in [0, 1), for tests. */
  random?: () => number
}

/**
 * Puzzles looked at from one starting rating. Without a limit, asking for something no puzzle has, such
 * as two themes that never go together, would read millions of them.
 */
export const MAX_LOOK = 2000

/**
 * A random good-quality puzzle in the rating range: pick a random rating in the range, take the
 * puzzles at or just above it, and choose one of those. Not perfectly uniform, but fast on 6M rows.
 */
export function randomPuzzle(db: Db, q: PuzzleQuery): Puzzle | null {
  const random = q.random ?? Math.random
  const exclude = JSON.stringify(q.exclude ?? [])
  // With all of several themes, look through the rarest one's puzzles.
  const sizes = q.allThemes && (q.themes?.length ?? 0) > 1 ? puzzleThemeCounts(db) : null
  const themes = sizes ? [[...q.themes!].sort((a, b) => (sizes[a] ?? 0) - (sizes[b] ?? 0))[0]] : q.themes?.length ? q.themes : [null]
  const needed = JSON.stringify(sizes ? q.themes : [])
  const unwanted = JSON.stringify(q.withoutThemes ?? [])
  const more = `p.plays >= ? AND p.popularity >= ? AND p.id NOT IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE instr(' ' || p.themes || ' ', ' ' || t.value || ' ') = 0)
    AND NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE instr(' ' || p.themes || ' ', ' ' || t.value || ' ') > 0)`
  const rest = [q.minPlays ?? QUALITY.minPlays, q.minPopularity ?? QUALITY.minPopularity, exclude, needed, unwanted]
  const byTheme = db.prepare(`
    SELECT p.* FROM (SELECT puzzle_id FROM puzzle_themes WHERE theme = ? AND rating BETWEEN ? AND ? ORDER BY rating LIMIT ${MAX_LOOK}) t
    JOIN puzzles p ON p.id = t.puzzle_id WHERE ${more} LIMIT 40`)
  const anyTheme = db.prepare(`
    SELECT p.* FROM (SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? ORDER BY rating LIMIT ${MAX_LOOK}) p WHERE ${more} LIMIT 40`)
  for (let attempt = 0; attempt < 5 + themes.length; attempt++) {
    // The last tries are from the bottom of the range with each theme, in case the top was thin.
    const last = attempt - 5
    const theme = last < 0 ? themes[Math.floor(random() * themes.length)] : themes[last]
    const start = last < 0 ? Math.round(q.minRating + random() * Math.max(0, q.maxRating - q.minRating)) : q.minRating
    const rows = theme
      ? byTheme.all(theme, start, q.maxRating, ...rest)
      : anyTheme.all(start, q.maxRating, ...rest)
    if (rows.length) return toPuzzle(rows[Math.floor(random() * rows.length)])
  }
  return null
}

/** Stored puzzle count per theme, from the last import (empty before one). */
export function puzzleThemeCounts(db: Db): Record<string, number> {
  const r = db.prepare("SELECT value FROM meta WHERE key = 'puzzles'").get()
  return r ? (JSON.parse(String(r.value)).themes as Record<string, number>) : {}
}

// ---------- Themes ----------

/** Display names for Lichess theme keys that don't read well split from camelCase. */
const THEME_NAMES: Record<string, string> = {
  mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', mateIn4: 'Mate in 4', mateIn5: 'Mate in 5 or more',
  oneMove: 'One-move puzzle', short: 'Short puzzle', long: 'Long puzzle', veryLong: 'Very long puzzle',
  crushing: 'Crushing', advantage: 'Advantage', equality: 'Equality',
  xRayAttack: 'X-ray attack', enPassant: 'En passant', castling: 'Castling',
  backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate', bodenMate: "Boden's mate",
  doubleBishopMate: 'Double bishop mate', dovetailMate: 'Dovetail mate', hookMate: 'Hook mate',
  anastasiaMate: "Anastasia's mate", arabianMate: 'Arabian mate', killBoxMate: 'Kill box mate', vukovicMate: 'Vukovic mate',
  operaMate: 'Opera mate', pillsburysMate: "Pillsbury's mate", morphysMate: "Morphy's mate", blindSwineMate: 'Blind swine mate',
  balestraMate: 'Balestra mate', cornerMate: 'Corner mate', epauletteMate: 'Epaulette mate', swallowstailMate: "Swallow's tail mate",
  triangleMate: 'Triangle mate', foolsMate: "Fool's mate", scholarsMate: "Scholar's mate"
}

export function themeName(key: string): string {
  if (THEME_NAMES[key]) return THEME_NAMES[key]
  const words = key.replace(/([A-Z])/g, ' $1').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
