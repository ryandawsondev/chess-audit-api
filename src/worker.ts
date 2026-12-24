/**
 * Runs queued jobs, one download and one analysis at a time. start.ts runs it as a separate
 * process, so heavy work never slows the API down. It stops when the server goes away.
 */
import { PubApiClient } from './chesscom/client.ts'
import { CALLBACK_SECRET, chesscomUserAgent, DB_PATH, engineCount, LICHESS_DB_PATH, stockfishPath } from './config.ts'
import { openDb } from './db.ts'
import { deliverCallbacks } from './jobs/callbacks.ts'
import { claimNext, recoverStaleJobs, type JobKind } from './jobs/queue.ts'
import { runJob, type JobContext } from './jobs/run.ts'
import { openLichessDb } from './lichess/db.ts'

const db = openDb(DB_PATH)
// Don't wait for the disk after every saved evaluation. A power cut can lose the last few moments of
// work, never the order it was done in, so the job carries on from what is there.
db.exec('PRAGMA synchronous = NORMAL')
let stopping = false
const stop = () => { stopping = true }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('disconnect', stop)

const ctx: JobContext = {
  db,
  lichess: openLichessDb(LICHESS_DB_PATH),
  client: new PubApiClient({ userAgent: chesscomUserAgent(), minIntervalMs: 100 }),
  enginePath: stockfishPath(),
  engines: engineCount(),
  stopping: () => stopping
}

/** The jobs running in this process. */
const mine = new Set<number>()

async function lane(kind: JobKind[]) {
  while (!stopping) {
    recoverStaleJobs(db, Date.now(), mine)
    const job = claimNext(db, kind)
    if (job) {
      mine.add(job.id)
      await runJob(ctx, job).finally(() => mine.delete(job.id))
    } else await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
/** Tells callback addresses about jobs that have ended, however they ended. */
async function callbacks() {
  while (!stopping) {
    await deliverCallbacks(db, { secret: CALLBACK_SECRET }).catch((error) => console.error(error))
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
await Promise.all([lane(['sync']), lane(['analysis', 'evaluate']), callbacks()])
ctx.lichess?.close()
db.close()
if (process.connected) process.disconnect()
