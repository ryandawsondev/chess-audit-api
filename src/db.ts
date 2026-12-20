/** This API's own database: players, games, our evaluations, cached Lichess answers, jobs and keys. */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type Db = DatabaseSync

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 10000;

CREATE TABLE IF NOT EXISTS players (
  site          TEXT NOT NULL,             -- chesscom | lichess
  username      TEXT NOT NULL,             -- lower case
  player_id     INTEGER,                   -- Chess.com only
  profile_json  TEXT NOT NULL,             -- as the site returned it
  stats_json    TEXT NOT NULL,
  synced_at     INTEGER,                   -- ms; NULL until the first sync finishes
  PRIMARY KEY (site, username)
);

-- Chess.com monthly archives, so unchanged months aren't downloaded again.
CREATE TABLE IF NOT EXISTS archives (
  username    TEXT NOT NULL,
  year        INTEGER NOT NULL,
  month       INTEGER NOT NULL,
  etag        TEXT,
  game_count  INTEGER NOT NULL,
  fetched_at  INTEGER NOT NULL,            -- ms
  PRIMARY KEY (username, year, month)
);

-- One row per game, shared by both players.
CREATE TABLE IF NOT EXISTS games (
  id              TEXT PRIMARY KEY,
  site            TEXT NOT NULL,
  url             TEXT NOT NULL,
  end_time        INTEGER NOT NULL,        -- unix seconds
  start_time      INTEGER,
  time_control    TEXT NOT NULL,
  time_class      TEXT NOT NULL,
  rules           TEXT NOT NULL,
  rated           INTEGER,
  white_username  TEXT NOT NULL,
  white_rating    INTEGER,
  white_result    TEXT,
  white_accuracy  REAL,                    -- Chess.com's own figure, when it has one
  black_username  TEXT NOT NULL,
  black_rating    INTEGER,
  black_result    TEXT,
  black_accuracy  REAL,
  eco             TEXT,
  opening_url     TEXT,
  opening_name    TEXT,
  termination     TEXT,
  ply_count       INTEGER NOT NULL,
  initial_fen     TEXT,
  final_fen       TEXT,
  tournament      TEXT,
  match           TEXT,
  pgn             TEXT NOT NULL,
  analysed_at     INTEGER                  -- ms; set when every position has an evaluation
);

-- Which downloaded players a game belongs to.
CREATE TABLE IF NOT EXISTS player_games (
  site        TEXT NOT NULL,
  username    TEXT NOT NULL,               -- lower case
  game_id     TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  end_time    INTEGER NOT NULL,
  time_class  TEXT NOT NULL,
  rules       TEXT NOT NULL,
  PRIMARY KEY (site, username, game_id)
);
CREATE INDEX IF NOT EXISTS player_games_time ON player_games (site, username, end_time DESC, game_id DESC);
CREATE INDEX IF NOT EXISTS player_games_game ON player_games (game_id);

CREATE TABLE IF NOT EXISTS moves (
  game_id   TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply       INTEGER NOT NULL,              -- 1 = first move
  color     TEXT NOT NULL,
  san       TEXT NOT NULL,
  clock_ms  INTEGER,
  spent_ms  INTEGER,
  PRIMARY KEY (game_id, ply)
);

-- Every position of every game, for finding games by position and the moves played from it.
CREATE TABLE IF NOT EXISTS game_positions (
  game_id  TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply      INTEGER NOT NULL,               -- 0 = starting position
  key      INTEGER NOT NULL,               -- positionKey(fen_key)
  move     TEXT,                           -- UCI move played from here; NULL in the last position
  PRIMARY KEY (game_id, ply)
);
CREATE INDEX IF NOT EXISTS game_positions_key ON game_positions (key);

-- Our Stockfish results, one per position (FEN without move counters). Side to move's view.
CREATE TABLE IF NOT EXISTS evals (
  fen_key     TEXT PRIMARY KEY,
  engine      TEXT NOT NULL,
  nodes       INTEGER NOT NULL,
  depth       INTEGER NOT NULL,
  lines_json  TEXT NOT NULL,               -- [{cp, mate, wdl, pv}], best first
  created_at  INTEGER NOT NULL
);

-- Lichess tablebase answers never change, so they are kept for good.
CREATE TABLE IF NOT EXISTS tablebase (
  fen         TEXT PRIMARY KEY,            -- FEN without the full-move number
  category    TEXT NOT NULL,
  dtz         INTEGER,
  dtm         INTEGER,
  moves_json  TEXT NOT NULL,               -- [{uci, san, category}], category from the opponent's view
  fetched_at  INTEGER NOT NULL
);

-- Lichess opening explorer answers, kept for a while: the explorer's counts change slowly.
CREATE TABLE IF NOT EXISTS explorer (
  key         TEXT PRIMARY KEY,            -- database and options, then the FEN
  json        TEXT NOT NULL,
  fetched_at  INTEGER NOT NULL
);

-- Puzzles by the position the solver faces and by opening, built from the Lichess puzzles.
CREATE TABLE IF NOT EXISTS puzzle_positions (
  key        INTEGER NOT NULL,             -- positionKey of the position after the opponent's move
  puzzle_id  TEXT NOT NULL,
  PRIMARY KEY (key, puzzle_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS puzzle_openings (
  tag        INTEGER NOT NULL,             -- index into meta 'puzzle_index'.tags
  rating     INTEGER NOT NULL,
  puzzle_id  TEXT NOT NULL,
  PRIMARY KEY (tag, rating, puzzle_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  prefix        TEXT NOT NULL,             -- the start of the key, to tell keys apart
  hash          TEXT NOT NULL UNIQUE,      -- SHA-256 of the key; the key itself isn't stored
  can_write     INTEGER NOT NULL,          -- may start jobs and delete
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  revoked_at    INTEGER
);

CREATE TABLE IF NOT EXISTS jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL,             -- sync | analysis | evaluate
  params_json   TEXT NOT NULL,
  dedupe_key    TEXT NOT NULL,             -- only one active job per key
  username      TEXT,
  status        TEXT NOT NULL,             -- queued | running | cancelling | done | failed | cancelled
  stage         TEXT,
  done          INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  attempts      INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  result_json   TEXT,
  created_at    INTEGER NOT NULL,          -- ms, as are the rest
  started_at    INTEGER,
  heartbeat_at  INTEGER,
  finished_at   INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_active ON jobs (dedupe_key) WHERE status IN ('queued', 'running', 'cancelling');

-- The positions of a batch evaluation job, in the order given.
CREATE TABLE IF NOT EXISTS job_positions (
  job_id  INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  idx     INTEGER NOT NULL,
  fen     TEXT NOT NULL,
  PRIMARY KEY (job_id, idx)
);

-- Lichess allows one request at a time, and the server and worker are separate processes.
CREATE TABLE IF NOT EXISTS request_gate (
  name        TEXT PRIMARY KEY,
  busy_until  INTEGER NOT NULL
);
INSERT OR IGNORE INTO request_gate VALUES ('lichess', 0);
`

/** Raise when the schema changes in a way CREATE IF NOT EXISTS can't apply. */
const SCHEMA_VERSION = 2

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  const used = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get() !== undefined
  if (used && version !== SCHEMA_VERSION) {
    db.close()
    throw new Error(`${path} was made by an older version of chess-audit-api. Move it aside and download the players again.`)
  }
  db.exec(SCHEMA)
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  return db
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
