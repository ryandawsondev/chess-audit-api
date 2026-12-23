import { transaction, type Db } from '../db.ts'
import { storeGame } from '../games/store.ts'
import { PubApiError, type PubApiClient } from './client.ts'
import { normalizeGame } from './game.ts'
import type { FinishedGame, GameArchives, GameList, PlayerProfile, PlayerStats } from './types.ts'

export interface SyncOptions {
  /** Check every month again, not just recent ones. Past months rarely change. */
  full?: boolean
  /** Only fetch months from this one on, e.g. "2024-01". */
  since?: string
  /** Only fetch months up to this one. */
  until?: string
  /** Only the profile and stats, no games. */
  profileOnly?: boolean
  onProgress?: (done: number, total: number) => void
  /** Checked between months. Months already stored are kept. */
  shouldStop?: () => boolean
}

export interface SyncSummary {
  months_fetched: number
  months_unchanged: number
  games_stored: number
}

/** A month's archive is settled once it was fetched at least a day after the month ended. */
const SETTLE_MS = 24 * 60 * 60 * 1000

/** Daily games aren't supported, so their ratings and records (chess_daily, chess960_daily) are left out. */
export const withoutDaily = (stats: PlayerStats): PlayerStats =>
  Object.fromEntries(Object.entries(stats).filter(([key]) => !key.endsWith('_daily'))) as PlayerStats

export async function syncPlayer(db: Db, client: PubApiClient, rawUsername: string, options: SyncOptions = {}): Promise<SyncSummary> {
  const username = rawUsername.trim().toLowerCase()

  let profile: PlayerProfile
  try {
    profile = await client.get<PlayerProfile>(`/player/${encodeURIComponent(username)}`)
  } catch (error) {
    if (error instanceof PubApiError && error.status === 404) throw new Error(`Chess.com has no player called "${rawUsername}"`)
    throw error
  }
  const stats = withoutDaily(await client.get<PlayerStats>(`/player/${encodeURIComponent(username)}/stats`))

  db.prepare(`
    INSERT INTO players (site, username, player_id, profile_json, stats_json)
    VALUES ('chesscom', ?, ?, ?, ?)
    ON CONFLICT (site, username) DO UPDATE SET
      player_id = excluded.player_id, profile_json = excluded.profile_json, stats_json = excluded.stats_json
  `).run(username, profile.player_id, JSON.stringify(profile), JSON.stringify(stats))

  if (options.profileOnly) return { months_fetched: 0, months_unchanged: 0, games_stored: 0 }

  const { archives } = await client.get<GameArchives>(`/player/${encodeURIComponent(username)}/games/archives`)
  const known = new Map<string, { etag: string | null; fetched_at: number | null }>()
  for (const row of db.prepare('SELECT year, month, etag, fetched_at FROM archives WHERE username = ?').all(username)) {
    known.set(`${row.year}-${row.month}`, { etag: row.etag as string | null, fetched_at: row.fetched_at as number | null })
  }

  const months = archives
    .map((url) => {
      const [year, month] = url.split('/').slice(-2).map(Number)
      return { url, year, month }
    })
    .filter((m) => {
      const month = `${m.year}-${String(m.month).padStart(2, '0')}`
      return (!options.since || month >= options.since) && (!options.until || month <= options.until)
    })

  const plan = months.map((m) => {
    const prev = known.get(`${m.year}-${m.month}`)
    const monthEnd = Date.UTC(m.year, m.month, 1) // first moment of the next month
    const settled = prev?.fetched_at != null && prev.fetched_at > monthEnd + SETTLE_MS
    return { ...m, etag: prev?.etag ?? null, skip: settled && !options.full }
  })
  const todo = plan.filter((m) => !m.skip)
  options.onProgress?.(0, todo.length)

  let monthsFetched = 0
  let monthsUnchanged = 0
  let gamesStored = 0

  for (const [index, m] of todo.entries()) {
    if (options.shouldStop?.()) break
    const result = await client.getConditional<GameList<FinishedGame>>(m.url, m.etag)
    const now = Date.now()
    if (result.notModified) {
      db.prepare('UPDATE archives SET fetched_at = ?, etag = ? WHERE username = ? AND year = ? AND month = ?')
        .run(now, result.etag, username, m.year, m.month)
      monthsUnchanged++
    } else {
      const games = result.data.games.filter((g) => g.time_class !== 'daily').map(normalizeGame)
      transaction(db, () => {
        for (const game of games) storeGame(db, 'chesscom', username, game)
        db.prepare(`
          INSERT INTO archives (username, year, month, etag, game_count, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (username, year, month) DO UPDATE SET
            etag = excluded.etag, game_count = excluded.game_count, fetched_at = excluded.fetched_at
        `).run(username, m.year, m.month, result.etag, games.length, now)
      })
      monthsFetched++
      gamesStored += games.length
    }
    options.onProgress?.(index + 1, todo.length)
  }

  if (!options.shouldStop?.()) db.prepare("UPDATE players SET synced_at = ? WHERE site = 'chesscom' AND username = ?").run(Date.now(), username)
  return { months_fetched: monthsFetched, months_unchanged: monthsUnchanged, games_stored: gamesStored }
}
