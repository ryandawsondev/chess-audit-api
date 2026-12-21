/**
 * A player's stored games, counted: an opening tree, time spent, score loss, puzzles from their own
 * positions, and their opponents. Counts and spreads only, for both sides of the same games:
 * deciding what is good or bad is left to the client.
 */
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { parseTimeControl } from '../chesscom/pgn.ts'
import type { Db } from '../db.ts'
import { loadGame } from '../engine/analyse.ts'
import { divide, phaseAt, type Phase } from '../engine/divider.ts'
import { evaluationsOf, moveScore, type Line, type MoveScore } from '../engine/evaluations.ts'
import { positionKey, STANDARD_START } from '../engine/replay.ts'
import { outcomeOf } from '../games/store.ts'
import { importInfo } from '../lichess/db.ts'
import { puzzleIndexInfo } from '../lichess/puzzleIndex.ts'
import { puzzleById } from '../lichess/puzzles.ts'
import { HttpError, type AppContext, type Handler, type Row } from './common.ts'
import type { EndpointId } from './endpoints.ts'
import { gameFilter, gameSummary, readPosition } from './lookup.ts'

type Args = Parameters<Handler>[1]

const results = (): Api.Results => ({ games: 0, wins: 0, draws: 0, losses: 0 })
function count(into: Api.Results, outcome: string) {
  into.games++
  if (outcome === 'win') into.wins++
  else if (outcome === 'draw') into.draws++
  else if (outcome === 'loss') into.losses++
}

/** The player's colour in a game row, and how it ended for them. */
function side(g: Row, username: string): { colour: Api.Colour; outcome: string } {
  const colour: Api.Colour = String(g.white_username).toLowerCase() === username ? 'white' : 'black'
  return { colour, outcome: outcomeOf(String(g[`${colour}_result`])) }
}

/** Where a game's phases start, worked out once and kept. */
export function phasesOf(db: Db, gameId: string): { middle: number | null; end: number | null } {
  const kept = db.prepare('SELECT middlegame, endgame FROM game_phases WHERE game_id = ?').get(gameId)
  if (kept) return { middle: kept.middlegame as number | null, end: kept.endgame as number | null }
  const d = divide(loadGame(db, gameId).positions.map((p) => p.fen))
  db.prepare('INSERT OR REPLACE INTO game_phases (game_id, middlegame, endgame) VALUES (?, ?, ?)').run(gameId, d.middle, d.end)
  return d
}

/** The player's games under the usual filters, without `fen`, which some of these use for themselves. */
function filtered(ctx: AppContext, args: Record<string, string>) {
  const { fen: _, ...rest } = args
  return gameFilter(ctx, rest)
}

// ---------- Opening tree ----------

interface Node extends Api.Results { children: Map<string, Node> }
const node = (): Node => ({ ...results(), children: new Map() })

function playerTree(ctx: AppContext, { args }: Args): Api.PlayerTree {
  const root = readPosition(args.fen ?? STANDARD_START)
  const depth = Number(args.depth)
  const filter = filtered(ctx, args)
  const colour = args.colour ? ` AND lower(g.${args.colour}_username) = $username` : ''
  const rows = ctx.db.prepare(`
    SELECT g.id, g.white_username, g.white_result, g.black_result, gp.ply, gp.move
    FROM player_games pg JOIN games g ON g.id = pg.game_id
    JOIN (SELECT game_id, MIN(ply) AS ply FROM game_positions WHERE key = $root GROUP BY game_id) r ON r.game_id = g.id
    JOIN game_positions gp ON gp.game_id = g.id AND gp.ply >= r.ply AND gp.ply < r.ply + $depth
    WHERE ${filter.where}${colour} ORDER BY g.id, gp.ply`).all({ ...filter.params, root: positionKey(root.key), depth })
  const top = node()
  let game: string | null = null
  // Where this game has got to in the tree. Null once it has ended.
  let at: Node | null = top
  for (const r of rows) {
    const { outcome } = side(r, args.username)
    if (r.id !== game) {
      game = String(r.id)
      at = top
      count(top, outcome)
    }
    if (r.move === null || at === null) { at = null; continue }
    const next: Node = at.children.get(String(r.move)) ?? node()
    at.children.set(String(r.move), next)
    count(next, outcome)
    at = next
  }
  const minGames = Number(args.min_games)
  const tree = (n: Node, chess: Chess): Api.TreeMove[] =>
    [...n.children].filter(([, c]) => c.games >= minGames).sort((a, b) => b[1].games - a[1].games).map(([uci, c]) => {
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      const moves = tree(c, chess)
      chess.undo()
      const { children: _, ...counts } = c
      return { uci, san: move.san, ...counts, moves }
    })
  const { children: _, ...totals } = top
  return { fen: root.fen, depth, ...totals, moves: tree(top, new Chess(root.fen)) }
}

// ---------- Clock use ----------

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]

function spread(values: number[]): Api.TimeSpread {
  if (!values.length) return { moves: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  return {
    moves: sorted.length,
    mean_ms: Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    median_ms: percentile(sorted, 0.5), p10_ms: percentile(sorted, 0.1), p90_ms: percentile(sorted, 0.9)
  }
}

const TIME_LEFT = [0, 10, 25, 50, 75, 100] as const
const PHASES: Phase[] = ['opening', 'middlegame', 'endgame']

function clockStats(ctx: AppContext, { args }: Args): Api.ClockStats {
  const filter = filtered(ctx, args)
  const rows = ctx.db.prepare(`
    SELECT m.game_id, m.ply, m.color, m.clock_ms, m.spent_ms, g.time_control, g.white_username, g.rules
    FROM player_games pg JOIN games g ON g.id = pg.game_id JOIN moves m ON m.game_id = g.id
    WHERE ${filter.where} AND m.spent_ms IS NOT NULL AND m.clock_ms IS NOT NULL ORDER BY m.game_id, m.ply`).all(filter.params)
  type Bucket = { all: number[]; phase: Record<Phase, number[]>; left: number[][] }
  const bucket = (): Bucket => ({ all: [], phase: { opening: [], middlegame: [], endgame: [] }, left: TIME_LEFT.slice(1).map(() => []) })
  const sides = { player: bucket(), opponent: bucket() }
  const games = new Set<string>()
  for (const m of rows) {
    const tc = parseTimeControl(String(m.time_control))
    if (!tc || tc.daily || tc.baseSeconds === 0) continue
    games.add(String(m.game_id))
    const mine = (String(m.white_username).toLowerCase() === args.username) === (m.color === 'white')
    const b = mine ? sides.player : sides.opponent
    const spent = Number(m.spent_ms)
    b.all.push(spent)
    // Variants have no phases.
    if (m.rules === 'chess') b.phase[phaseAt(Number(m.ply) - 1, phasesOf(ctx.db, String(m.game_id)))].push(spent)
    const before = Number(m.clock_ms) + spent - tc.incrementSeconds * 1000
    const percent = (100 * before) / (tc.baseSeconds * 1000)
    const i = TIME_LEFT.findIndex((edge, k) => k > 0 && percent < edge)
    b.left[i < 0 ? b.left.length - 1 : i - 1].push(spent)
  }
  const present = (b: Bucket): Api.ClockSide => ({
    ...spread(b.all),
    by_phase: Object.fromEntries(PHASES.map((p) => [p, spread(b.phase[p])])) as Record<Phase, Api.TimeSpread>,
    by_time_left: b.left.map((values, i) => ({ from_percent: TIME_LEFT[i], to_percent: TIME_LEFT[i + 1], ...spread(values) }))
  })
  return { games: games.size, player: present(sides.player), opponent: present(sides.opponent) }
}

// ---------- Score loss ----------

const CAP = 1000

/** A score in centipawns for the side it belongs to, with mates and big scores counted as ±1000. */
function capped(s: { cp?: number | null; mate?: number | null }): number | null {
  if (s.mate !== null && s.mate !== undefined) return s.mate > 0 ? CAP : -CAP
  if (s.cp === null || s.cp === undefined) return null
  return Math.max(-CAP, Math.min(CAP, s.cp))
}

const moveValue = (s: MoveScore): number | null => (s.terminal ? (s.terminal === 'checkmate' ? CAP : 0) : capped(s))

function scoreLoss(ctx: AppContext, { args }: Args): Api.ScoreLoss {
  const edges = (args.edges ?? '0,1,10,25,50,100,200,300,500').split(',').map(Number)
  if (edges.some((e, i) => i > 0 && e <= edges[i - 1])) throw new HttpError(400, '"edges" must go up, such as 0,10,50,100.')
  const by = args.by as Api.ScoreLoss['by']
  const filter = filtered(ctx, args)
  const games = ctx.db.prepare(`SELECT g.id, g.white_username, g.time_class FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND g.analysed_at IS NOT NULL AND g.rules = 'chess' ORDER BY pg.end_time DESC, pg.game_id DESC LIMIT $limit`)
    .all({ ...filter.params, limit: Number(args.limit) })
  type Acc = { counts: number[]; sum: number; moves: number }
  const acc = (): Acc => ({ counts: edges.map(() => 0), sum: 0, moves: 0 })
  const sides = { player: { all: acc(), groups: new Map<string, Acc>() }, opponent: { all: acc(), groups: new Map<string, Acc>() } }
  const add = (a: Acc, loss: number) => {
    const i = edges.findLastIndex((e) => loss >= e)
    if (i >= 0) a.counts[i]++
    a.sum += loss
    a.moves++
  }
  let unscored = 0
  for (const g of games) {
    const { positions } = loadGame(ctx.db, String(g.id))
    const evaluations = positions.map((p) => (p.terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, p.fenKey)))
    const division = by === 'phase' ? phasesOf(ctx.db, String(g.id)) : null
    const playerWhite = String(g.white_username).toLowerCase() === args.username
    positions.forEach((p, i) => {
      const next = positions[i + 1]
      if (!p.moveUci || !next || p.legalMoves <= 1) return // forced moves say nothing
      const best = evaluations[i][0]?.lines[0] as Line | undefined
      const score = moveScore(evaluations[i], p.moveUci, { terminal: next.terminal, evaluations: evaluations[i + 1] })
      const bestValue = best ? capped(best) : null
      const value = score ? moveValue(score) : null
      if (bestValue === null || value === null) { unscored++; return }
      const loss = Math.max(0, bestValue - value)
      const s = (p.sideToMove === 'white') === playerWhite ? sides.player : sides.opponent
      add(s.all, loss)
      const key = by === 'phase' ? phaseAt(p.ply, division!) : by === 'time_class' ? String(g.time_class) : null
      if (key) {
        if (!s.groups.has(key)) s.groups.set(key, acc())
        add(s.groups.get(key)!, loss)
      }
    })
  }
  const present = (a: Acc): Api.LossSpread => ({ moves: a.moves, mean_cp: a.moves ? Math.round((a.sum / a.moves) * 10) / 10 : undefined, counts: a.counts })
  const side = (s: typeof sides.player): Api.LossSide => ({ ...present(s.all), groups: Object.fromEntries([...s.groups].map(([k, a]) => [k, present(a)])) })
  return { edges, by, games: games.length, unscored, player: side(sides.player), opponent: side(sides.opponent) }
}

// ---------- Puzzles from a player's positions ----------

function playerPuzzles(ctx: AppContext, { base, args }: Args): Api.PlayerPuzzles {
  if (!ctx.lichess || !importInfo(ctx.lichess, 'puzzles')) throw new HttpError(503, 'The Lichess puzzles have not been imported. Run `npm run lichess -- puzzles` and restart.')
  if (!puzzleIndexInfo(ctx.db)) throw new HttpError(503, 'The puzzle index has not been built. Run `npm run lichess -- puzzle-index`.')
  const [minRating, maxRating] = [Number(args.min_rating), Number(args.max_rating)]
  if (minRating > maxRating) throw new HttpError(400, '"min_rating" is higher than "max_rating".')
  const themes = args.themes?.split(',') ?? []
  const filter = filtered(ctx, args)
  const rows = ctx.db.prepare(`
    SELECT pp.puzzle_id, gp.game_id, MIN(gp.ply) AS ply, g.white_username
    FROM player_games pg JOIN games g ON g.id = pg.game_id
    JOIN game_positions gp ON gp.game_id = g.id JOIN puzzle_positions pp ON pp.key = gp.key
    WHERE ${filter.where} GROUP BY pp.puzzle_id, gp.game_id`).all(filter.params)
  const found = new Map<string, Api.PlayerPuzzles['puzzles'][number]>()
  for (const r of rows) {
    const id = String(r.puzzle_id)
    let entry = found.get(id)
    if (!entry) {
      const p = puzzleById(ctx.lichess, id)
      if (!p || p.rating < minRating || p.rating > maxRating || (themes.length && !themes.some((t) => p.themes.includes(t)))) continue
      entry = {
        '@id': `${base}/puzzle/${p.id}`, url: `https://lichess.org/training/${p.id}`, id: p.id, fen: p.fen, moves: p.moves, rating: p.rating,
        popularity: p.popularity, plays: p.plays, themes: p.themes, opening_tags: p.openingTags, game_url: p.gameUrl ?? undefined, games: []
      }
      found.set(id, entry)
    }
    // The puzzle's FEN is before the opponent's move, so the solver is the side not to move in it.
    const solver: Api.Colour = entry.fen.split(' ')[1] === 'w' ? 'black' : 'white'
    const playerColour: Api.Colour = String(r.white_username).toLowerCase() === args.username ? 'white' : 'black'
    const who = solver === playerColour ? 'player' : 'opponent'
    if (args.solver && args.solver !== who) continue
    entry.games.push({ game: `${base}/game/${encodeURIComponent(String(r.game_id))}`, id: String(r.game_id), ply: Number(r.ply), solver: who })
  }
  return {
    puzzles: [...found.values()].filter((p) => p.games.length)
      .sort((a, b) => b.games.length - a.games.length || a.rating - b.rating || (a.id < b.id ? -1 : 1)).slice(0, Number(args.limit))
  }
}

// ---------- Opponents ----------

function opponents(ctx: AppContext, { base, args }: Args): Api.OpponentList {
  const filter = filtered(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.white_username, g.black_username, g.white_rating, g.black_rating, g.white_result, g.black_result, g.end_time
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${filter.where} ORDER BY pg.end_time`).all(filter.params)
  const by = new Map<string, Api.Opponent & { ratings: number[] }>()
  for (const g of rows) {
    const { colour, outcome } = side(g, args.username)
    const other = colour === 'white' ? 'black' : 'white'
    const name = String(g[`${other}_username`])
    const key = name.toLowerCase()
    const o = by.get(key) ?? { username: name, ...results(), last_played: 0, ratings: [] }
    count(o, outcome)
    o.last_played = Number(g.end_time)
    const rating = g[`${other}_rating`]
    if (rating !== null && rating !== undefined) { o.ratings.push(Number(rating)); o.rating = Number(rating) }
    by.set(key, o)
  }
  const downloaded = new Set(ctx.db.prepare('SELECT username FROM players WHERE site = ?').all(args.site).map((r) => String(r.username)))
  const minGames = Number(args.min_games)
  return {
    opponents: [...by].filter(([, o]) => o.games >= minGames).sort((a, b) => b[1].games - a[1].games || b[1].last_played - a[1].last_played)
      .slice(0, Number(args.limit)).map(([key, { ratings, ...o }]) => ({
        ...o,
        player: downloaded.has(key) ? `${base}/player/${args.site}/${key}` : undefined,
        mean_rating: ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : undefined
      }))
  }
}

function headToHead(ctx: AppContext, { base, args }: Args): Api.HeadToHead {
  const filter = filtered(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.* FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND (lower(g.white_username) = $opponent OR lower(g.black_username) = $opponent)
    ORDER BY pg.end_time DESC, pg.game_id DESC`).all({ ...filter.params, opponent: args.opponent })
  const total = results()
  const asWhite = results()
  const asBlack = results()
  const byTimeClass: Record<string, Api.Results> = {}
  for (const g of rows) {
    const { colour, outcome } = side(g, args.username)
    count(total, outcome)
    count(colour === 'white' ? asWhite : asBlack, outcome)
    count((byTimeClass[String(g.time_class)] ??= results()), outcome)
  }
  return {
    player: args.username, opponent: args.opponent, ...total, as_white: asWhite, as_black: asBlack, by_time_class: byTimeClass,
    recent: rows.slice(0, Number(args.limit)).map((g) => gameSummary(base, g))
  }
}

export const statsHandlers = {
  'games/tree': playerTree,
  'games/clock': clockStats,
  'analysis/score-loss': scoreLoss,
  'lichess/player-puzzles': playerPuzzles,
  'games/opponents': opponents,
  'games/head-to-head': headToHead
} satisfies Partial<Record<EndpointId, Handler>>
