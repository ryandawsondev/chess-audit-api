/**
 * The Lichess data file: openings, puzzles and evaluations, imported with `npm run lichess`.
 * The server and worker open it read-only.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { prepared, type Db } from '../db.ts'

export const PUZZLE_TABLES = `
CREATE TABLE IF NOT EXISTS puzzles (
  id              TEXT NOT NULL,
  fen             TEXT NOT NULL,
  moves           TEXT NOT NULL,
  rating          INTEGER NOT NULL,
  rating_dev      INTEGER NOT NULL,
  popularity      INTEGER NOT NULL,       -- -100 to 100
  plays           INTEGER NOT NULL,
  themes          TEXT NOT NULL,          -- space separated
  game_url        TEXT,
  opening_tags    TEXT
);
-- One row per puzzle and theme, for "a fork puzzle rated about 1500".
CREATE TABLE IF NOT EXISTS puzzle_themes (
  theme      TEXT NOT NULL,
  rating     INTEGER NOT NULL,
  puzzle_id  TEXT NOT NULL
);
`
export const PUZZLE_INDEXES = `
CREATE UNIQUE INDEX IF NOT EXISTS puzzles_id ON puzzles (id);
CREATE INDEX IF NOT EXISTS puzzles_rating ON puzzles (rating);
CREATE INDEX IF NOT EXISTS puzzle_themes_theme ON puzzle_themes (theme, rating);
`
export const EVALS_TABLE = `
CREATE TABLE IF NOT EXISTS evals (
  key         INTEGER PRIMARY KEY,   -- evalKey(fen_key): first 8 bytes of its SHA-1
  depth       INTEGER NOT NULL,      -- deepest eval
  knodes      INTEGER NOT NULL,
  cp          INTEGER,               -- side to move's view
  mate        INTEGER,
  pv          BLOB NOT NULL,         -- best line, packed 16-bit moves (packMove)
  two_depth   INTEGER,               -- deepest eval with 2+ lines (NULL if none)
  two_knodes  INTEGER,
  cp1         INTEGER,
  mate1       INTEGER,
  best1       INTEGER,               -- packed move
  cp2         INTEGER,
  mate2       INTEGER,
  second      INTEGER                -- packed move
);
`

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 10000;

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- lichess-org/chess-openings (CC0): one row per named line.
CREATE TABLE IF NOT EXISTS opening_lines (
  eco      TEXT NOT NULL,
  name     TEXT NOT NULL,
  pgn      TEXT NOT NULL,
  uci      TEXT NOT NULL,
  fen_key  TEXT NOT NULL,                 -- position at the end of the line (FEN without move counters)
  PRIMARY KEY (eco, name, pgn)
);

-- Every position on any named line, including the ones along the way. A move into one of these is a book move.
CREATE TABLE IF NOT EXISTS opening_positions (
  fen_key  TEXT PRIMARY KEY,
  eco      TEXT,                          -- set when a named line ends here (shortest such line)
  name     TEXT,
  ply      INTEGER NOT NULL               -- fewest moves to reach it along a named line
);

${PUZZLE_TABLES}${PUZZLE_INDEXES}${EVALS_TABLE}`

/** Open for importing. Creates the file if needed. */
export function createLichessDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(SCHEMA)
  return db
}

/** Open for reading, or null if nothing has been imported. */
export function openLichessDb(path: string): Db | null {
  return existsSync(path) ? new DatabaseSync(path, { readOnly: true }) : null
}

export type LichessData = 'openings' | 'puzzles' | 'evals'

/** Details of one import, or null if that data isn't there. */
export function importInfo(db: Db | null, data: LichessData): Record<string, unknown> | null {
  const row = db && prepared(db, 'SELECT value FROM meta WHERE key = ?').get(data)
  return row ? JSON.parse(String(row.value)) : null
}
