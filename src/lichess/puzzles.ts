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

export interface PuzzleQuery {
  /** Any of these themes (Lichess theme keys); empty = any theme. */
  themes?: string[]
  minRating: number
  maxRating: number
  /** Puzzle ids to skip (already seen this session). */
  exclude?: string[]
  /** Random source in [0, 1), for tests. */
  random?: () => number
}

/**
 * A random good-quality puzzle in the rating range: pick a random rating in the range, take the
 * puzzles at or just above it, and choose one of those. Not perfectly uniform, but fast on 6M rows.
 */
export function randomPuzzle(db: Db, q: PuzzleQuery): Puzzle | null {
  const random = q.random ?? Math.random
  const exclude = new Set(q.exclude ?? [])
  const themes = q.themes?.length ? q.themes : [null]
  const byTheme = db.prepare(`
    SELECT p.* FROM puzzle_themes t JOIN puzzles p ON p.id = t.puzzle_id
    WHERE t.theme = ? AND t.rating BETWEEN ? AND ? AND p.plays >= ? AND p.popularity >= ?
    ORDER BY t.rating LIMIT 40`)
  const anyTheme = db.prepare(`
    SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? AND plays >= ? AND popularity >= ?
    ORDER BY rating LIMIT 40`)
  for (let attempt = 0; attempt < 6; attempt++) {
    const theme = themes[Math.floor(random() * themes.length)]
    const from = Math.round(q.minRating + random() * Math.max(0, q.maxRating - q.minRating))
    // Second try onwards: from the bottom of the range, in case the top was thin.
    const start = attempt < 3 ? from : q.minRating
    const rows = theme
      ? byTheme.all(theme, start, q.maxRating, QUALITY.minPlays, QUALITY.minPopularity)
      : anyTheme.all(start, q.maxRating, QUALITY.minPlays, QUALITY.minPopularity)
    const fresh = rows.filter((r) => !exclude.has(String(r.id)))
    if (fresh.length) return toPuzzle(fresh[Math.floor(random() * fresh.length)])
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
