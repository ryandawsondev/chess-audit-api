/**
 * The Lichess opening explorer (https://lichess.org/api#tag/Opening-Explorer): how often each move
 * was played in a position, and how those games ended. It needs a Lichess token. Answers are kept
 * for a while, since the counts change slowly.
 */
import { Chess } from 'chess.js'
import type { Db } from '../db.ts'
import { LichessError, lichessGetJson, lichessToken, type LichessGetOptions } from './http.ts'

const BASE = 'https://explorer.lichess.ovh'
const KEEP_MS = { masters: 30 * 86_400_000, lichess: 7 * 86_400_000 }

export const EXPLORER_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical'] as const
export const EXPLORER_RATINGS = ['0', '1000', '1200', '1400', '1600', '1800', '2000', '2200', '2500'] as const

export interface ExplorerQuery {
  fen: string
  database: 'masters' | 'lichess'
  /** Lichess database only. Default: every speed but correspondence. */
  speeds?: string[]
  ratings?: string[]
  /** YYYY-MM. The masters database counts whole years. */
  since?: string
  until?: string
  moves: number
  /** Notable games to list. */
  topGames?: number
}

interface RawGame { id: string; winner: 'white' | 'black' | null; white: { name: string; rating: number }; black: { name: string; rating: number }; year?: number; month?: string; uci?: string }
interface RawExplorer {
  white: number
  draws: number
  black: number
  moves: { uci: string; san: string; averageRating?: number; white: number; draws: number; black: number }[]
  topGames?: RawGame[]
  opening?: { eco: string; name: string } | null
}

export interface ExplorerMove { uci: string; san: string; white: number; draws: number; black: number; average_rating?: number }
export interface ExplorerGame { id: string; url: string; white: { name: string; rating: number }; black: { name: string; rating: number }; winner?: 'white' | 'black'; year?: number; month?: number }
export interface ExplorerResult {
  white: number
  draws: number
  black: number
  moves: ExplorerMove[]
  top_games: ExplorerGame[]
  opening?: { eco: string; name: string }
  fetched_at: number
}

function url(q: ExplorerQuery): string {
  const params = new URLSearchParams({ fen: q.fen, moves: String(q.moves), topGames: String(q.topGames ?? 5) })
  if (q.database === 'masters') {
    if (q.since) params.set('since', q.since.slice(0, 4))
    if (q.until) params.set('until', q.until.slice(0, 4))
  } else {
    params.set('recentGames', '0')
    // Always named, so correspondence games, which aren't supported, are never counted.
    params.set('speeds', (q.speeds?.length ? q.speeds : EXPLORER_SPEEDS).join(','))
    if (q.ratings?.length) params.set('ratings', q.ratings.join(','))
    if (q.since) params.set('since', q.since)
    if (q.until) params.set('until', q.until)
  }
  return `${BASE}/${q.database}?${params}`
}

/** The explorer names castling as king-takes-rook in some answers, so moves are matched by SAN. */
function tidy(fen: string, raw: RawExplorer, fetchedAt: number): ExplorerResult {
  const chess = new Chess(fen)
  const bySan = new Map(chess.moves({ verbose: true }).map((m) => [m.san, m.lan]))
  return {
    white: raw.white,
    draws: raw.draws,
    black: raw.black,
    moves: raw.moves.map((m) => ({
      uci: bySan.get(m.san) ?? m.uci, san: m.san, white: m.white, draws: m.draws, black: m.black, average_rating: m.averageRating
    })),
    top_games: (raw.topGames ?? []).map((g) => ({
      id: g.id, url: `https://lichess.org/${g.id}`, white: g.white, black: g.black, winner: g.winner ?? undefined,
      year: g.year, month: g.month ? Number(g.month.slice(5, 7)) : undefined
    })),
    opening: raw.opening ?? undefined,
    fetched_at: fetchedAt
  }
}

export async function fetchExplorer(db: Db, q: ExplorerQuery, options: LichessGetOptions = {}): Promise<ExplorerResult> {
  const address = url(q)
  const key = address.slice(BASE.length)
  const stored = db.prepare('SELECT json, fetched_at FROM explorer WHERE key = ?').get(key)
  if (stored && Date.now() - Number(stored.fetched_at) < KEEP_MS[q.database]) return tidy(q.fen, JSON.parse(String(stored.json)), Number(stored.fetched_at))
  if (!lichessToken()) throw new LichessError('The Lichess opening explorer needs a token. Set LICHESS_TOKEN in .env and restart.', 401)
  let raw: RawExplorer
  try {
    raw = await lichessGetJson<RawExplorer>(db, address, { ...options, auth: true })
  } catch (error) {
    if (error instanceof LichessError && error.status === 401) throw new LichessError('Lichess refused the token in LICHESS_TOKEN.', 401)
    throw error
  }
  const now = Date.now()
  db.prepare('INSERT OR REPLACE INTO explorer (key, json, fetched_at) VALUES (?, ?, ?)').run(key, JSON.stringify(raw), now)
  return tidy(q.fen, raw, now)
}
