/**
 * Callbacks: addresses told when a job ends, by a POST of the job as JSON. The worker sends them,
 * and tries again later if the address doesn't answer with a 2xx. Only hosts in CALLBACK_HOSTS
 * can be called, so the API can't be used to reach other machines on its network.
 */
import { createHmac } from 'node:crypto'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import type { Db } from '../db.ts'
import { getJob, type Job } from './queue.ts'

export const MAX_CALLBACK_ATTEMPTS = 5
const TIMEOUT_MS = 10_000
const FIRST_RETRY_MS = 5_000

const seconds = (ms: number | null) => (ms === null ? undefined : Math.floor(ms / 1000))

/** Why this address can't be called back, or null if it can. */
export function callbackProblem(url: string, hosts: readonly string[]): string | null {
  let u: URL
  try { u = new URL(url) } catch { return '"callback" is not an address.' }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '"callback" must be an http or https address.'
  if (u.username || u.password) return '"callback" can’t have a user name or password in it.'
  if (!hosts.includes(u.hostname)) return `"callback" can only go to ${hosts.join(', ')}. Add the host to CALLBACK_HOSTS to allow it.`
  return null
}

export function addCallback(db: Db, jobId: number, url: string, base: string): void {
  db.prepare('INSERT OR IGNORE INTO job_callbacks (job_id, url, base) VALUES (?, ?, ?)').run(jobId, url, base)
}

export function callbacksOf(db: Db, jobId: number): NonNullable<Api.Job['callbacks']> {
  return db.prepare('SELECT url, attempts, delivered_at, error FROM job_callbacks WHERE job_id = ? ORDER BY url').all(jobId).map((r) => ({
    url: String(r.url),
    status: r.delivered_at !== null ? 'delivered' as const : Number(r.attempts) >= MAX_CALLBACK_ATTEMPTS ? 'failed' as const : 'waiting' as const,
    delivered_at: seconds(r.delivered_at as number | null),
    error: (r.error as string | null) ?? undefined
  }))
}

/** A job as the API shows it. */
export function presentJob(base: string, j: Job, db?: Db): Api.Job {
  const callbacks = db ? callbacksOf(db, j.id) : []
  return {
    '@id': `${base}/job/${j.id}`,
    id: j.id,
    kind: j.kind,
    status: j.status,
    params: j.params,
    progress: j.stage ? { stage: j.stage, done: j.done, total: j.total } : undefined,
    result: j.result ?? undefined,
    error: j.error ?? undefined,
    callbacks: callbacks.length ? callbacks : undefined,
    created_at: seconds(j.createdAt)!,
    started_at: seconds(j.startedAt),
    finished_at: seconds(j.finishedAt)
  }
}

export interface DeliverOptions {
  /** Signs each body: `X-Chess-Audit-Signature: sha256=<HMAC-SHA256 of the body, hex>`. */
  secret?: string
  fetchImpl?: typeof fetch
  now?: number
}

/** Send every callback whose job has ended and that is due. Returns how many were delivered. */
export async function deliverCallbacks(db: Db, options: DeliverOptions = {}): Promise<number> {
  const now = options.now ?? Date.now()
  const due = db.prepare(`SELECT c.job_id, c.url, c.base, c.attempts FROM job_callbacks c JOIN jobs j ON j.id = c.job_id
    WHERE c.delivered_at IS NULL AND c.attempts < ? AND c.next_try_at <= ? AND j.status IN ('done', 'failed', 'cancelled') ORDER BY c.job_id`)
    .all(MAX_CALLBACK_ATTEMPTS, now)
  let delivered = 0
  for (const c of due) {
    const job = getJob(db, Number(c.job_id))
    if (!job) continue
    const body = JSON.stringify(presentJob(String(c.base), job))
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': 'chess-audit-api', 'X-Chess-Audit-Event': `job.${job.status}` }
    if (options.secret) headers['X-Chess-Audit-Signature'] = `sha256=${createHmac('sha256', options.secret).update(body).digest('hex')}`
    let error: string | null = null
    try {
      // Redirects aren't followed: they could lead to a host that isn't allowed.
      const res = await (options.fetchImpl ?? fetch)(String(c.url), { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
      await res.body?.cancel()
      if (res.status < 200 || res.status >= 300) error = `The address answered ${res.status}.`
    } catch (e) {
      error = `The address could not be reached: ${e instanceof Error ? e.message : e}`
    }
    const attempts = Number(c.attempts) + 1
    if (error === null) {
      db.prepare('UPDATE job_callbacks SET attempts = ?, delivered_at = ?, error = NULL WHERE job_id = ? AND url = ?').run(attempts, Date.now(), c.job_id, c.url)
      delivered++
    } else {
      db.prepare('UPDATE job_callbacks SET attempts = ?, next_try_at = ?, error = ? WHERE job_id = ? AND url = ?')
        .run(attempts, Date.now() + FIRST_RETRY_MS * 2 ** (attempts - 1), error, c.job_id, c.url)
    }
  }
  return delivered
}
