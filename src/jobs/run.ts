/** What each kind of job does, and how its ending is recorded. */
import type { PubApiClient } from '../chesscom/client.ts'
import { syncEvent } from '../chesscom/events.ts'
import { syncGroup } from '../chesscom/groups.ts'
import { syncPlayer } from '../chesscom/sync.ts'
import type { Db } from '../db.ts'
import { analyseGames, evaluatePositions } from '../engine/analyse.ts'
import { fenKey, positionKey } from '../engine/replay.ts'
import { buildEventFilter, buildFilter, NEWEST } from '../games/filter.ts'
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

/** One game, a list of them, or whichever of the player's (or event's) most recent standard games aren't analysed yet. Newest first. */
export function gamesToAnalyse(db: Db, params: JobParams, jobId?: number): string[] {
  if (params.game_id) return [params.game_id]
  // A deeper analysis, or one with our own searches only, goes over analysed games again.
  const todo = params.nodes || params.source ? '1' : 'analysed_at IS NULL'
  if (params.games) {
    return db.prepare(`SELECT g.id FROM job_games jg JOIN games g ON g.id = jg.game_id WHERE jg.job_id = ? AND ${todo} ORDER BY jg.idx`)
      .all(jobId!).map((r) => String(r.id))
  }
  if (params.event_id) {
    const filter = buildEventFilter({ ...params.filters, type: params.event_type!, id: params.event_id })
    return db.prepare(`
      SELECT id FROM (
        SELECT g.id, g.analysed_at, g.end_time FROM event_games eg JOIN games g ON g.id = eg.game_id
        WHERE ${filter.where} AND g.rules = 'chess' AND g.ply_count > 0
        ORDER BY g.end_time DESC, g.id DESC LIMIT $limit
      ) WHERE ${todo} ORDER BY end_time DESC`)
      .all({ ...filter.params, limit: params.limit ?? 100 }).map((r) => String(r.id))
  }
  const { fen, ...filters } = params.filters ?? {}
  const args = { ...filters, site: params.site ?? 'chesscom', username: params.username!, ...(params.time_class ? { time_class: params.time_class } : {}) }
  const filter = buildFilter(args, fen ? positionKey(fenKey(fen)) : null)
  return db.prepare(`
    SELECT id FROM (
      SELECT g.id, g.analysed_at, g.end_time FROM player_games pg JOIN games g ON g.id = pg.game_id
      WHERE ${filter.where} AND pg.rules = 'chess' AND g.ply_count > 0 ORDER BY ${NEWEST} LIMIT $limit
    ) WHERE ${todo} ORDER BY end_time DESC`)
    .all({ ...filter.params, limit: params.limit ?? 100 }).map((r) => String(r.id))
}

export const batchPositions = (db: Db, jobId: number): string[] =>
  db.prepare('SELECT fen FROM job_positions WHERE job_id = ? ORDER BY idx').all(jobId).map((r) => String(r.fen))

async function run(ctx: JobContext, job: Job, shouldStop: () => boolean, onProgress: (stage: string, done: number, total: number) => void): Promise<object> {
  const { db } = ctx
  const engine = { enginePath: ctx.enginePath, engines: ctx.engines, shouldStop, onProgress, tablebase: job.params.tablebase ?? ctx.tablebase, nodes: job.params.nodes, source: job.params.source, fromPly: job.params.from_ply, toPly: job.params.to_ply }
  if (job.kind === 'evaluate') return evaluatePositions(db, ctx.lichess, batchPositions(db, job.id), engine)
  if (job.kind === 'analysis') return analyseGames(db, ctx.lichess, gamesToAnalyse(db, job.params, job.id), engine)
  if (job.params.group_id) {
    onProgress('downloading', 0, 1)
    return syncGroup(db, ctx.client, job.params.group_type!, job.params.group_id, {
      members: job.params.members, limit: job.params.limit, offset: job.params.offset, downloaded: job.params.downloaded, since: job.params.since, until: job.params.until
    })
  }
  if (job.params.event_id) {
    return syncEvent(db, ctx.client, job.params.event_type!, job.params.event_id, { full: job.params.full, shouldStop, onProgress: (d, t) => onProgress('downloading', d, t) })
  }
  const sync = { full: job.params.full, since: job.params.since, until: job.params.until, profileOnly: job.params.profile_only, shouldStop, onProgress: (d: number, t: number) => onProgress('downloading', d, t) }
  if (job.params.site === 'lichess') return syncLichessPlayer(db, job.params.username!, { ...sync, fetchImpl: ctx.fetchImpl, baseUrl: ctx.lichessBaseUrl })
  return syncPlayer(db, ctx.client, job.params.username!, sync)
}

export async function runJob(ctx: JobContext, job: Job): Promise<void> {
  const { db } = ctx
  let state: ReturnType<typeof heartbeat> = 'running'
  const timer = setInterval(() => {
    try {
      if (state === 'running') state = heartbeat(db, job.id, job.attempts)
    } catch (error) {
      console.error(error) // the database was busy: the next one tries again
    }
  }, HEARTBEAT_MS)
  const shouldStop = () => state !== 'running' || ctx.stopping()
  let last = 0
  const onProgress = (stage: string, done: number, total: number) => {
    if (done < total && Date.now() - last < 500) return
    last = Date.now()
    reportProgress(db, job.id, stage, done, total)
  }
  try {
    const result = await run(ctx, job, shouldStop, onProgress)
    if (state === 'running') state = heartbeat(db, job.id, job.attempts)
    if (state === 'lost') return // another worker's now, or already given up
    if (state === 'stop') finishJob(db, job.id, 'cancelled')
    else if (ctx.stopping()) releaseJob(db, job.id)
    else finishJob(db, job.id, 'done', { result })
  } catch (error) {
    if (heartbeat(db, job.id, job.attempts) !== 'lost') finishJob(db, job.id, 'failed', { error: error instanceof Error ? error.message : String(error) })
  } finally {
    clearInterval(timer)
  }
}
