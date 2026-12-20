/**
 * API keys and rate limits. Keys are made with `npm run keys`; only their SHA-256 is stored.
 * Limits are counted in memory, per key, or per address for requests without one.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'

export interface ApiKey {
  id: number
  name: string
  prefix: string
  canWrite: boolean
  createdAt: number
  lastUsedAt: number | null
  revokedAt: number | null
}

const hash = (key: string) => createHash('sha256').update(key).digest('hex')
const toKey = (r: Record<string, unknown>): ApiKey => ({
  id: Number(r.id), name: String(r.name), prefix: String(r.prefix), canWrite: r.can_write === 1,
  createdAt: Number(r.created_at), lastUsedAt: r.last_used_at as number | null, revokedAt: r.revoked_at as number | null
})

/** A new key. The key itself is returned once and not kept. */
export function createKey(db: Db, name: string, canWrite: boolean): { key: string; record: ApiKey } {
  const key = `ca_${randomBytes(24).toString('base64url')}`
  const row = db.prepare('INSERT INTO api_keys (name, prefix, hash, can_write, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *')
    .get(name, key.slice(0, 10), hash(key), Number(canWrite), Date.now())!
  return { key, record: toKey(row) }
}

export const listKeys = (db: Db): ApiKey[] => db.prepare('SELECT * FROM api_keys ORDER BY id').all().map(toKey)

export function revokeKey(db: Db, id: number): boolean {
  return db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id).changes > 0
}

export const hasKeys = (db: Db) => db.prepare('SELECT 1 FROM api_keys WHERE revoked_at IS NULL LIMIT 1').get() !== undefined

/** The key's record, or null if it isn't a live key. Notes when it was last used, at most once a minute. */
export function checkKey(db: Db, key: string): ApiKey | null {
  const row = db.prepare('SELECT * FROM api_keys WHERE hash = ? AND revoked_at IS NULL').get(hash(key))
  if (!row) return null
  const found = toKey(row)
  if (!found.lastUsedAt || Date.now() - found.lastUsedAt > 60_000) db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(Date.now(), found.id)
  return found
}

export type LimitName = 'requests' | 'searches' | 'jobs'
const WINDOW_MS: Record<LimitName, number> = { requests: 60_000, searches: 60_000, jobs: 3_600_000 }

/** Fixed windows: simple, and good enough to stop one client using up the engine. */
export class RateLimiter {
  private readonly limits: Record<LimitName, number>
  private readonly windows = new Map<string, { start: number; count: number }>()

  constructor(limits: Record<LimitName, number>) {
    this.limits = limits
  }

  /** Count one use. Returns what to put in the RateLimit headers, and whether it is allowed. */
  take(who: string, name: LimitName, now = Date.now()): { allowed: boolean; limit: number; remaining: number; resetSeconds: number } {
    const limit = this.limits[name]
    if (!limit) return { allowed: true, limit: 0, remaining: 0, resetSeconds: 0 }
    const id = `${name}|${who}`
    let w = this.windows.get(id)
    if (!w || now - w.start >= WINDOW_MS[name]) {
      w = { start: now, count: 0 }
      this.windows.set(id, w)
      if (this.windows.size > 10_000) this.sweep(now)
    }
    const allowed = w.count < limit
    if (allowed) w.count++
    return { allowed, limit, remaining: Math.max(0, limit - w.count), resetSeconds: Math.ceil((w.start + WINDOW_MS[name] - now) / 1000) }
  }

  private sweep(now: number) {
    for (const [id, w] of this.windows) if (now - w.start >= WINDOW_MS.jobs) this.windows.delete(id)
  }
}
