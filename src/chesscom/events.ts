/**
 * Chess.com live tournaments and live team matches, downloaded as a whole: the event, its standings,
 * and every finished game in it. Games are stored once, shared with any downloaded player who played them.
 * Daily tournaments and daily team matches aren't supported.
 */
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { transaction, type Db } from '../db.ts'
import { ORPHAN, storeGame } from '../games/store.ts'
import { PubApiError, type PubApiClient } from './client.ts'
import { normalizeGame } from './game.ts'
import type { FinishedGame, LiveMatch, MatchBoard, MatchPlayer, MatchTeam, RegistrationPlayer, Tournament, TournamentRound, TournamentRoundGroup } from './types.ts'

export const EVENT_TYPES = ['tournament', 'live-match'] as const
export type EventType = (typeof EVENT_TYPES)[number]

/** What is stored in `events.info_json`: the event as shown, without what is counted when it is read. */
export type EventInfo = Omit<Api.Event, '@id' | 'games' | 'analysed' | 'synced_at'>

export interface EventSyncOptions {
  /** Download a finished event again. */
  full?: boolean
  onProgress?: (done: number, total: number) => void
  shouldStop?: () => boolean
}

export interface EventSyncSummary {
  pages_fetched: number
  games_stored: number
}

export const EVENT_NAME: Record<EventType, string> = { tournament: 'tournament', 'live-match': 'live team match' }

export function eventPath(type: EventType, id: string): string {
  const safe = encodeURIComponent(id)
  return type === 'tournament' ? `/tournament/${safe}` : `/match/live/${safe}`
}

/** A game with both results and an end: one still being played has neither. */
function finished(g: unknown): g is FinishedGame {
  const game = g as Partial<FinishedGame>
  return typeof game.white === 'object' && typeof game.black === 'object' && Boolean(game.end_time) &&
    Boolean(game.white?.result) && Boolean(game.black?.result) && Boolean(game.pgn)
}

const opt = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined || (v as unknown) === '' ? undefined : v)

function tournamentInfo(id: string, t: Tournament): EventInfo {
  return {
    type: 'tournament', id, name: t.name, url: t.url, status: t.status,
    time_class: t.settings?.time_class, time_control: opt(t.settings?.time_control), rules: t.settings?.rules, rated: t.settings?.is_rated,
    start_time: opt(t.start_time), end_time: opt(t.finish_time), description: opt(t.description),
    players: (t.players ?? []).map((p) => ({ username: p.username, status: p.status })),
    rounds: []
  }
}

function team(t: MatchTeam<MatchPlayer | RegistrationPlayer>): NonNullable<Api.Event['teams']>[number] {
  return {
    name: t.name, url: opt(t.url), score: t.score, result: opt(t.result),
    players: t.players.map((p) => ({
      username: p.username,
      rating: 'rating' in p ? opt(p.rating) : undefined,
      played_as_white: 'played_as_white' in p ? opt(p.played_as_white) : undefined,
      played_as_black: 'played_as_black' in p ? opt(p.played_as_black) : undefined
    }))
  }
}

function matchInfo(id: string, m: LiveMatch): EventInfo {
  const s = m.settings
  const timeControl = s.time_increment ? `${s.time_control}+${s.time_increment}` : String(s.time_control)
  return {
    type: 'live-match', id, name: m.name, url: m.url, status: m.status,
    time_class: s.time_class, time_control: opt(timeControl), rules: s.rules,
    start_time: opt(m.start_time), end_time: opt(m.end_time),
    boards: m.boards,
    teams: [team(m.teams.team1), team(m.teams.team2)]
  }
}

export async function syncEvent(db: Db, client: PubApiClient, type: EventType, id: string, options: EventSyncOptions = {}): Promise<EventSyncSummary> {
  const known = db.prepare('SELECT status, synced_at FROM events WHERE type = ? AND id = ?').get(type, id)
  const summary: EventSyncSummary = { pages_fetched: 0, games_stored: 0 }
  // A finished event doesn't change.
  if (known?.status === 'finished' && known.synced_at !== null && !options.full) return summary

  const path = eventPath(type, id)
  let main: Tournament | LiveMatch
  try {
    main = await client.get(path)
  } catch (error) {
    if (error instanceof PubApiError && error.status === 404) throw new Error(`Chess.com has no ${EVENT_NAME[type]} "${id}"`)
    throw error
  }
  summary.pages_fetched++
  if (type === 'tournament' && (main as Tournament).settings?.time_class === 'daily') throw new Error(`"${id}" is a daily tournament. Daily games aren't supported.`)
  const info = type === 'tournament' ? tournamentInfo(id, main as Tournament) : matchInfo(id, main as LiveMatch)
  const save = (synced: boolean) => db.prepare(`
    INSERT INTO events (type, id, name, url, status, info_json, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (type, id) DO UPDATE SET name = excluded.name, url = excluded.url, status = excluded.status,
      info_json = excluded.info_json, synced_at = excluded.synced_at`)
    .run(type, id, info.name, info.url, info.status, JSON.stringify(info), synced ? Date.now() : null)
  // Its games need the event to be there. One downloaded before stays as it was until this download
  // is complete, or a new "finished" would stop the next one from getting the rest.
  const before = known !== undefined && known.synced_at !== null
  if (!before) save(false)

  const linkGame = db.prepare(`INSERT INTO event_games (type, event_id, game_id, round, grp, board) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET round = excluded.round, grp = excluded.grp, board = excluded.board`)
  const store = (games: unknown[], where: { round?: number; group?: number; board?: number }) => transaction(db, () => {
    for (const g of games.filter(finished).filter((g) => g.time_class !== 'daily')) {
      const gameId = storeGame(db, 'chesscom', null, normalizeGame(g))
      linkGame.run(type, id, gameId, where.round ?? null, where.group ?? null, where.board ?? null)
      summary.games_stored++
    }
  })

  if (type === 'tournament') {
    const rounds = (main as Tournament).rounds ?? []
    let done = 0
    let total = rounds.length
    options.onProgress?.(done, total)
    for (const [r, roundUrl] of rounds.entries()) {
      if (options.shouldStop?.()) break
      const round = await client.get<TournamentRound>(roundUrl)
      summary.pages_fetched++
      total += round.groups.length
      options.onProgress?.(++done, total)
      const groups: NonNullable<EventInfo['rounds']>[number]['groups'] = []
      for (const [g, groupUrl] of round.groups.entries()) {
        if (options.shouldStop?.()) break
        const group = await client.get<TournamentRoundGroup>(groupUrl)
        summary.pages_fetched++
        store(group.games, { round: r + 1, group: g + 1 })
        groups.push({
          group: g + 1,
          players: group.players.map((p) => ({ username: p.username, points: p.points, tie_break: opt(p.tie_break), advancing: p.is_advancing }))
        })
        options.onProgress?.(++done, total)
      }
      info.rounds!.push({ round: r + 1, groups })
    }
  } else {
    const boards = (main as LiveMatch).boards ?? 0
    options.onProgress?.(0, boards)
    // A match still in registration has no boards to read yet.
    for (let b = 1; b <= boards && main.status !== 'registration'; b++) {
      if (options.shouldStop?.()) break
      const board = await client.get<MatchBoard>(`${path}/${b}`)
      summary.pages_fetched++
      store(board.games, { board: b })
      options.onProgress?.(b, boards)
    }
  }

  const stopped = options.shouldStop?.() ?? false
  if (!stopped || !before) save(!stopped)
  return summary
}

/** Remove an event and the games no downloaded player or other event has. */
export function deleteEvent(db: Db, type: EventType, id: string): { games_deleted: number } {
  const ids = db.prepare('SELECT game_id FROM event_games WHERE type = ? AND event_id = ?').all(type, id).map((r) => String(r.game_id))
  db.prepare('DELETE FROM events WHERE type = ? AND id = ?').run(type, id)
  const orphan = db.prepare(`DELETE FROM games WHERE id = ? AND ${ORPHAN}`)
  let deleted = 0
  for (const gameId of ids) deleted += Number(orphan.run(gameId).changes)
  db.prepare("DELETE FROM jobs WHERE json_extract(params_json, '$.event_type') = ? AND json_extract(params_json, '$.event_id') = ? AND status NOT IN ('queued', 'running', 'cancelling')").run(type, id)
  return { games_deleted: deleted }
}
