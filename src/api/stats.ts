/**
 * A player's stored games, counted: an opening tree, time spent, score loss, and their opponents. Counts and spreads only, for both sides of the same games:
 * deciding what is good or bad is left to the client.
 */
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { parseTimeControl } from '../chesscom/pgn.ts'
import { loadGame } from '../engine/analyse.ts'
import { Board } from '../engine/board.ts'
import type { Phase } from '../engine/divider.ts'
import { evaluationsOf, moveScore, type EvaluationSource, type Line, type MoveScore } from '../engine/evaluations.ts'
import { fenKey, positionKey, STANDARD_START } from '../engine/replay.ts'
import { winChance } from '../engine/winChance.ts'
import { PLAYED } from '../games/filter.ts'
import { count, PAUSE_EVERY, pause, results, side } from './breakdowns.ts'
import { HttpError, type AppContext, type Handler } from './common.ts'
import { MAX_TREE_CHANCES, PHASES, type EndpointId } from './endpoints.ts'
import { moveFilter, whiteWin } from './facts.ts'
import { gameFilter, gameSummary, readPosition } from './lookup.ts'

type Args = Parameters<Handler>[1]

// ---------- Opening tree ----------

/** Games read between pauses, when reading one is quick. */
const GAMES_PER_PAUSE = 200

interface Node extends Api.Results { children: Map<string, Node> }
const node = (): Node => ({ ...results(), children: new Map() })

async function playerTree(ctx: AppContext, { args }: Args): Promise<Api.PlayerTree> {
  const root = readPosition(args.fen ?? STANDARD_START)
  const depth = Number(args.depth)
  // Here `fen` is where the tree starts, not one of the filters.
  const { fen: _fen, ...filters } = args
  const filter = gameFilter(ctx, filters)
  const rows = ctx.db.prepare(`
    SELECT g.id, g.white_username, g.white_result, g.black_result, r.ply
    FROM player_games pg JOIN games g ON g.id = pg.game_id
    JOIN (SELECT game_id, MIN(ply) AS ply FROM game_positions WHERE key = $root GROUP BY game_id) r ON r.game_id = g.id
    WHERE ${filter.where} AND ${PLAYED} ORDER BY g.id`).all({ ...filter.params, root: positionKey(root.key) })
  // Game by game: joined to the games, the moves would have to be sorted, with every one held at once.
  const readMoves = ctx.db.prepare('SELECT move FROM game_positions WHERE game_id = ? AND ply >= ? AND ply < ? ORDER BY ply')
  const top = node()
  for (const [i, r] of rows.entries()) {
    if (i % GAMES_PER_PAUSE === GAMES_PER_PAUSE - 1) await pause()
    const { outcome } = side(r, args.username)
    count(top, outcome)
    let at = top
    for (const { move } of readMoves.all(String(r.id), Number(r.ply), Number(r.ply) + depth)) {
      if (move === null) break // the game has ended
      const next = at.children.get(String(move)) ?? node()
      at.children.set(String(move), next)
      count(next, outcome)
      at = next
    }
  }
  const minGames = Number(args.min_games)
  const most = args.top ? Number(args.top) : undefined
  const shown = (n: Node) => [...n.children].filter(([, c]) => c.games >= minGames).sort((a, b) => b[1].games - a[1].games).slice(0, most)
  if (args.win_chance === 'true') {
    const size = (n: Node): number => shown(n).reduce((sum, [, c]) => sum + 1 + size(c), 0)
    const moves = size(top)
    if (moves > MAX_TREE_CHANCES) throw new HttpError(400, `This tree has ${moves} moves, and win chances can be added to at most ${MAX_TREE_CHANCES}. Raise "min_games", or lower "top" or "depth".`)
  }
  /** White's win chance in the position on the board, if anything is known about it. */
  const chanceHere = (board: Board): number | undefined => {
    const terminal = board.terminal()
    return whiteWin({ terminal, sideToMove: board.sideToMove }, terminal ? [] : evaluationsOf(ctx.db, ctx.lichess, fenKey(board.fen()))) ?? undefined
  }
  let done = 0
  const tree = async (n: Node, board: Board): Promise<Api.TreeMove[]> => {
    const out: Api.TreeMove[] = []
    for (const [uci, c] of shown(n)) {
      if (++done % PAUSE_EVERY === 0) await pause()
      const move = board.playUci(uci)
      const chance = args.win_chance === 'true' ? chanceHere(board) : undefined
      const moves = await tree(c, board)
      board.undo()
      const { children: _, ...counts } = c
      out.push({ uci, san: move.san, ...counts, white_win_chance: chance, moves })
    }
    return out
  }
  const { children: _, ...totals } = top
  return { fen: root.fen, depth, ...totals, moves: await tree(top, new Board(root.fen)) }
}

/** Bucket edges, which must go up. */
function readEdges(text: string): number[] {
  const edges = text.split(',').map(Number)
  if (edges.some((e, i) => i > 0 && e <= edges[i - 1])) throw new HttpError(400, '"edges" must go up, such as 0,10,50,100.')
  return edges
}

// ---------- Clock use ----------

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: Float64Array, p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]

function spread(values: number[]): Api.TimeSpread {
  if (!values.length) return { moves: 0 }
  const sorted = Float64Array.from(values).sort()
  return {
    moves: sorted.length,
    mean_ms: Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    median_ms: percentile(sorted, 0.5), p10_ms: percentile(sorted, 0.1), p90_ms: percentile(sorted, 0.9)
  }
}

async function clockStats(ctx: AppContext, { args }: Args): Promise<Api.ClockStats> {
  const filter = gameFilter(ctx, args)
  const edges = readEdges(args.edges)
  const which = moveFilter(ctx, args)
  const { range } = which
  const wants = new Set(args.include.split(','))
  const rows = ctx.db.prepare(`
    SELECT g.id, g.time_control, g.white_username, g.rules
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${filter.where}`).all(filter.params)
  // Game by game and as plain arrays: there can be hundreds of thousands of moves.
  const readMoves = ctx.db.prepare(`SELECT ply, color, clock_ms, spent_ms FROM moves
    WHERE game_id = ? AND ply > ? AND ply <= ? AND spent_ms IS NOT NULL AND clock_ms IS NOT NULL ORDER BY ply`)
  readMoves.setReturnArrays(true)
  type Bucket = { all: number[]; phase: Record<Phase, number[]>; left: number[][]; ply: Map<number, number[]> }
  const bucket = (): Bucket => ({ all: [], phase: { opening: [], middlegame: [], endgame: [] }, left: edges.map(() => []), ply: new Map() })
  const sides = { player: bucket(), opponent: bucket() }
  const [byPhase, byPly] = [wants.has('phase'), wants.has('ply')]
  let games = 0
  for (const g of rows) {
    await pause() // working out phases for the first time is slow: let other requests through
    const tc = parseTimeControl(String(g.time_control))
    if (!tc || tc.baseSeconds === 0) continue
    const id = String(g.id)
    const game = which.game(id, g.rules)
    const playsWhite = String(g.white_username).toLowerCase() === args.username
    let counted = false
    // A move is known by the position it was played from, which is one half-move earlier.
    for (const m of readMoves.all(id, range.from, Math.min(range.to, 1e6) + 1) as unknown as [number, Api.Colour, number, number][]) {
      const [ply, spent] = [m[0] - 1, m[3]]
      const before = m[2] + spent - tc.incrementSeconds * 1000
      if (!game.counts(ply, before / 1000)) continue
      counted = true
      const b = playsWhite === (m[1] === 'white') ? sides.player : sides.opponent
      b.all.push(spent)
      const phase = byPhase ? game.phase(ply) : null
      if (phase) b.phase[phase].push(spent)
      if (byPly) {
        if (!b.ply.has(ply)) b.ply.set(ply, [])
        b.ply.get(ply)!.push(spent)
      }
      const percent = (100 * before) / (tc.baseSeconds * 1000)
      const i = edges.findLastIndex((edge) => percent >= edge)
      if (i >= 0) b.left[i].push(spent)
    }
    if (counted) games++
  }
  const present = (b: Bucket): Api.ClockSide => ({
    ...spread(b.all),
    by_phase: wants.has('phase') ? Object.fromEntries(PHASES.map((p) => [p, spread(b.phase[p])])) as Record<Phase, Api.TimeSpread> : undefined,
    by_time_left: wants.has('time_left') ? b.left.map((values, i) => ({ from_percent: edges[i], to_percent: edges[i + 1] ?? 100, ...spread(values) })) : undefined,
    by_ply: wants.has('ply') ? [...b.ply].sort((x, y) => x[0] - y[0]).map(([ply, values]) => ({ ply, ...spread(values) })) : undefined
  })
  return { games, player: present(sides.player), opponent: present(sides.opponent) }
}

// ---------- Score loss ----------

/** A score in centipawns for the side it belongs to, with mates and bigger scores counted as ±`cap`. */
function capped(s: { cp?: number | null; mate?: number | null }, cap: number): number | null {
  if (s.mate !== null && s.mate !== undefined) return s.mate > 0 ? cap : -cap
  if (s.cp === null || s.cp === undefined) return null
  return Math.max(-cap, Math.min(cap, s.cp))
}

const moveValue = (s: MoveScore, cap: number): number | null => (s.terminal ? (s.terminal === 'checkmate' ? cap : 0) : capped(s, cap))

const chanceOf = (s: MoveScore): number | null => (s.terminal ? (s.terminal === 'checkmate' ? 100 : 50) : winChance(s))

async function scoreLoss(ctx: AppContext, { args }: Args): Promise<Api.ScoreLoss> {
  const unit = args.unit as Api.ScoreLoss['unit']
  const edges = readEdges(args.edges ?? (unit === 'cp' ? '0,1,10,25,50,100,200,300,500' : '0,1,2,5,10,15,20,30,50'))
  const by = args.by as Api.ScoreLoss['by']
  const cap = Number(args.cap)
  const which = moveFilter(ctx, args)
  const { range } = which
  const inBalance = (chance: number) => chance >= Number(args.min_win_chance ?? 0) && chance < Number(args.max_win_chance ?? 101)
  const filter = gameFilter(ctx, args)
  const games = ctx.db.prepare(`SELECT g.id, g.white_username, g.white_result, g.black_result, g.rules, g.time_class, g.time_control FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND g.analysed_at IS NOT NULL AND g.rules = 'chess' ORDER BY pg.end_time DESC, pg.game_id DESC LIMIT $limit`)
    .all({ ...filter.params, limit: Number(args.limit) })
  const readClocks = ctx.db.prepare('SELECT ply, clock_ms, spent_ms FROM moves WHERE game_id = ? AND clock_ms IS NOT NULL AND spent_ms IS NOT NULL')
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
    await pause() // each game takes a while: let other requests through
    const id = String(g.id)
    const { positions } = loadGame(ctx.db, id, range.to + 1)
    const evaluations = positions.map((p) => (p.terminal || p.ply < range.from ? [] : evaluationsOf(ctx.db, ctx.lichess, p.fenKey, args.source as EvaluationSource)))
    const game = which.game(id, g.rules)
    const { colour, outcome } = side(g, args.username)
    const increment = parseTimeControl(String(g.time_control))?.incrementSeconds ?? 0
    /** Seconds each move was started with, by the ply of its position. */
    const left = new Map(which.byClock ? readClocks.all(id).map((m) => [Number(m.ply) - 1, (Number(m.clock_ms) + Number(m.spent_ms)) / 1000 - increment]) : [])
    positions.forEach((p, i) => {
      const next = positions[i + 1]
      if (!p.moveUci || !next || p.legalMoves <= 1 || !game.counts(p.ply, left.get(p.ply))) return // forced moves say nothing
      const best = evaluations[i][0]?.lines[0] as Line | undefined
      const score = moveScore(evaluations[i], p.moveUci, { terminal: next.terminal, evaluations: evaluations[i + 1] })
      const chance = best ? winChance(best) : null
      if (chance !== null && !inBalance(chance)) return
      const bestValue = unit === 'cp' ? (best ? capped(best, cap) : null) : chance
      const value = score ? (unit === 'cp' ? moveValue(score, cap) : chanceOf(score)) : null
      if (bestValue === null || value === null) { unscored++; return }
      const loss = Math.max(0, bestValue - value)
      const s = p.sideToMove === colour ? sides.player : sides.opponent
      add(s.all, loss)
      const key = by === 'phase' ? game.phase(p.ply) : by === 'colour' ? p.sideToMove : by === 'result' ? outcome : by === 'ply' ? String(p.ply)
        : by === 'none' ? null : String(g[by])
      if (key !== null) {
        if (!s.groups.has(key)) s.groups.set(key, acc())
        add(s.groups.get(key)!, loss)
      }
    })
  }
  const present = (a: Acc): Api.LossSpread => ({
    moves: a.moves, [unit === 'cp' ? 'mean_cp' : 'mean_win_chance']: a.moves ? Math.round((a.sum / a.moves) * 10) / 10 : undefined, counts: a.counts
  })
  const presentSide = (s: typeof sides.player): Api.LossSide => ({ ...present(s.all), groups: Object.fromEntries([...s.groups].map(([k, a]) => [k, present(a)])) })
  return { unit, edges, by, games: games.length, unscored, player: presentSide(sides.player), opponent: presentSide(sides.opponent) }
}

// ---------- Opponents ----------

function opponents(ctx: AppContext, { base, args }: Args): Api.OpponentList {
  const filter = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.white_username, g.black_username, g.white_rating, g.black_rating, g.white_result, g.black_result, g.end_time
    FROM player_games pg JOIN games g ON g.id = pg.game_id WHERE ${filter.where} AND ${PLAYED} ORDER BY pg.end_time`).all(filter.params)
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
    opponents: [...by].filter(([, o]) => o.games >= minGames)
      .sort(([, a], [, b]) => (args.order === 'rating' ? (b.rating ?? -1) - (a.rating ?? -1) : args.order === 'recent' ? 0 : b.games - a.games) || b.last_played - a.last_played)
      .slice(0, Number(args.limit)).map(([key, { ratings, ...o }]) => ({
        ...o,
        player: downloaded.has(key) ? `${base}/player/${args.site}/${key}` : undefined,
        mean_rating: ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : undefined
      }))
  }
}

function headToHead(ctx: AppContext, { base, args }: Args): Api.HeadToHead {
  // The opponent in the path is one of the filters, so `last` counts games between the two.
  const filter = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`SELECT g.* FROM player_games pg JOIN games g ON g.id = pg.game_id
    WHERE ${filter.where} AND ${PLAYED} ORDER BY pg.end_time DESC, pg.game_id DESC`).all(filter.params)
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
  'games/opponents': opponents,
  'games/head-to-head': headToHead
} satisfies Partial<Record<EndpointId, Handler>>
