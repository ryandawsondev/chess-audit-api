/** Per-game views from other sources: Maia-2's likelihood of each move, and the Lichess explorer at the players' level. */
import { Chess } from 'chess.js'
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { loadGame } from '../engine/analyse.ts'
import { MaiaError, type MaiaReply } from '../engine/maia.ts'
import { fenKey } from '../engine/replay.ts'
import { EXPLORER_RATINGS, fetchExplorer } from '../lichess/explorer.ts'
import { LichessError } from '../lichess/http.ts'
import { HttpError, type AppContext, type Handler } from './common.ts'
import type { EndpointId } from './endpoints.ts'
import { plyRange } from './facts.ts'
import { gameRow } from './lookup.ts'

type Args = Parameters<Handler>[1]

/** Maia-2's answer, kept: it never changes for the same position, model and ratings. */
export async function askMaia(ctx: AppContext, fen: string, speed: 'rapid' | 'blitz', elo: number, opponentElo: number): Promise<MaiaReply> {
  if (!ctx.maia) throw new HttpError(503, 'Maia-2 is not set up. Set MAIA_PYTHON and MAIA_MODELS in .env and restart.')
  const key = fenKey(fen)
  const kept = ctx.db.prepare('SELECT json FROM maia_answers WHERE fen_key = ? AND speed = ? AND elo = ? AND opponent_elo = ?').get(key, speed, elo, opponentElo)
  if (kept) return JSON.parse(String(kept.json))
  let reply: MaiaReply
  try {
    reply = await ctx.maia.ask({ fen, speed, elo, opponent_elo: opponentElo })
  } catch (error) {
    throw new HttpError(503, error instanceof MaiaError ? error.message : 'Maia-2 could not answer.')
  }
  ctx.db.prepare('INSERT OR REPLACE INTO maia_answers (fen_key, speed, elo, opponent_elo, json) VALUES (?, ?, ?, ?, ?)')
    .run(key, speed, elo, opponentElo, JSON.stringify({ moves: reply.moves, white_score: reply.white_score }))
  return reply
}

/** A standard game, replayed, with its ratings. */
function standardGame(ctx: AppContext, id: string) {
  const g = gameRow(ctx, id)
  if (g.rules !== 'chess' || Number(g.ply_count) === 0) throw new HttpError(409, 'Only standard chess games with moves have this.')
  return { g, positions: loadGame(ctx.db, id).positions.filter((p) => p.moveUci !== null && p.moveSan !== null) }
}

const gameLink = (base: string, id: string) => `${base}/game/${encodeURIComponent(id)}`

async function gameHumanMoves(ctx: AppContext, { base, args }: Args): Promise<Api.GameHumanMoves> {
  if (!ctx.maia) throw new HttpError(503, 'Maia-2 is not set up. Set MAIA_PYTHON and MAIA_MODELS in .env and restart.')
  const { g, positions } = standardGame(ctx, args.id)
  const rating = (c: Api.Colour) => {
    const value = args[`${c}_rating`] ? Number(args[`${c}_rating`]) : g[`${c}_rating`]
    if (value === null || value === undefined) throw new HttpError(400, `The game has no rating for ${c}. Give "${c}_rating".`)
    return Number(value)
  }
  const ratings = { white: rating('white'), black: rating('black') }
  const speed = (args.speed ?? (['bullet', 'blitz'].includes(String(g.time_class)) ? 'blitz' : 'rapid')) as 'rapid' | 'blitz'
  const top = Number(args.top)
  const range = plyRange(args)
  const out: Api.GameHumanMoves['positions'] = []
  for (const p of positions) {
    if (p.ply < range.from || p.ply > range.to || (args.colour && p.sideToMove !== args.colour)) continue
    const mover = p.sideToMove
    const opponent = mover === 'white' ? 'black' : 'white'
    const reply = await askMaia(ctx, p.fen, speed, ratings[mover], ratings[opponent])
    const san = new Map(new Chess(p.fen).moves({ verbose: true }).map((m) => [m.lan, m.san]))
    const ranked = Object.entries(reply.moves).filter(([uci]) => san.has(uci)).sort((a, b) => b[1] - a[1])
    const at = ranked.findIndex(([uci]) => uci === p.moveUci)
    out.push({
      ply: p.ply, side_to_move: mover, rating: ratings[mover], opponent_rating: ratings[opponent],
      move: { san: p.moveSan!, uci: p.moveUci!, probability: at >= 0 ? ranked[at][1] : 0, rank: at >= 0 ? at + 1 : ranked.length + 1 },
      expected_score: Math.round((mover === 'white' ? reply.white_score : 1 - reply.white_score) * 10000) / 10000,
      moves: ranked.slice(0, top).map(([uci, probability]) => ({ uci, san: san.get(uci)!, probability }))
    })
  }
  return { game: gameLink(base, args.id), model: `Maia-2 ${speed}`, ratings, positions: out }
}

/** Lichess speeds for a time class. */
const SPEEDS: Record<string, string[]> = { bullet: ['bullet'], blitz: ['blitz'], rapid: ['rapid'], classical: ['classical'] }

/** The Lichess rating band a rating falls in. */
export function ratingBand(rating: number): string {
  return [...EXPLORER_RATINGS].reverse().find((band) => rating >= Number(band)) ?? '0'
}

async function gameExplorer(ctx: AppContext, { base, args }: Args): Promise<Api.GameExplorer> {
  const { g, positions } = standardGame(ctx, args.id)
  const database = args.database as 'lichess' | 'masters'
  // The masters' games have no speeds or rating bands to choose from.
  const speeds = database === 'masters' ? [] : args.speeds?.split(',') ?? SPEEDS[String(g.time_class)] ?? []
  if (args.since && args.until && args.since > args.until) throw new HttpError(400, '"since" is after "until".')
  const bands = (c: Api.Colour): string[] => {
    if (database === 'masters') return []
    if (args.ratings) return args.ratings.split(',')
    const r = g[`${c}_rating`]
    if (r === null || r === undefined) throw new HttpError(400, `The game has no rating for ${c}. Give "ratings".`)
    return [ratingBand(Number(r))]
  }
  const top = Number(args.top)
  const out: Api.GameExplorer['positions'] = []
  let error: string | undefined
  for (const p of positions.slice(Number(args.from_ply), Number(args.from_ply) + Number(args.plies))) {
    if (args.colour && p.sideToMove !== args.colour) continue
    const ratings = bands(p.sideToMove)
    let r
    try {
      r = await fetchExplorer(ctx.db, { fen: p.fen, database, moves: Math.max(top, 30), speeds, ratings, since: args.since, until: args.until }, { fetchImpl: ctx.fetchImpl })
    } catch (e) {
      if (!(e instanceof LichessError)) throw e
      if (!out.length) throw new HttpError(503, e.message)
      error = e.message
      break
    }
    if (r.white + r.draws + r.black === 0) break
    const played = r.moves.find((m) => m.uci === p.moveUci)
    out.push({
      ply: p.ply, side_to_move: p.sideToMove, ratings, white: r.white, draws: r.draws, black: r.black,
      move: { san: p.moveSan!, uci: p.moveUci!, white: played?.white ?? 0, draws: played?.draws ?? 0, black: played?.black ?? 0 },
      moves: r.moves.slice(0, top).map((m) => ({ uci: m.uci, san: m.san, white: m.white, draws: m.draws, black: m.black, average_rating: m.average_rating }))
    })
    if (!played) break // the game has left what this band played
  }
  return { game: gameLink(base, args.id), database, speeds, positions: out, complete: error === undefined, error }
}

export const gameHandlers = {
  'analysis/game-human-moves': gameHumanMoves,
  'lichess/game-explorer': gameExplorer
} satisfies Partial<Record<EndpointId, Handler>>
