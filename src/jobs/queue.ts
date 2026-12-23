/**
 * Jobs: downloads and analyses, stored in the database. The server adds them and the worker runs
 * them. Work is saved as it is done, so a job cut short is queued again and carries on.
 */
import type { Db } from '../db.ts'

export type JobKind = 'sync' | 'analysis' | 'evaluate'
export type JobStatus = 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled'

export interface JobParams {
  site?: 'chesscom' | 'lichess'
  username?: string
  game_id?: string
  /** A Chess.com tournament or team match. */
  event_type?: 'tournament' | 'live-match'
  event_id?: string
  /** A Chess.com club or country, whose members are downloaded. */
  group_type?: 'club' | 'country'
  group_id?: string
  members?: 'weekly' | 'monthly' | 'all'
  time_class?: string
  limit?: number
  full?: boolean
  since?: string
  until?: string
  /** Download only the player's profile and stats. */
  profile_only?: boolean
  /** Club or country: members to pass over, and whether to take only those downloaded already, or only the others. */
  offset?: number
  downloaded?: boolean
  /** Batch evaluation: how many positions, and a checksum of them so the same batch is queued once. */
  positions?: number
  checksum?: string
  /** Nodes per search, when deeper than usual. */
  nodes?: number
  /** Analysis: only these positions of each game, in half-moves played. */
  from_ply?: number
  to_ply?: number
  /** Analysis: `stockfish` to search every position ourselves, even where Lichess has an evaluation. */
  source?: 'stockfish'
  /** Analysis: false to leave endgames out of the tablebase. */
  tablebase?: boolean
  /** Analysis of a player's or an event's games: the other filters given, as they were given. */
  filters?: Record<string, string>
  /** Analysis of a list of games: how many. `checksum` tells lists apart, and job_games has them. */
  games?: number
}

export interface Job {
  id: number
  kind: JobKind
  params: JobParams
  username: string | null
  status: JobStatus
  stage: string | null
  done: number
  total: number
  attempts: number
  error: string | null
  result: Record<string, number> | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

export const STALE_AFTER_MS = 60_000
export const MAX_ATTEMPTS = 3

const toJob = (r: Record<string, unknown>): Job => ({
  id: Number(r.id),
  kind: r.kind as JobKind,
  params: JSON.parse(String(r.params_json)),
  username: r.username as string | null,
  status: r.status as JobStatus,
  stage: r.stage as string | null,
  done: Number(r.done),
  total: Number(r.total),
  attempts: Number(r.attempts),
  error: r.error as string | null,
  result: r.result_json ? JSON.parse(String(r.result_json)) : null,
  createdAt: Number(r.created_at),
  startedAt: r.started_at as number | null,
  finishedAt: r.finished_at as number | null
})

/**
 * Queue a job, or return the identical one already waiting or running. One that is being cancelled
 * doesn't count: it gives up its key, and the new one runs after it.
 */
export function enqueue(db: Db, kind: JobKind, params: JobParams): { job: Job; created: boolean } {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
  const json = JSON.stringify(clean)
  const key = `${kind}|${json}`
  db.prepare("UPDATE jobs SET dedupe_key = dedupe_key || '|cancelling|' || id WHERE dedupe_key = ? AND status = 'cancelling'").run(key)
  const active = db.prepare("SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('queued', 'running', 'cancelling')").get(key)
  if (active) return { job: toJob(active), created: false }
  const row = db.prepare(`
    INSERT INTO jobs (kind, params_json, dedupe_key, username, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?) RETURNING *`)
    .get(kind, json, key, params.username ?? null, Date.now())!
  return { job: toJob(row), created: true }
}

export function getJob(db: Db, id: number): Job | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)
  return row ? toJob(row) : null
}

/** Newest first. */
export function listJobs(db: Db, filter: { username?: string; status?: string[]; kind?: string; before?: number; limit: number }): Job[] {
  return db.prepare(`
    SELECT * FROM jobs WHERE (?1 IS NULL OR username = ?1) AND (?2 IS NULL OR status IN (SELECT value FROM json_each(?2)))
    AND (?3 IS NULL OR kind = ?3) AND (?4 IS NULL OR id < ?4) ORDER BY id DESC LIMIT ?5`)
    .all(filter.username ?? null, filter.status ? JSON.stringify(filter.status) : null, filter.kind ?? null, filter.before ?? null, filter.limit).map(toJob)
}

/** Take the oldest queued job of these kinds. One statement, so two workers can't take the same one. */
export function claimNext(db: Db, kinds: JobKind | JobKind[]): Job | null {
  const now = Date.now()
  const list = JSON.stringify([kinds].flat())
  const row = db.prepare(`
    UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, ?), heartbeat_at = ?, attempts = attempts + 1
    WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND kind IN (SELECT value FROM json_each(?)) ORDER BY id LIMIT 1) RETURNING *`).get(now, now, list)
  return row ? toJob(row) : null
}

/** Active jobs for a player, which must finish before the player can be deleted. */
export function activeJobsFor(db: Db, site: string, username: string): Job[] {
  return db.prepare(`SELECT * FROM jobs WHERE username = ? AND json_extract(params_json, '$.site') = ?
    AND status IN ('queued', 'running', 'cancelling') ORDER BY id`).all(username, site).map(toJob)
}

/** Active jobs for an event, which must finish before the event can be deleted. */
export function activeJobsForEvent(db: Db, type: string, id: string): Job[] {
  return db.prepare(`SELECT * FROM jobs WHERE json_extract(params_json, '$.event_type') = ? AND json_extract(params_json, '$.event_id') = ?
    AND status IN ('queued', 'running', 'cancelling') ORDER BY id`).all(type, id).map(toJob)
}

export function reportProgress(db: Db, id: number, stage: string, done: number, total: number): void {
  db.prepare('UPDATE jobs SET stage = ?, done = ?, total = ?, heartbeat_at = ? WHERE id = ?').run(stage, done, total, Date.now(), id)
}

/**
 * Show the job is alive. `stop` if it has been asked to stop, `lost` if it was given up or another
 * worker has it now. A job queued again by mistake, as after the computer slept, is taken back.
 * `attempt` is the job's `attempts` when it was claimed, which tells this run from a later one.
 */
export function heartbeat(db: Db, id: number, attempt: number): 'running' | 'stop' | 'lost' {
  const row = db.prepare(`UPDATE jobs SET heartbeat_at = ?, status = CASE status WHEN 'queued' THEN 'running' ELSE status END
    WHERE id = ? AND attempts = ? AND status IN ('queued', 'running', 'cancelling', 'cancelled') RETURNING status`).get(Date.now(), id, attempt)
  return !row ? 'lost' : row.status === 'running' ? 'running' : 'stop'
}

export function finishJob(db: Db, id: number, status: 'done' | 'failed' | 'cancelled', detail: { error?: string; result?: object } = {}): void {
  db.prepare('UPDATE jobs SET status = ?, error = ?, result_json = ?, stage = NULL, finished_at = ? WHERE id = ?')
    .run(status, detail.error ?? null, detail.result ? JSON.stringify(detail.result) : null, Date.now(), id)
}

/** The worker is stopping: put its job back, without counting this as a failed attempt. */
export function releaseJob(db: Db, id: number): void {
  db.prepare("UPDATE jobs SET status = 'queued', attempts = attempts - 1 WHERE id = ? AND status = 'running'").run(id)
}

/** A queued job is cancelled at once. A running one is asked to stop. Finished jobs are left alone. */
export function cancelJob(db: Db, id: number): Job | null {
  db.prepare("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'queued'").run(Date.now(), id)
  db.prepare("UPDATE jobs SET status = 'cancelling' WHERE id = ? AND status = 'running'").run(id)
  return getJob(db, id)
}

/**
 * Queue jobs again whose worker died. A job that keeps losing its worker is given up. `mine` are the
 * jobs this process is running: they are alive, however old their heartbeat is after the computer slept.
 */
export function recoverStaleJobs(db: Db, now = Date.now(), mine: Iterable<number> = []): void {
  const before = now - STALE_AFTER_MS
  const others = 'id NOT IN (SELECT value FROM json_each(?))'
  const ids = JSON.stringify([...mine])
  db.prepare(`UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE status = 'cancelling' AND heartbeat_at < ? AND ${others}`).run(now, before, ids)
  db.prepare(`UPDATE jobs SET status = 'failed', finished_at = ?, error = 'The worker stopped responding ' || attempts || ' times'
    WHERE status = 'running' AND heartbeat_at < ? AND attempts >= ? AND ${others}`).run(now, before, MAX_ATTEMPTS, ids)
  db.prepare(`UPDATE jobs SET status = 'queued' WHERE status = 'running' AND heartbeat_at < ? AND ${others}`).run(before, ids)
}
