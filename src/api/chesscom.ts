/**
 * Chess.com data read as it is asked for, not stored: daily games in progress, the events a player
 * is in, titled players, leaderboards, streamers and puzzles. Answers are kept briefly, so asking
 * again soon doesn't ask Chess.com again.
 */
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { PubApiError } from '../chesscom/client.ts'
import { parsePgn } from '../chesscom/pgn.ts'
import type * as Pub from '../chesscom/types.ts'
import { HttpError, type AppContext, type Handler } from './common.ts'
import type { EndpointId } from './endpoints.ts'

const caches = new WeakMap<AppContext, Map<string, { at: number; data: unknown }>>()

/** GET from Chess.com, or the answer kept from less than `keepMs` ago. */
async function ask<T>(ctx: AppContext, path: string, keepMs: number, missing: string): Promise<{ data: T; fetchedAt: number }> {
  if (!ctx.chesscom) throw new HttpError(503, 'Chess.com can’t be reached from this server.')
  let cache = caches.get(ctx)
  if (!cache) caches.set(ctx, (cache = new Map()))
  const kept = cache.get(path)
  if (kept && Date.now() - kept.at < keepMs) return { data: kept.data as T, fetchedAt: kept.at }
  let data: T
  try {
    data = await ctx.chesscom.get<T>(path)
  } catch (error) {
    if (error instanceof PubApiError && (error.status === 404 || error.status === 410)) throw new HttpError(404, missing)
    throw new HttpError(503, `Chess.com didn’t answer: ${error instanceof Error ? error.message : error}`)
  }
  if (cache.size > 500) cache.clear()
  if (keepMs > 0) cache.set(path, { at: Date.now(), data })
  return { data, fetchedAt: Date.now() }
}

/** Missing, null and empty values are left out. */
const some = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined || (v as unknown) === '' ? undefined : v)
const MINUTE = 60_000
const secondsOf = (ms: number) => Math.floor(ms / 1000)
const lastPart = (url: string) => decodeURIComponent(url.replace(/\/$/, '').split('/').pop() ?? '')

function chesscomOnly(args: Record<string, string>) {
  if (args.site !== 'chesscom') throw new HttpError(400, 'Only Chess.com has this. Lichess doesn’t publish it for other players.')
}

/** Downloaded players among these usernames. */
function downloadedOf(ctx: AppContext, usernames: string[]): Set<string> {
  if (!usernames.length) return new Set()
  return new Set(ctx.db.prepare("SELECT username FROM players WHERE site = 'chesscom' AND username IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify(usernames.map((u) => u.toLowerCase()))).map((r) => String(r.username)))
}

function playerRefs(ctx: AppContext, base: string, usernames: string[]): (u: string) => Api.ChesscomPlayerRef {
  const downloaded = downloadedOf(ctx, usernames)
  return (username) => ({ username, player: downloaded.has(username.toLowerCase()) ? `${base}/player/chesscom/${username.toLowerCase()}` : undefined })
}

/** This API's address for a Chess.com tournament or match address. */
export function eventOf(base: string, apiUrl: string): { type: Api.EventType; id: string; '@id': string } | null {
  const m = /\/(tournament|match\/live|match)\/([^/?#]+)/.exec(apiUrl)
  if (!m) return null
  const type: Api.EventType = m[1] === 'tournament' ? 'tournament' : m[1] === 'match' ? 'match' : 'live-match'
  const id = decodeURIComponent(m[2])
  return { type, id, '@id': `${base}/event/${type}/${encodeURIComponent(id)}` }
}

const downloadedEvents = (ctx: AppContext) =>
  new Set(ctx.db.prepare('SELECT type, id FROM events WHERE synced_at IS NOT NULL').all().map((r) => `${r.type}/${r.id}`))

async function currentGames(ctx: AppContext, { base, args }: Parameters<Handler>[1]): Promise<Api.CurrentGames> {
  chesscomOnly(args)
  const { data, fetchedAt } = await ask<Pub.GameList<Pub.CurrentGame>>(ctx, `/player/${encodeURIComponent(args.username)}/games`, MINUTE,
    `Chess.com has no player called "${args.username}".`)
  const games = data.games.map((g): Api.CurrentGame => {
    const white = lastPart(g.white)
    const black = lastPart(g.black)
    const colour: Api.Colour = white.toLowerCase() === args.username ? 'white' : 'black'
    return {
      url: g.url, white, black, colour, to_move: g.turn === colour, fen: g.fen,
      moves: parsePgn(g.pgn ?? '').moves.map((m) => m.san),
      move_by: g.move_by || undefined, draw_offer: some(g.draw_offer),
      start_time: g.start_time, last_activity: g.last_activity, time_control: g.time_control, time_class: g.time_class, rules: g.rules,
      rated: some(g.rated), tournament: g.tournament ? eventOf(base, g.tournament)?.['@id'] : undefined, match: g.match ? eventOf(base, g.match)?.['@id'] : undefined
    }
  }).sort((a, b) => b.last_activity - a.last_activity)
  return { username: args.username, games, fetched_at: secondsOf(fetchedAt) }
}

async function playerEvents(ctx: AppContext, { base, args }: Parameters<Handler>[1]): Promise<Api.PlayerEvents> {
  chesscomOnly(args)
  const path = `/player/${encodeURIComponent(args.username)}`
  const missing = `Chess.com has no player called "${args.username}".`
  const [clubs, tournaments, matches] = await Promise.all([
    ask<Pub.PlayerClubs>(ctx, `${path}/clubs`, 10 * MINUTE, missing),
    ask<Pub.PlayerTournaments>(ctx, `${path}/tournaments`, 10 * MINUTE, missing),
    ask<Pub.PlayerMatches>(ctx, `${path}/matches`, 10 * MINUTE, missing)
  ])
  const groups = new Set(ctx.db.prepare("SELECT id FROM player_groups WHERE type = 'club'").all().map((r) => String(r.id)))
  const events = downloadedEvents(ctx)
  const tournament = (state: Api.PlayerEvents['tournaments'][number]['state']) => (t: Pub.PlayerTournaments['finished'][number] | Pub.PlayerTournaments['in_progress'][number] | Pub.PlayerTournaments['registered'][number]) => {
    const e = eventOf(base, t['@id'])
    const n = t as Partial<Pub.PlayerTournaments['finished'][number]>
    return {
      '@id': e?.['@id'] ?? t['@id'], id: e?.id ?? lastPart(t['@id']), url: t.url, state, status: t.status,
      wins: some(n.wins), losses: some(n.losses), draws: some(n.draws), placement: some(n.placement), points_awarded: some(n.points_awarded),
      total_players: some(n.total_players), time_class: some(n.time_class), downloaded: e !== null && events.has(`${e.type}/${e.id}`)
    }
  }
  const match = (state: Api.PlayerEvents['matches'][number]['state']) => (m: Pub.PlayerMatch & { board?: string; results?: Pub.PlayerMatchResults }) => {
    const e = eventOf(base, m['@id'])
    const board = m.board ? Number(lastPart(m.board)) : NaN
    return {
      '@id': e?.['@id'] ?? m['@id'], type: e?.type ?? 'match', id: e?.id ?? lastPart(m['@id']), name: m.name, url: m.url, state,
      club: m.club ? lastPart(m.club) : undefined, board: Number.isFinite(board) ? board : undefined,
      played_as_white: some(m.results?.played_as_white), played_as_black: some(m.results?.played_as_black),
      downloaded: e !== null && events.has(`${e.type}/${e.id}`)
    }
  }
  return {
    username: args.username,
    clubs: clubs.data.clubs.map((c) => {
      const id = lastPart(c.url)
      return { '@id': `${base}/group/club/${encodeURIComponent(id)}`, id, name: c.name, url: c.url, joined: c.joined, last_activity: c.last_activity, downloaded: groups.has(id) }
    }),
    tournaments: [
      ...tournaments.data.in_progress.map(tournament('in_progress')),
      ...tournaments.data.registered.map(tournament('registered')),
      ...tournaments.data.finished.map(tournament('finished'))
    ],
    matches: [
      ...matches.data.in_progress.map(match('in_progress')),
      ...matches.data.registered.map(match('registered')),
      ...matches.data.finished.map(match('finished'))
    ],
    fetched_at: secondsOf(Math.min(clubs.fetchedAt, tournaments.fetchedAt, matches.fetchedAt))
  }
}

async function titled(ctx: AppContext, { base, args }: Parameters<Handler>[1]): Promise<Api.TitledPlayers> {
  const { data, fetchedAt } = await ask<Pub.TitledPlayers>(ctx, `/titled/${args.title}`, 60 * MINUTE, `Chess.com has no title "${args.title}".`)
  const ref = playerRefs(ctx, base, data.players)
  return { title: args.title, players: data.players.map(ref), fetched_at: secondsOf(fetchedAt) }
}

async function leaderboards(ctx: AppContext, { base, args }: Parameters<Handler>[1]): Promise<Api.Leaderboards> {
  const { data, fetchedAt } = await ask<Pub.Leaderboards>(ctx, '/leaderboards', 60 * MINUTE, 'Chess.com has no leaderboards.')
  const wanted = args.boards?.split(',')
  const boards = Object.entries(data).filter(([name, list]) => Array.isArray(list) && (!wanted || wanted.includes(name))) as [string, Pub.LeaderboardEntry[]][]
  const ref = playerRefs(ctx, base, boards.flatMap(([, list]) => list.map((e) => e.username)))
  return {
    leaderboards: Object.fromEntries(boards.map(([name, list]) => [name, list.map((e): Api.LeaderboardEntry => ({
      ...ref(e.username), rank: e.rank, score: e.score, name: some(e.name), title: some(e.title),
      country: e.country ? lastPart(e.country) : undefined, wins: some(e.win_count), losses: some(e.loss_count), draws: some(e.draw_count)
    }))])),
    fetched_at: secondsOf(fetchedAt)
  }
}

async function streamers(ctx: AppContext, { base, args }: Parameters<Handler>[1]): Promise<Api.Streamers> {
  const { data, fetchedAt } = await ask<Pub.Streamers>(ctx, '/streamers', 5 * MINUTE, 'Chess.com has no streamers list.')
  const ref = playerRefs(ctx, base, data.streamers.map((s) => s.username))
  const list = data.streamers.map((s) => {
    const platforms = (s.platforms ?? []).map((p) => ({ type: p.type, channel_url: p.channel_url, is_live: p.is_live, stream_url: some(p.stream_url) }))
    return { ...ref(s.username), url: s.url, avatar: some(s.avatar), is_live: Boolean(s.is_live) || platforms.some((p) => p.is_live), platforms }
  })
  return { streamers: args.live ? list.filter((s) => s.is_live === (args.live === 'true')) : list, fetched_at: secondsOf(fetchedAt) }
}

/** A Chess.com puzzle's solution, from its PGN, in UCI and SAN. */
export function chesscomPuzzle(p: Pub.DailyPuzzle): Api.ChesscomPuzzle {
  const chess = new Chess(p.fen)
  const side: Api.Colour = chess.turn() === 'w' ? 'white' : 'black'
  const moves: string[] = []
  const san: string[] = []
  for (const m of parsePgn(p.pgn).moves) {
    try {
      const move = chess.move(m.san)
      moves.push(move.lan)
      san.push(move.san)
    } catch { break }
  }
  return { title: p.title, url: p.url, publish_time: p.publish_time, fen: p.fen, side_to_move: side, moves, san, image: p.image }
}

export const chesscomHandlers = {
  'games/current': currentGames,
  'players/events': playerEvents,
  'chesscom/titled': titled,
  'chesscom/leaderboards': leaderboards,
  'chesscom/streamers': streamers,
  'chesscom/puzzle-daily': async (ctx) => chesscomPuzzle((await ask<Pub.DailyPuzzle>(ctx, '/puzzle', 60 * MINUTE, 'There is no daily puzzle.')).data),
  'chesscom/puzzle-random': async (ctx) => chesscomPuzzle((await ask<Pub.DailyPuzzle>(ctx, '/puzzle/random', 0, 'There is no puzzle.')).data)
} satisfies Partial<Record<EndpointId, Handler>>
