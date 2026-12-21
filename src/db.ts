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
  analysed_at     INTEGER,                 -- ms; set when every position has an evaluation
  updated_at      INTEGER                  -- ms; when stored, changed or analysed. NULL for games stored before 0.4.0
);

CREATE INDEX IF NOT EXISTS games_url ON games (url);

-- Chess.com tournaments and team matches, downloaded as a whole.
CREATE TABLE IF NOT EXISTS events (
  type        TEXT NOT NULL,               -- tournament | match | live-match
  id          TEXT NOT NULL,               -- Chess.com's ID for it
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  status      TEXT NOT NULL,               -- as Chess.com gives it
  info_json   TEXT NOT NULL,               -- Api.Event without what is worked out when read
  synced_at   INTEGER,                     -- ms; NULL until the first download finishes
  PRIMARY KEY (type, id)
);

-- Which events a game was played in, and where in it.
CREATE TABLE IF NOT EXISTS event_games (
  type      TEXT NOT NULL,
  event_id  TEXT NOT NULL,
  game_id   TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  round     INTEGER,                       -- tournaments
  grp       INTEGER,                       -- tournaments: group within the round
  board     INTEGER,                       -- team matches
  PRIMARY KEY (type, event_id, game_id),
  FOREIGN KEY (type, event_id) REFERENCES events (type, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS event_games_game ON event_games (game_id);

-- Chess.com clubs and countries, for downloading their members.
CREATE TABLE IF NOT EXISTS player_groups (
  type          TEXT NOT NULL,             -- club | country
  id            TEXT NOT NULL,             -- the club's name in its address, or the country code
  name          TEXT NOT NULL,
  info_json     TEXT NOT NULL,
  members_json  TEXT NOT NULL,             -- [{username, activity, joined}], most active first
  synced_at     INTEGER NOT NULL,          -- ms
  PRIMARY KEY (type, id)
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

-- Where each game's middlegame and endgame start (src/engine/divider.ts), worked out when first needed.
CREATE TABLE IF NOT EXISTS game_phases (
  game_id     TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  middlegame  INTEGER,                     -- ply, or NULL if never reached
  endgame     INTEGER
);

-- Our Stockfish results, one per position (FEN without move counters). Side to move's view.
CREATE TABLE IF NOT EXISTS evals (
  fen_key     TEXT PRIMARY KEY,
  engine      TEXT NOT NULL,
  nodes       INTEGER NOT NULL,
  depth       INTEGER NOT NULL,
  lines_json  TEXT NOT NULL,               -- [{cp, mate, wdl, pv}], best first
  created_at  INTEGER NOT NULL
);

-- Deeper searches asked for, besides the one at the usual node budget in evals. Same shape.
CREATE TABLE IF NOT EXISTS deep_evals (
  fen_key     TEXT NOT NULL,
  nodes       INTEGER NOT NULL,
  engine      TEXT NOT NULL,
  depth       INTEGER NOT NULL,
  lines_json  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (fen_key, nodes)
) WITHOUT ROWID;

-- Maia-2's answers, which never change for the same position, model and ratings.
CREATE TABLE IF NOT EXISTS maia_answers (
  fen_key       TEXT NOT NULL,
  speed         TEXT NOT NULL,
  elo           INTEGER NOT NULL,
  opponent_elo  INTEGER NOT NULL,
  json          TEXT NOT NULL,             -- {moves: {uci: probability}, white_score}
  PRIMARY KEY (fen_key, speed, elo, opponent_elo)
) WITHOUT ROWID;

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

-- Addresses to tell when a job ends, and whether they have been told.
CREATE TABLE IF NOT EXISTS job_callbacks (
  job_id        INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  url           TEXT NOT NULL,
  base          TEXT NOT NULL,             -- the API's address as the client used it, for links in the job
  attempts      INTEGER NOT NULL DEFAULT 0,
  next_try_at   INTEGER NOT NULL DEFAULT 0,  -- ms
  delivered_at  INTEGER,
  error         TEXT,
  PRIMARY KEY (job_id, url)
);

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

/** Raise when the schema changes in a way CREATE IF NOT EXISTS can't apply, and add a step to MIGRATIONS. */
const SCHEMA_VERSION = 3

/** From each older version to the next, for databases that can be brought up to date in place. */
const MIGRATIONS: Record<number, string> = {
  2: 'ALTER TABLE games ADD COLUMN updated_at INTEGER'
}

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  const used = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get() !== undefined
  if (used && version !== SCHEMA_VERSION) {
    let at = version
    while (at < SCHEMA_VERSION && MIGRATIONS[at]) db.exec(MIGRATIONS[at++])
    if (at !== SCHEMA_VERSION) {
      db.close()
      throw new Error(`${path} was made by ${version > SCHEMA_VERSION ? 'a newer' : 'an older'} version of chess-audit-api. Move it aside and download the players again.`)
    }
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
