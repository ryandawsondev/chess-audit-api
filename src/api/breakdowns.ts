/** A player's results counted in groups: by opening, or by when, how and after what the games ended. */
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { NEWEST } from '../games/filter.ts'
import { outcomeOf } from '../games/store.ts'
import { nameOpening, openingFamily, type OpeningRule } from '../lichess/openings.ts'
import { RESULT_GROUPS } from './endpoints.ts'
import { HttpError, type AppContext, type Handler, type Row } from './common.ts'
import { keysOf, needOpenings, WinChances, winChanceAt } from './facts.ts'
import { gameFilter } from './lookup.ts'

type Args = Parameters<Handler>[1]
export const pause = () => new Promise((resolve) => setImmediate(resolve))
/** Games handled between pauses, so other requests aren't held up. */
export const PAUSE_EVERY = 25

export const results = (): Api.Results => ({ games: 0, wins: 0, draws: 0, losses: 0 })
export function count(into: Api.Results, outcome: string) {
  into.games++
  if (outcome === 'win') into.wins++
  else if (outcome === 'draw') into.draws++
  else if (outcome === 'loss') into.losses++
}

/** The player's colour in a game row, and how it ended for them. */
export function side(g: Row, username: string): { colour: Api.Colour; outcome: string } {
  const colour: Api.Colour = String(g.white_username).toLowerCase() === username ? 'white' : 'black'
  return { colour, outcome: outcomeOf(String(g[`${colour}_result`])) }
}

// ---------- Openings ----------

async function playerOpenings(ctx: AppContext, { args }: Args): Promise<Api.PlayerOpenings> {
  const index = needOpenings(ctx)
  const filter = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.id, g.white_username, g.white_result, g.black_result FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND g.rules = 'chess' ORDER BY ${NEWEST}`).all(filter.params)
  const total = results()
  const by = new Map<string, Api.Results & { eco: string; win: WinChances }>()
  let unnamed = 0
  for (const [i, g] of rows.entries()) {
    if (i % PAUSE_EVERY === PAUSE_EVERY - 1) await pause()
    const { colour, outcome } = side(g, args.username)
    if (outcome === 'aborted') continue
    count(total, outcome)
    const opening = nameOpening(index, keysOf(ctx.db, index, String(g.id)), args.opening_rule as OpeningRule)
    if (!opening) { unnamed++; continue }
    const name = args.by === 'family' ? openingFamily(opening.name) : opening.name
    const group = by.get(name) ?? { ...results(), eco: opening.eco, win: new WinChances() }
    count(group, outcome)
    if (args.at_ply) group.win.add(winChanceAt(ctx, String(g.id), Number(args.at_ply), colour))
    by.set(name, group)
  }
  const minGames = Number(args.min_games)
  return {
    by: args.by as 'name' | 'family', ...total, unnamed,
    openings: [...by].filter(([, o]) => o.games >= minGames).sort((a, b) => b[1].games - a[1].games || (a[0] < b[0] ? -1 : 1))
      .map(([name, { eco, win, ...counts }]) => ({
        name, eco: args.by === 'name' ? eco : undefined, fen: `${index.usual.get(name)} 0 1`, ...counts, ...(args.at_ply ? win.present() : {})
      })).slice(0, args.limit ? Number(args.limit) : undefined)
  }
}

// ---------- Results ----------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** A game's hour, weekday, date, month and year where the player is. */
function calendar(timeZone: string): (unix: number) => Record<'hour' | 'weekday' | 'date' | 'month' | 'year', string> {
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit' })
  } catch {
    throw new HttpError(400, `"time_zone" is not a known time zone: ${timeZone}. Use a name such as Europe/London.`)
  }
  return (unix) => {
    const part = Object.fromEntries(format.formatToParts(unix * 1000).map((p) => [p.type, p.value]))
    return { hour: String(Number(part.hour)), weekday: part.weekday, date: `${part.year}-${part.month}-${part.day}`, month: `${part.year}-${part.month}`, year: part.year }
  }
}

/** What came before each of the player's games in the same session, over every game they have: `first`, or a run such as `loss_2`. */
function runsBefore(ctx: AppContext, args: Record<string, string>): Map<string, string> {
  const rows = ctx.db.prepare(`SELECT g.id, g.white_username, g.white_result, g.black_result, pg.end_time FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE pg.site = ? AND pg.username = ? ORDER BY pg.end_time, pg.game_id`).all(args.site, args.username)
  const gap = Number(args.session_gap)
  const out = new Map<string, string>()
  type Played = { end: number; outcome: string; run: number }
  let last: Played | undefined
  for (const g of rows) {
    const { outcome } = side(g, args.username)
    if (outcome === 'aborted') continue
    const end = Number(g.end_time)
    const before: Played | undefined = last && end - last.end <= gap ? last : undefined
    out.set(String(g.id), before ? `${before.outcome}_${before.run}` : 'first')
    last = { end, outcome, run: before?.outcome === outcome ? before.run + 1 : 1 }
  }
  return out
}

/** Groups in a natural order: by time, by rating, or by day of the week. Null where there is none. */
function natural(by: Api.ResultGroup, a: string, b: string): number | null {
  switch (by) {
    case 'hour': return Number(a) - Number(b)
    case 'weekday': return WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b)
    case 'date': case 'month': case 'year': return a < b ? -1 : a > b ? 1 : 0
    case 'opponent_rating':
      return a === b ? 0 : a === 'unknown' ? 1 : b === 'unknown' ? -1 : Number(a) - Number(b)
    default: return null
  }
}

async function playerResults(ctx: AppContext, { args }: Args): Promise<Api.PlayerResults> {
  const asked = new Set(args.by.split(','))
  const by = args.by.split(',').filter((name, i, all) => all.indexOf(name) === i) as Api.ResultGroup[]
  const filter = gameFilter(ctx, args)
  const when = calendar(args.time_zone)
  const before = asked.has('previous') ? runsBefore(ctx, args) : null
  const timed = RESULT_GROUPS.slice(RESULT_GROUPS.indexOf('hour')).some((name) => asked.has(name))
  const band = Number(args.band)
  const rows = ctx.db.prepare(`SELECT g.id, g.white_username, g.white_result, g.black_result, g.white_rating, g.black_rating, g.end_time, g.time_class, g.time_control, g.rules, g.rated
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${filter.where} ORDER BY ${NEWEST}`).all(filter.params)
  const total = results()
  const groups = new Map<string, Api.Results & { keys: string[]; win: WinChances }>()
  for (const [i, g] of rows.entries()) {
    if (args.at_ply && i % PAUSE_EVERY === PAUSE_EVERY - 1) await pause()
    const { colour, outcome } = side(g, args.username)
    if (outcome === 'aborted') continue
    count(total, outcome)
    const other = colour === 'white' ? 'black' : 'white'
    const rating = g[`${other}_rating`] as number | null
    const time = timed ? when(Number(g.end_time)) : null
    const keyOf = (name: Api.ResultGroup): string => {
      switch (name) {
        case 'colour': return colour
        // How a game ended is the losing side's code: the winner's is only `win`.
        case 'ending': return String(g[`${outcome === 'win' ? other : colour}_result`])
        case 'previous': return before!.get(String(g.id))!
        case 'rated': return g.rated === null ? 'unknown' : g.rated === 1 ? 'rated' : 'casual'
        case 'opponent_rating': return rating === null ? 'unknown' : String(Math.floor(rating / band) * band)
        case 'time_class': case 'time_control': case 'rules': return String(g[name])
        default: return time![name]
      }
    }
    const keys = by.map(keyOf)
    const key = keys.join(',')
    const group = groups.get(key) ?? { ...results(), keys, win: new WinChances() }
    count(group, outcome)
    if (args.at_ply && g.rules === 'chess') group.win.add(winChanceAt(ctx, String(g.id), Number(args.at_ply), colour))
    groups.set(key, group)
  }
  const minGames = Number(args.min_games)
  return {
    by, ...total,
    groups: [...groups].filter(([, g]) => g.games >= minGames).sort(([, a], [, b]) => {
      for (const [i, name] of by.entries()) {
        const order = natural(name, a.keys[i], b.keys[i])
        // Groups with no order of their own go by size when they are all there is, else by name so that they stay together.
        const sign = order ?? (by.length === 1 ? b.games - a.games : 0)
        if (sign) return sign
        if (a.keys[i] !== b.keys[i]) return a.keys[i] < b.keys[i] ? -1 : 1
      }
      return 0
    }).map(([key, { keys, win, ...counts }]) => ({
      key, keys: Object.fromEntries(by.map((name, i) => [name, keys[i]])), ...counts, ...(args.at_ply ? win.present() : {})
    }))
  }
}

export const breakdownHandlers = { 'games/openings': playerOpenings, 'games/results': playerResults }
