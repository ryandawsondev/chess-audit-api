/**
 * Downloading a Lichess player and their games (https://lichess.org/api#tag/Games/operation/apiGamesUser).
 * Games come as one stream, oldest first, so a download cut short carries on from the last game stored.
 * Results are turned into Chess.com's codes, so games read the same whichever site they came from.
 */
import { transaction, type Db } from '../db.ts'
import { parsePgn, parseTimeControl, timeSpent } from '../chesscom/pgn.ts'
import { storeGame, type Colour, type NormalizedGame } from '../games/store.ts'
import { LichessError, lichessGetJson, lichessHeaders, withLichessTurn } from './http.ts'

const SITE = 'https://lichess.org'
/** A stream that sends nothing for this long has stalled. */
const IDLE_MS = 60_000
const BATCH = 200

export interface LichessUser {
  id: string
  username: string
  title?: string
  createdAt?: number
  seenAt?: number
  url?: string
  disabled?: boolean
  tosViolation?: boolean
  profile?: { realName?: string; flag?: string; bio?: string }
  perfs?: Record<string, unknown>
  count?: { all?: number } & Record<string, number>
}

interface LichessSide {
  user?: { id: string; name: string; title?: string }
  aiLevel?: number
  rating?: number
  ratingDiff?: number
}

export interface LichessGame {
  id: string
  rated?: boolean
  variant: string
  speed: string
  createdAt: number
  lastMoveAt: number
  status: string
  players: { white: LichessSide; black: LichessSide }
  winner?: Colour
  opening?: { eco: string; name: string }
  initialFen?: string
  lastFen?: string
  clock?: { initial: number; increment: number }
  tournament?: string
  swiss?: string
  pgn?: string
}

/** Lichess's speeds, as this API's time classes. Correspondence games aren't supported and are skipped. */
const TIME_CLASS: Record<string, string> = {
  ultraBullet: 'bullet', bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', classical: 'classical'
}

const TERMINATION: Record<string, string> = {
  mate: 'Checkmate', resign: 'Resignation', outoftime: 'Time forfeit', timeout: 'Opponent left the game',
  draw: 'Draw', stalemate: 'Stalemate', cheat: 'Cheat detected', variantEnd: 'Variant ending', noStart: 'Game not started',
  unknownFinish: 'Unknown'
}

/** Chess.com-style result codes for each side. Lichess has one "draw" status for agreements and claims alike. */
export function lichessResults(g: Pick<LichessGame, 'status' | 'winner'>): { white: string; black: string } {
  if (g.winner) {
    const loser = { mate: 'checkmated', resign: 'resigned', outoftime: 'timeout', timeout: 'abandoned' }[g.status] ?? 'lose'
    return g.winner === 'white' ? { white: 'win', black: loser } : { white: loser, black: 'win' }
  }
  const draw = { stalemate: 'stalemate', outoftime: 'timevsinsufficient', aborted: 'aborted', noStart: 'aborted' }[g.status] ?? 'agreed'
  return { white: draw, black: draw }
}

const nameOf = (s: LichessSide) => s.user?.name ?? (s.aiLevel ? `Lichess AI level ${s.aiLevel}` : 'Anonymous')

export function normalizeLichessGame(g: LichessGame): NormalizedGame {
  const { moves } = parsePgn(g.pgn ?? '')
  const timeControl = g.clock ? `${g.clock.initial}+${g.clock.increment}` : '-'
  const spent = timeSpent(moves, parseTimeControl(timeControl.replace(/\+0$/, '')))
  const results = lichessResults(g)
  const side = (c: Colour) => {
    const s = g.players[c]
    return { username: nameOf(s), rating: s.rating === undefined ? null : s.rating + (s.ratingDiff ?? 0), result: results[c], accuracy: null }
  }
  return {
    id: g.id,
    url: `${SITE}/${g.id}`,
    endTime: Math.floor(g.lastMoveAt / 1000),
    timeControl,
    timeClass: TIME_CLASS[g.speed] ?? g.speed,
    rules: g.variant === 'standard' || g.variant === 'fromPosition' ? 'chess' : g.variant,
    rated: g.rated ?? null,
    white: side('white'),
    black: side('black'),
    eco: g.opening?.eco ?? null,
    openingUrl: null,
    openingName: g.opening?.name ?? null,
    termination: TERMINATION[g.status] ?? g.status,
    plyCount: moves.length,
    initialFen: g.initialFen ?? null,
    finalFen: g.lastFen ?? null,
    tournament: g.tournament ? `${SITE}/tournament/${g.tournament}` : g.swiss ? `${SITE}/swiss/${g.swiss}` : null,
    match: null,
    pgn: g.pgn ?? '',
    moves: moves.map((m, i) => ({ ...m, spentMs: spent[i] }))
  }
}

export interface LichessSyncOptions {
  full?: boolean
  /** Months, such as 2026-01, both included. */
  since?: string
  until?: string
  /** Only the profile and stats, no games. */
  profileOnly?: boolean
  onProgress?: (done: number, total: number) => void
  shouldStop?: () => boolean
  fetchImpl?: typeof fetch
  /** Base address, for tests. */
  baseUrl?: string
}

/** Correspondence games aren't supported, so their ratings are left out. */
function withoutCorrespondence(perfs: Record<string, unknown>): Record<string, unknown> {
  const { correspondence: _, ...rest } = perfs
  return rest
}

export async function syncLichessPlayer(db: Db, rawUsername: string, options: LichessSyncOptions = {}): Promise<{ games_stored: number }> {
  const username = rawUsername.trim().toLowerCase()
  const base = options.baseUrl ?? SITE
  let user: LichessUser
  try {
    user = await lichessGetJson<LichessUser>(db, `${base}/api/user/${encodeURIComponent(username)}`, { auth: true, maxWaitMs: 120_000, fetchImpl: options.fetchImpl })
  } catch (error) {
    if (error instanceof LichessError && error.status === 404) throw new Error(`Lichess has no player called "${rawUsername}"`)
    throw error
  }
  if (user.disabled) throw new Error(`The Lichess account "${rawUsername}" is closed`)
  const { perfs, count, ...profile } = user
  db.prepare(`
    INSERT INTO players (site, username, player_id, profile_json, stats_json) VALUES ('lichess', ?, NULL, ?, ?)
    ON CONFLICT (site, username) DO UPDATE SET profile_json = excluded.profile_json, stats_json = excluded.stats_json`)
    .run(username, JSON.stringify(profile), JSON.stringify({ perfs: withoutCorrespondence(perfs ?? {}), count: count ?? {} }))

  if (options.profileOnly) return { games_stored: 0 }

  // Carry on where the last download got to, unless asked to start again or for games it doesn't cover.
  const until = options.until ? Date.UTC(Number(options.until.slice(0, 4)), Number(options.until.slice(5, 7))) - 1 : null
  const sinceMonth = options.since ? Date.UTC(Number(options.since.slice(0, 4)), Number(options.since.slice(5, 7)) - 1) : 0
  const kept = db.prepare('SELECT from_ms, to_ms FROM lichess_downloads WHERE username = ?').get(username) as { from_ms: number; to_ms: number } | undefined
  const carriesOn = !options.full && kept !== undefined && sinceMonth >= kept.from_ms && sinceMonth <= kept.to_ms
  const since = carriesOn ? kept.to_ms : sinceMonth
  /** Games up to `to` are stored: what this download covers, joined to what the last one did where they meet. */
  const covered = (to: number) => {
    const joins = kept !== undefined && since <= kept.to_ms && to >= kept.from_ms
    db.prepare('INSERT OR REPLACE INTO lichess_downloads (username, from_ms, to_ms) VALUES (?, ?, ?)')
      .run(username, joins ? Math.min(since, kept.from_ms) : since, joins ? Math.max(to, kept.to_ms) : to)
  }
  const already = Number(db.prepare("SELECT COUNT(*) AS n FROM player_games WHERE site = 'lichess' AND username = ?").get(username)!.n)
  const total = Math.max(0, (count?.all ?? 0) - (carriesOn ? already : 0))
  const query = new URLSearchParams({ since: String(since), sort: 'dateAsc', pgnInJson: 'true', clocks: 'true', opening: 'true', finished: 'true', moves: 'true', tags: 'true', evals: 'false', lastFen: 'true', ...(until === null ? {} : { until: String(until) }) })

  let stored = 0
  let newest = since
  // Everything asked for may be stored already.
  if (until === null || since <= until) await withLichessTurn(db, 120_000, async (turn) => {
    const controller = new AbortController()
    let idle = setTimeout(() => controller.abort(), IDLE_MS)
    let res: Response
    try {
      res = await (options.fetchImpl ?? fetch)(`${base}/api/games/user/${encodeURIComponent(username)}?${query}`, {
        headers: lichessHeaders({ auth: true, accept: 'application/x-ndjson' }), signal: controller.signal
      })
    } catch {
      clearTimeout(idle)
      throw new LichessError('Lichess could not be reached.', null)
    }
    if (res.status === 429) turn.rateLimited()
    if (!res.ok || !res.body) {
      clearTimeout(idle)
      throw new LichessError(`Lichess replied with HTTP ${res.status}.`, res.status)
    }
    let batch: NormalizedGame[] = []
    const flush = () => {
      transaction(db, () => {
        for (const g of batch) {
          storeGame(db, 'lichess', username, g)
          newest = Math.max(newest, g.endTime * 1000)
        }
        covered(newest)
      })
      stored += batch.length
      batch = []
      options.onProgress?.(Math.min(stored, total), Math.max(total, stored))
    }
    const take = (line: string) => {
      if (!line.trim()) return
      const game = JSON.parse(line) as LichessGame
      if (game.status === 'aborted' || game.status === 'noStart' || game.speed === 'correspondence') return
      batch.push(normalizeLichessGame(game))
      if (batch.length >= BATCH) flush()
    }
    const decoder = new TextDecoder()
    let buffered = ''
    try {
      options.onProgress?.(0, total)
      for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
        clearTimeout(idle)
        idle = setTimeout(() => controller.abort(), IDLE_MS)
        buffered += decoder.decode(chunk, { stream: true })
        const lines = buffered.split('\n')
        buffered = lines.pop()!
        for (const line of lines) take(line)
        if (options.shouldStop?.()) break
      }
      if (!options.shouldStop?.()) take(buffered + decoder.decode())
      if (batch.length) flush()
    } catch (error) {
      try {
        if (batch.length) flush() // keep what arrived; the next download carries on after it
      } catch { /* the first error says what went wrong */ }
      if (controller.signal.aborted) throw new LichessError('The download from Lichess stalled.', null)
      throw error
    } finally {
      clearTimeout(idle)
      controller.abort()
    }
  })
  if (!options.shouldStop?.()) db.prepare("UPDATE players SET synced_at = ? WHERE site = 'lichess' AND username = ?").run(Date.now(), username)
  return { games_stored: stored }
}
