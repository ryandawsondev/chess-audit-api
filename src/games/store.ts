/**
 * Storing games from either site: the game, its moves, which player it belongs to, and every
 * position it passed through, so games can be found by position.
 */
import { Chess } from 'chess.js'
import type { Db } from '../db.ts'
import { Board } from '../engine/board.ts'
import { divide } from '../engine/divider.ts'
import { fenKey, positionKey, STANDARD_START } from '../engine/replay.ts'

export const SITES = ['chesscom', 'lichess'] as const
export type Site = (typeof SITES)[number]
export type Colour = 'white' | 'black'

/**
 * Per-player result codes, as Chess.com uses them. Lichess results are turned into these, so a
 * game reads the same whichever site it came from.
 */
export type ResultCode =
  | 'win' | 'checkmated' | 'agreed' | 'repetition' | 'timeout' | 'resigned' | 'stalemate' | 'lose'
  | 'insufficient' | '50move' | 'abandoned' | 'kingofthehill' | 'threecheck' | 'timevsinsufficient'
  | 'bughousepartnerlose' | 'aborted'

export type Outcome = 'win' | 'loss' | 'draw' | 'aborted'

export const DRAW_RESULTS: ReadonlySet<string> = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'])

export function outcomeOf(result: string): Outcome {
  if (result === 'win') return 'win'
  if (result === 'aborted') return 'aborted'
  if (DRAW_RESULTS.has(result)) return 'draw'
  return 'loss'
}

/** A game flattened into the shape stored in the `games` table. */
export interface NormalizedGame {
  id: string
  url: string
  endTime: number
  timeControl: string
  timeClass: string
  rules: string
  rated: boolean | null
  white: { username: string; rating: number | null; result: string; accuracy: number | null }
  black: { username: string; rating: number | null; result: string; accuracy: number | null }
  eco: string | null
  openingUrl: string | null
  openingName: string | null
  termination: string | null
  plyCount: number
  initialFen: string | null
  /** Worked out from the moves when the site doesn't give it. */
  finalFen: string | null
  tournament: string | null
  match: string | null
  pgn: string
  moves: { ply: number; color: Colour; san: string; clockMs: number | null; spentMs: number | null }[]
}

/** The start can be set up on a normal board. Some Lichess variants' can't: Horde has no white king. */
function canStart(initialFen: string | null): boolean {
  if (!initialFen) return true
  try {
    new Chess(initialFen)
    return true
  } catch {
    return false
  }
}

/** Every position of a game, the start included, with the move played from it. Stops at a move that can't be read. */
export function gamePositions(sans: string[], initialFen: string | null): { fen: string; key: bigint; move: string | null }[] {
  const board = new Board(initialFen ?? STANDARD_START)
  const out: { fen: string; key: bigint; move: string | null }[] = []
  for (let ply = 0; ; ply++) {
    const fen = board.fen()
    let move: string | null = null
    if (ply < sans.length) try { move = board.play(sans[ply]).uci } catch { /* the positions stop here */ }
    out.push({ fen, key: positionKey(fenKey(fen)), move })
    if (move === null) return out
  }
}

/** Where a standard game ended. Null if a move can't be read. */
function finalFen(sans: string[], initialFen: string | null): string | null {
  const board = new Board(initialFen ?? STANDARD_START)
  for (const san of sans) {
    try { board.play(san) } catch { return null }
  }
  return board.fen()
}

/**
 * Store a game, for a downloaded player or, with no username, for an event only. A game already
 * stored under another ID (Chess.com archives give a uuid, events often don't) keeps that ID,
 * found by its URL. Returns the ID it is stored under.
 */
export function storeGame(db: Db, site: Site, username: string | null, game: NormalizedGame): string {
  const known = db.prepare('SELECT id FROM games WHERE url = ? AND id <> ? LIMIT 1').get(game.url, game.id)
  const g = known ? { ...game, id: String(known.id) } : { ...game }
  // A standard game from a start that can't be set up can't be replayed or analysed either.
  if (g.rules === 'chess' && !canStart(g.initialFen)) g.rules = 'fromPosition'
  const sans = g.moves.map((m) => m.san)
  const existing = db.prepare('SELECT ply_count FROM games WHERE id = ?').get(g.id)
  const sameMoves = existing !== undefined && Number(existing.ply_count) === g.plyCount
  db.prepare(`
    INSERT INTO games (
      id, site, url, end_time, time_control, time_class, rules, rated,
      white_username, white_rating, white_result, white_accuracy,
      black_username, black_rating, black_result, black_accuracy,
      eco, opening_url, opening_name, termination, ply_count, initial_fen, final_fen,
      tournament, match, pgn, updated_at
    ) VALUES (${Array(27).fill('?').join(', ')})
    ON CONFLICT (id) DO UPDATE SET
      white_result = excluded.white_result, black_result = excluded.black_result,
      white_rating = excluded.white_rating, black_rating = excluded.black_rating,
      white_accuracy = COALESCE(excluded.white_accuracy, games.white_accuracy),
      black_accuracy = COALESCE(excluded.black_accuracy, games.black_accuracy),
      termination = excluded.termination, pgn = excluded.pgn,
      final_fen = COALESCE(excluded.final_fen, games.final_fen),
      updated_at = CASE WHEN (games.white_result, games.black_result, games.white_rating, games.black_rating, games.termination, games.pgn)
          IS NOT (excluded.white_result, excluded.black_result, excluded.white_rating, excluded.black_rating, excluded.termination, excluded.pgn)
        OR (excluded.white_accuracy IS NOT NULL AND excluded.white_accuracy IS NOT games.white_accuracy)
        OR (excluded.black_accuracy IS NOT NULL AND excluded.black_accuracy IS NOT games.black_accuracy)
        THEN excluded.updated_at ELSE games.updated_at END
  `).run(
    g.id, site, g.url, g.endTime, g.timeControl, g.timeClass, g.rules, g.rated === null ? null : Number(g.rated),
    g.white.username, g.white.rating, g.white.result, g.white.accuracy,
    g.black.username, g.black.rating, g.black.result, g.black.accuracy,
    g.eco, g.openingUrl, g.openingName, g.termination, g.plyCount, g.initialFen, g.finalFen ?? (g.rules === 'chess' ? finalFen(sans, g.initialFen) : null),
    g.tournament, g.match, g.pgn, Date.now()
  )
  if (username !== null) {
    db.prepare('INSERT OR IGNORE INTO player_games (site, username, game_id, end_time, time_class, rules) VALUES (?, ?, ?, ?, ?, ?)')
      .run(site, username, g.id, g.endTime, g.timeClass, g.rules)
  }
  if (existing && !sameMoves) {
    // The site has corrected the game: its analysis was of other moves.
    db.prepare('UPDATE games SET ply_count = ?, final_fen = ?, end_time = ?, analysed_at = NULL WHERE id = ?')
      .run(g.plyCount, g.finalFen ?? (g.rules === 'chess' ? finalFen(sans, g.initialFen) : null), g.endTime, g.id)
    db.prepare('UPDATE player_games SET end_time = ? WHERE game_id = ?').run(g.endTime, g.id)
  }

  // A finished game's moves don't change, so a game stored before (by either player) is done.
  if (sameMoves) return g.id
  db.prepare('DELETE FROM moves WHERE game_id = ?').run(g.id)
  db.prepare('DELETE FROM game_phases WHERE game_id = ?').run(g.id)
  const insertMove = db.prepare('INSERT INTO moves (game_id, ply, color, san, clock_ms, spent_ms) VALUES (?, ?, ?, ?, ?, ?)')
  for (const m of g.moves) insertMove.run(g.id, m.ply, m.color, m.san, m.clockMs, m.spentMs)
  db.prepare('DELETE FROM game_positions WHERE game_id = ?').run(g.id)
  // Variant positions follow other rules, so only standard games are indexed.
  if (g.rules !== 'chess') return g.id
  const insertPosition = db.prepare('INSERT INTO game_positions (game_id, ply, key, move) VALUES (?, ?, ?, ?)')
  const positions = gamePositions(sans, g.initialFen)
  positions.forEach((p, ply) => insertPosition.run(g.id, ply, p.key, p.move))
  const phases = divide(positions.map((p) => p.fen))
  db.prepare('INSERT INTO game_phases (game_id, middlegame, endgame) VALUES (?, ?, ?)').run(g.id, phases.middle, phases.end)
  return g.id
}

/** Games no downloaded player and no downloaded event still has. */
export const ORPHAN = 'NOT EXISTS (SELECT 1 FROM player_games WHERE game_id = games.id) AND NOT EXISTS (SELECT 1 FROM event_games WHERE game_id = games.id)'

/** Remove a player and the games only they had. Evaluations are kept: they belong to positions. */
export function deletePlayer(db: Db, site: Site, username: string): { games_deleted: number } {
  const ids = db.prepare('SELECT game_id FROM player_games WHERE site = ? AND username = ?').all(site, username).map((r) => String(r.game_id))
  db.prepare('DELETE FROM player_games WHERE site = ? AND username = ?').run(site, username)
  const orphan = db.prepare(`DELETE FROM games WHERE id = ? AND ${ORPHAN}`)
  let deleted = 0
  for (const id of ids) deleted += Number(orphan.run(id).changes)
  if (site === 'chesscom') db.prepare('DELETE FROM archives WHERE username = ?').run(username)
  else db.prepare('DELETE FROM lichess_downloads WHERE username = ?').run(username)
  db.prepare('DELETE FROM players WHERE site = ? AND username = ?').run(site, username)
  db.prepare("DELETE FROM jobs WHERE username = ? AND json_extract(params_json, '$.site') = ? AND status NOT IN ('queued', 'running', 'cancelling')").run(username, site)
  return { games_deleted: deleted }
}
