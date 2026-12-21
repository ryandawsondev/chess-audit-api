/** What each kind of job does, and how its ending is recorded. */
import type { PubApiClient } from '../chesscom/client.ts'
import { syncEvent } from '../chesscom/events.ts'
import { syncGroup } from '../chesscom/groups.ts'
import { syncPlayer } from '../chesscom/sync.ts'
import type { Db } from '../db.ts'
import { analyseGames, evaluatePositions } from '../engine/analyse.ts'
import { syncLichessPlayer } from '../lichess/games.ts'
import { finishJob, heartbeat, releaseJob, reportProgress, type Job, type JobParams } from './queue.ts'

export interface JobContext {
  db: Db
  lichess: Db | null
  client: PubApiClient
  enginePath: string | null
  engines: number
  /** The worker is shutting down. */
  stopping: () => boolean
  tablebase?: boolean
  /** Replaced in tests. */
  fetchImpl?: typeof fetch
  lichessBaseUrl?: string
}

const HEARTBEAT_MS = 1000

/** One game, or whichever of the player's (or event's) most recent standard games aren't analysed yet. Newest first. */
export function gamesToAnalyse(db: Db, params: JobParams): string[] {
  if (params.game_id) return [params.game_id]
  // A deeper analysis goes over analysed games again.
  const todo = params.nodes ? '1' : 'analysed_at IS NULL'
  if (params.event_id) {
    return db.prepare(`
      SELECT id FROM (
        SELECT g.id, g.analysed_at, g.end_time FROM event_games eg JOIN games g ON g.id = eg.game_id
        WHERE eg.type = ? AND eg.event_id = ? AND g.rules = 'chess' AND g.ply_count > 0
        ORDER BY g.end_time DESC, g.id DESC LIMIT ?
      ) WHERE ${todo} ORDER BY end_time DESC`)
      .all(params.event_type!, params.event_id, params.limit ?? 100).map((r) => String(r.id))
  }
  return db.prepare(`
    SELECT id FROM (
      SELECT g.id, g.analysed_at, g.end_time FROM player_games pg JOIN games g ON g.id = pg.game_id
      WHERE pg.site = ?4 AND pg.username = ?1 AND pg.rules = 'chess' AND g.ply_count > 0 AND (?2 IS NULL OR pg.time_class = ?2)
      ORDER BY pg.end_time DESC, pg.game_id DESC LIMIT ?3
    ) WHERE ${todo} ORDER BY end_time DESC`)
    .all(params.username ?? null, params.time_class ?? null, params.limit ?? 100, params.site ?? 'chesscom').map((r) => String(r.id))
}

export const batchPositions = (db: Db, jobId: number): string[] =>
  db.prepare('SELECT fen FROM job_positions WHERE job_id = ? ORDER BY idx').all(jobId).map((r) => String(r.fen))

async function run(ctx: JobContext, job: Job, shouldStop: () => boolean, onProgress: (stage: string, done: number, total: number) => void): Promise<object> {
  const { db } = ctx
  const engine = { enginePath: ctx.enginePath, engines: ctx.engines, shouldStop, onProgress, tablebase: ctx.tablebase, nodes: job.params.nodes }
  if (job.kind === 'evaluate') return evaluatePositions(db, ctx.lichess, batchPositions(db, job.id), engine)
  if (job.kind === 'analysis') return analyseGames(db, ctx.lichess, gamesToAnalyse(db, job.params), engine)
  if (job.params.group_id) {
    onProgress('downloading', 0, 1)
    return syncGroup(db, ctx.client, job.params.group_type!, job.params.group_id, { members: job.params.members, limit: job.params.limit, since: job.params.since })
  }
  if (job.params.event_id) {
    return syncEvent(db, ctx.client, job.params.event_type!, job.params.event_id, { full: job.params.full, shouldStop, onProgress: (d, t) => onProgress('downloading', d, t) })
  }
  const sync = { full: job.params.full, since: job.params.since, shouldStop, onProgress: (d: number, t: number) => onProgress('downloading', d, t) }
  if (job.params.site === 'lichess') return syncLichessPlayer(db, job.params.username!, { ...sync, fetchImpl: ctx.fetchImpl, baseUrl: ctx.lichessBaseUrl })
  return syncPlayer(db, ctx.client, job.params.username!, sync)
}

export async function runJob(ctx: JobContext, job: Job): Promise<void> {
  const { db } = ctx
  let cancelled = false
  const timer = setInterval(() => { if (!heartbeat(db, job.id)) cancelled = true }, HEARTBEAT_MS)
  const shouldStop = () => cancelled || ctx.stopping()
  let last = 0
  const onProgress = (stage: string, done: number, total: number) => {
    if (done < total && Date.now() - last < 500) return
    last = Date.now()
    reportProgress(db, job.id, stage, done, total)
  }
  try {
    const result = await run(ctx, job, shouldStop, onProgress)
    if (cancelled || !heartbeat(db, job.id)) finishJob(db, job.id, 'cancelled')
    else if (ctx.stopping()) releaseJob(db, job.id)
    else finishJob(db, job.id, 'done', { result })
  } catch (error) {
    finishJob(db, job.id, 'failed', { error: error instanceof Error ? error.message : String(error) })
  } finally {
    clearInterval(timer)
  }
}
