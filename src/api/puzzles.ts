/** Lichess puzzles: by ID, at random, by opening or position, and from a player's own games. */
import type * as Api from '../../docs/public/chess-audit-api-types.ts'
import { positionKey } from '../engine/replay.ts'
import { openingTagName, puzzleIndexInfo, type PuzzleIndexInfo } from '../lichess/puzzleIndex.ts'
import { MAX_LOOK, puzzleById, puzzleMatches, puzzleThemeCounts, randomPuzzle, themeName, type Puzzle, type PuzzleFilter } from '../lichess/puzzles.ts'
import { HttpError, type AppContext, type Handler, type Request } from './common.ts'
import type { EndpointId } from './endpoints.ts'
import { plyRange } from './facts.ts'
import { gameFilter, hasWords, lichessData, readPosition } from './lookup.ts'

const puzzle = (base: string, p: Puzzle): Api.Puzzle => ({
  '@id': `${base}/puzzle/${p.id}`,
  url: `https://lichess.org/training/${p.id}`,
  id: p.id, fen: p.fen, moves: p.moves, rating: p.rating, popularity: p.popularity, plays: p.plays, themes: p.themes,
  opening_tags: p.openingTags,
  game_url: p.gameUrl ?? undefined
})

function puzzleIndex(ctx: AppContext): PuzzleIndexInfo {
  const index = puzzleIndexInfo(ctx.db)
  if (!index) throw new HttpError(503, 'The puzzle index has not been built. Run `npm run lichess -- puzzle-index`.')
  return index
}

/** The options every way of finding puzzles shares. */
function readFilter(ctx: AppContext, args: Record<string, string>): PuzzleFilter {
  const db = lichessData(ctx, 'puzzles')
  const [minRating, maxRating] = [Number(args.min_rating), Number(args.max_rating)]
  if (minRating > maxRating) throw new HttpError(400, '"min_rating" is higher than "max_rating".')
  const themes = args.themes?.split(',') ?? []
  const withoutThemes = args.without_themes?.split(',') ?? []
  const known = puzzleThemeCounts(db)
  const unknown = [...themes, ...withoutThemes].filter((t) => !(t in known))
  if (unknown.length) throw new HttpError(400, `Unknown puzzle theme: ${unknown.join(', ')}. GET /puzzles/themes lists them.`)
  const number = (text?: string) => (text === undefined ? undefined : Number(text))
  return { themes, allThemes: args.themes_match === 'all', withoutThemes, minRating, maxRating, minPlays: number(args.min_plays), minPopularity: number(args.min_popularity) }
}

/** An opening tag's place in the puzzle index. */
function readTag(ctx: AppContext, opening: string): number {
  const tag = puzzleIndex(ctx).tags.indexOf(opening)
  if (tag < 0) throw new HttpError(400, `Unknown opening tag "${opening}". GET /puzzles/openings lists them.`)
  return tag
}

/** Puzzle index rows read for one page at most, so a rare theme can't make a request slow. A page can then be short. */
const MAX_SCAN = 20_000

function findPuzzles(ctx: AppContext, { base, args }: Request): Api.PuzzleList {
  if (!args.opening && !args.fen) throw new HttpError(400, 'Give an "opening" or a "fen". For any puzzle, use GET /puzzles/random.')
  const f = readFilter(ctx, args)
  puzzleIndex(ctx)
  const db = lichessData(ctx, 'puzzles')
  const limit = Number(args.limit)
  const [cursorRating, cursorId] = args.cursor ? [Number(args.cursor.split('~')[0]), args.cursor.split('~')[1]] : [-1, '']
  const after = (p: { rating: number; id: string }) => p.rating > cursorRating || (p.rating === cursorRating && p.id > cursorId)
  const found: Puzzle[] = []
  let lastSeen: { rating: number; id: string } | null = null
  let more = false
  if (args.fen) {
    if (args.opening) readTag(ctx, args.opening)
    const key = positionKey(readPosition(args.fen).key)
    const all = ctx.db.prepare('SELECT puzzle_id FROM puzzle_positions WHERE key = ?').all(key).map((r) => puzzleById(db, String(r.puzzle_id)))
      .filter((p) => p !== null && puzzleMatches(f, p) && (!args.opening || p.openingTags.includes(args.opening)) && after(p)) as Puzzle[]
    all.sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1))
    found.push(...all.slice(0, limit))
    more = all.length > limit
    lastSeen = found.at(-1) ?? null
  } else {
    let scanned = 0
    const rows = ctx.db.prepare(`SELECT rating, puzzle_id FROM puzzle_openings WHERE tag = ? AND rating BETWEEN ? AND ?
      AND (rating, puzzle_id) > (?, ?) ORDER BY rating, puzzle_id`).iterate(readTag(ctx, args.opening), f.minRating, f.maxRating, cursorRating, cursorId)
    for (const r of rows) {
      if (found.length === limit || scanned === MAX_SCAN) { more = true; break }
      scanned++
      lastSeen = { rating: Number(r.rating), id: String(r.puzzle_id) }
      const p = puzzleById(db, lastSeen.id)
      if (p && puzzleMatches(f, p)) found.push(p)
    }
  }
  const { cursor: _, ...query } = args
  return {
    puzzles: found.map((p) => puzzle(base, p)),
    next: more && lastSeen ? `${base}/puzzles?${new URLSearchParams({ ...query, cursor: `${lastSeen.rating}~${lastSeen.id}` })}` : undefined
  }
}

function randomPuzzleFor(ctx: AppContext, { base, args }: Request): Api.Puzzle {
  const f = readFilter(ctx, args)
  const db = lichessData(ctx, 'puzzles')
  const exclude = args.exclude?.split(',') ?? []
  let found: Puzzle | null = null
  if (!args.opening) {
    found = randomPuzzle(db, { ...f, exclude })
  } else {
    const tag = readTag(ctx, args.opening)
    const seen = new Set(exclude)
    const near = ctx.db.prepare('SELECT puzzle_id FROM puzzle_openings WHERE tag = ? AND rating BETWEEN ? AND ? ORDER BY rating LIMIT ?')
    // From somewhere in the range, looking further when nothing near there fits. The last try is from the bottom of it.
    for (let attempt = 0; attempt < 6 && !found; attempt++) {
      const start = attempt < 5 ? Math.round(f.minRating + Math.random() * (f.maxRating - f.minRating)) : f.minRating
      const pool = near.all(tag, start, f.maxRating, attempt < 3 ? 200 : MAX_LOOK).map((r) => String(r.puzzle_id)).filter((id) => !seen.has(id))
        .map((id) => puzzleById(db, id)).filter((p): p is Puzzle => p !== null && puzzleMatches(f, p))
      if (pool.length) found = pool[Math.floor(Math.random() * pool.length)]
    }
  }
  if (!found) throw new HttpError(404, 'No puzzle matches.')
  return puzzle(base, found)
}

/** Lichess puzzles whose position came up in a player's games. */
function playerPuzzles(ctx: AppContext, { base, args }: Request): Api.PlayerPuzzles {
  const f = readFilter(ctx, args)
  puzzleIndex(ctx)
  const db = lichessData(ctx, 'puzzles')
  const range = plyRange(args)
  const filter = gameFilter(ctx, args)
  const rows = ctx.db.prepare(`
    SELECT pp.puzzle_id, gp.game_id, MIN(gp.ply) AS ply, g.white_username
    FROM player_games pg JOIN games g ON g.id = pg.game_id
    JOIN game_positions gp ON gp.game_id = g.id AND gp.ply BETWEEN $from_ply AND $to_ply JOIN puzzle_positions pp ON pp.key = gp.key
    WHERE ${filter.where} GROUP BY pp.puzzle_id, gp.game_id`).all({ ...filter.params, from_ply: range.from, to_ply: Math.min(range.to, 1e6) })
  const found = new Map<string, Api.PlayerPuzzles['puzzles'][number]>()
  const left = new Set<string>()
  for (const r of rows) {
    const id = String(r.puzzle_id)
    if (left.has(id)) continue
    let entry = found.get(id)
    if (!entry) {
      const p = puzzleById(db, id)
      if (!p || !puzzleMatches(f, p)) { left.add(id); continue }
      entry = { ...puzzle(base, p), games: [] }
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

export const puzzleHandlers = {
  'lichess/puzzle': (ctx, { base, args }) => {
    const p = puzzleById(lichessData(ctx, 'puzzles'), args.id)
    if (!p) throw new HttpError(404, `There is no puzzle "${args.id}".`)
    return puzzle(base, p)
  },
  'lichess/puzzles': findPuzzles,
  'lichess/puzzle-random': randomPuzzleFor,
  'lichess/player-puzzles': playerPuzzles,
  'lichess/puzzle-themes': (ctx, { args }): Api.PuzzleThemes => ({
    themes: Object.entries(puzzleThemeCounts(lichessData(ctx, 'puzzles')))
      .map(([key, puzzles]) => ({ key, name: themeName(key), puzzles })).filter((t) => hasWords(t.name, args.name)).sort((a, b) => b.puzzles - a.puzzles)
  }),
  'lichess/puzzle-openings': (ctx, { args }): Api.PuzzleOpenings => {
    const index = puzzleIndex(ctx)
    return {
      openings: index.tags.map((key, i) => ({ key, name: openingTagName(key), puzzles: index.counts[i] }))
        .filter((o) => hasWords(o.name, args.name)).sort((a, b) => b.puzzles - a.puzzles)
    }
  }
} satisfies Partial<Record<EndpointId, Handler>>
