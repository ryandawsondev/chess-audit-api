import type { NormalizedGame } from '../games/store.ts'
import type { FinishedGame } from './types.ts'
import { parsePgn, parseTimeControl, timeSpent } from './pgn.ts'

/** The opening name from a Chess.com openings URL, e.g. ".../Modern-Defense-3.Nc3-Bg7" → "Modern Defense 3.Nc3 Bg7". */
export function openingNameFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const slug = url.split('/openings/')[1]
  if (!slug) return null
  return decodeURIComponent(slug)
    .replace(/-/g, ' ')
    .replace(/\bO O O\b/g, 'O-O-O')
    .replace(/\bO O\b/g, 'O-O')
    .trim()
}

/** Stable id: the game's uuid, or the numeric id at the end of its URL for older games. */
export function gameId(game: FinishedGame): string {
  return game.uuid ?? game.url.split('/').filter(Boolean).slice(-2).join(':')
}

export function normalizeGame(game: FinishedGame): NormalizedGame {
  const { headers, moves } = parsePgn(game.pgn ?? '')
  const tc = parseTimeControl(game.time_control)
  const spent = timeSpent(moves, tc)
  const openingUrl = game.eco ?? headers.ECOUrl ?? null
  const initialFen = game.initial_setup ?? headers.FEN ?? null

  return {
    id: gameId(game),
    url: game.url,
    endTime: game.end_time,
    startTime: game.start_time ?? null,
    timeControl: game.time_control,
    timeClass: game.time_class,
    rules: game.rules,
    rated: game.rated ?? null,
    white: {
      username: game.white.username,
      rating: game.white.rating,
      result: game.white.result,
      accuracy: game.accuracies?.white ?? null
    },
    black: {
      username: game.black.username,
      rating: game.black.rating,
      result: game.black.result,
      accuracy: game.accuracies?.black ?? null
    },
    eco: headers.ECO ?? null,
    openingUrl,
    openingName: openingNameFromUrl(openingUrl),
    termination: headers.Termination ?? null,
    plyCount: moves.length,
    initialFen,
    finalFen: game.fen,
    tournament: game.tournament ?? null,
    match: game.match ?? null,
    pgn: game.pgn ?? '',
    moves: moves.map((m, i) => ({ ...m, spentMs: spent[i] }))
  }
}
