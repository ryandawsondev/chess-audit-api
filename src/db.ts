/** This API's own database: players, games, our evaluations, cached Lichess answers, jobs and keys. */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { positionKey } from './engine/replay.ts'

export type Db = DatabaseSync

const statements = new WeakMap<Db, Map<string, StatementSync>>()

/**
 * A statement prepared once and used again, for the small queries run for every game or position. Its
 * integers are numbers, or with `big` bigints. Only for `get`, `all` and `run`, which finish at once.
 */
export function prepared(db: Db, sql: string, big = false): StatementSync {
  let known = statements.get(db)
  if (!known) statements.set(db, (known = new Map()))
  const name = big ? `big ${sql}` : sql
  let statement = known.get(name)
  if (!statement) {
    statement = db.prepare(sql)
    if (big) statement.setReadBigInts(true)
    known.set(name, statement)
  }
  return statement
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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

-- The stretch of time each Lichess player's games are complete for, so a download knows where to carry on.
CREATE TABLE IF NOT EXISTS lichess_downloads (
  username  TEXT PRIMARY KEY,
  from_ms   INTEGER NOT NULL,
  to_ms     INTEGER NOT NULL               -- the last game stored in it
);

-- One row per game, shared by both players.
CREATE TABLE IF NOT EXISTS games (
  id              TEXT PRIMARY KEY,
  site            TEXT NOT NULL,
  url             TEXT NOT NULL,
  end_time        INTEGER NOT NULL,        -- unix seconds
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
-- With the ID, so a player's analysed games are counted without reading the games.
CREATE INDEX IF NOT EXISTS games_analysed ON games (analysed_at, id) WHERE analysed_at IS NOT NULL;

-- Chess.com tournaments and team matches, downloaded as a whole.
CREATE TABLE IF NOT EXISTS events (
  type        TEXT NOT NULL,               -- tournament | live-match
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

-- Where each game's middlegame and endgame start (src/engine/divider.ts), worked out when the game is
-- stored, or when first needed for games stored before 0.7.1.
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
  created_at  INTEGER NOT NULL,
  key         INTEGER                      -- positionKey(fen_key), as in game_positions
);
CREATE INDEX IF NOT EXISTS evals_key ON evals (key);

-- Deeper searches asked for, besides the one at the usual node budget in evals. Same shape.
CREATE TABLE IF NOT EXISTS deep_evals (
  fen_key     TEXT NOT NULL,
  nodes       INTEGER NOT NULL,
  engine      TEXT NOT NULL,
  depth       INTEGER NOT NULL,
  lines_json  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  key         INTEGER,                     -- as in evals
  PRIMARY KEY (fen_key, nodes)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS deep_evals_key ON deep_evals (key);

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

-- The games of an analysis job given as a list, in the order given.
CREATE TABLE IF NOT EXISTS job_games (
  job_id   INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  idx      INTEGER NOT NULL,
  game_id  TEXT NOT NULL,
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
const SCHEMA_VERSION = 5

/** From each older version to the next, for databases that can be brought up to date in place. */
const MIGRATIONS: Record<number, string | ((db: Db) => void)> = {
  2: 'ALTER TABLE games ADD COLUMN updated_at INTEGER',
  3: removeDaily,
  4: addEvaluationKeys
}

/** 0.7.1 finds our evaluations by the key games keep of each position, without working the position out. */
function addEvaluationKeys(db: Db) {
  db.function('position_key', (key) => positionKey(String(key)))
  transaction(db, () => {
    for (const table of ['evals', 'deep_evals']) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => String(c.name))
      if (!columns.length) continue // made below, with its key
      if (!columns.includes('key')) db.exec(`ALTER TABLE ${table} ADD COLUMN key INTEGER`)
      db.exec(`UPDATE ${table} SET key = position_key(fen_key) WHERE key IS NULL`)
    }
  })
}

/**
 * 0.5.0 dropped daily and correspondence games. Removes them with their moves, positions and phases,
 * the evaluations and Maia-2 answers of positions only they reached, daily events, jobs about them,
 * and daily ratings. Tables a database doesn't have yet are skipped.
 */
function removeDaily(db: Db) {
  const has = (table: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined
  db.exec('PRAGMA foreign_keys = ON')
  db.function('position_key', (key) => positionKey(String(key)))
  const daily = "SELECT id FROM games WHERE time_class = 'daily' OR time_control LIKE '1/%'"
  transaction(db, () => {
    db.exec(`CREATE TEMP TABLE daily_keys AS
      SELECT key FROM game_positions WHERE game_id IN (${daily})
      EXCEPT SELECT key FROM game_positions WHERE game_id NOT IN (${daily})`)
    for (const table of ['evals', 'deep_evals', 'maia_answers']) {
      if (has(table)) db.exec(`DELETE FROM ${table} WHERE position_key(fen_key) IN (SELECT key FROM temp.daily_keys)`)
    }
    db.exec('DROP TABLE temp.daily_keys')
    // Explorer answers that counted correspondence games: every speed is named now.
    db.exec("DELETE FROM explorer WHERE key LIKE '/lichess?%' AND (key NOT LIKE '%speeds=%' OR key LIKE '%correspondence%')")
    if (has('events')) db.exec("DELETE FROM events WHERE type = 'match' OR json_extract(info_json, '$.time_class') = 'daily'")
    db.exec(`DELETE FROM games WHERE id IN (${daily})`)
    db.exec(`UPDATE archives SET game_count = (SELECT COUNT(*) FROM player_games pg WHERE pg.site = 'chesscom' AND pg.username = archives.username
      AND pg.end_time >= unixepoch(printf('%04d-%02d-01', archives.year, archives.month))
      AND pg.end_time < unixepoch(printf('%04d-%02d-01', archives.year, archives.month), '+1 month'))`)
    db.exec("UPDATE players SET stats_json = json_remove(stats_json, '$.chess_daily', '$.chess960_daily') WHERE site = 'chesscom'")
    db.exec("UPDATE players SET stats_json = json_remove(stats_json, '$.perfs.correspondence') WHERE site = 'lichess'")
    if (has('player_groups')) db.exec("UPDATE player_groups SET info_json = json_remove(info_json, '$.average_daily_rating')")
    db.exec("DELETE FROM jobs WHERE json_extract(params_json, '$.time_class') = 'daily' OR json_extract(params_json, '$.event_type') = 'match'")
    const columns = db.prepare('PRAGMA table_info(games)').all().map((c) => String(c.name))
    if (columns.includes('start_time')) db.exec('ALTER TABLE games DROP COLUMN start_time')
  })
}

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path, { timeout: 10_000 })
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  const used = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get() !== undefined
  if (used && version !== SCHEMA_VERSION) {
    let at = version
    while (at < SCHEMA_VERSION && MIGRATIONS[at]) {
      const step = MIGRATIONS[at++]
      if (typeof step === 'string') db.exec(step)
      else step(db)
      // So a step that fails later doesn't make the next start repeat this one.
      db.exec(`PRAGMA user_version = ${at}`)
    }
    if (at !== SCHEMA_VERSION) {
      db.close()
      throw new Error(`${path} was made by ${version > SCHEMA_VERSION ? 'a newer' : 'an older'} version of chess-audit-api. Move it aside and download the players again.`)
    }
  }
  db.exec(SCHEMA)
  // Read the file through memory instead of copying each page out of it: 15 to 55% faster (2026-12-24).
  db.exec('PRAGMA mmap_size = 2000000000')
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
    try {
      if (db.isTransaction) db.exec('ROLLBACK')
    } catch { /* the first error says what went wrong */ }
    throw error
  }
}
