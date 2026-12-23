/**
 * Choosing a player's games. Every endpoint about a player's games, and the analysis jobs, take the
 * same filters, so any of them can be asked about the same games.
 */
import { DRAW_RESULTS } from './store.ts'

export type SqlValue = string | number | bigint | null

/** Conditions on `player_games pg JOIN games g`, with their parameters. */
export interface GameFilter { where: string; params: Record<string, SqlValue> }

/** The result code of the player whose game it is. */
export const MY_RESULT = 'CASE WHEN lower(g.white_username) = pg.username THEN g.white_result ELSE g.black_result END'
/** Leaves out aborted games, which nobody won, drew or lost. */
export const PLAYED = `(${MY_RESULT}) IS NOT 'aborted'`
/** The order `last` and the lists count games in: newest first. */
export const NEWEST = 'pg.end_time DESC, pg.game_id DESC'

/** How a game ended: the code of the side that didn't win, since the winner's is only `win`. */
export const ENDING = `CASE WHEN ${MY_RESULT} <> 'win' THEN ${MY_RESULT} WHEN lower(g.white_username) = pg.username THEN g.black_result ELSE g.white_result END`

const drawList = [...DRAW_RESULTS].map((r) => `'${r}'`).join(', ')
const OUTCOME: Record<string, string> = {
  win: `${MY_RESULT} = 'win'`,
  draw: `${MY_RESULT} IN (${drawList})`,
  loss: `${MY_RESULT} NOT IN ('win', 'aborted', ${drawList})`
}

/** A comma-separated parameter as a list SQLite can read. */
const listOf = (text: string) => JSON.stringify(text.split(','))
/** The player's own rating or their opponent's. */
const ratingOf = (own: boolean) => `(CASE WHEN lower(g.white_username) = pg.username THEN g.${own ? 'white' : 'black'}_rating ELSE g.${own ? 'black' : 'white'}_rating END)`

/** `position` is the key of the position in `fen`. `skip` and `last` are applied to what the other filters leave. */
export function buildFilter(args: Record<string, string>, position: bigint | null = null): GameFilter {
  const player = ['pg.site = $site', 'pg.username = $username']
  const where = [...player]
  const params: Record<string, SqlValue> = { site: args.site, username: args.username }
  const add = (condition: string, name?: string, value?: SqlValue) => {
    where.push(condition)
    if (name) params[name] = value!
  }
  if (args.time_class) add('pg.time_class IN (SELECT value FROM json_each($time_class))', 'time_class', listOf(args.time_class))
  if (args.time_control) {
    // Lichess writes 180+0 where Chess.com writes 180.
    const controls = args.time_control.split(',').map((tc) => tc.replace(/\+0$/, ''))
    add('g.time_control IN (SELECT value FROM json_each($time_control))', 'time_control', JSON.stringify(controls.flatMap((tc) => (tc.includes('+') ? [tc] : [tc, `${tc}+0`]))))
  }
  if (args.rated) add('g.rated = $rated', 'rated', Number(args.rated === 'true'))
  if (args.colour) add(`lower(g.${args.colour === 'white' ? 'white' : 'black'}_username) = pg.username`)
  if (args.result) add(`(${args.result.split(',').map((r) => OUTCOME[r]).join(' OR ')})`)
  if (args.ending) add(`(${ENDING}) IN (SELECT value FROM json_each($ending))`, 'ending', listOf(args.ending))
  if (args.rules) add('lower(g.rules) IN (SELECT value FROM json_each($rules))', 'rules', listOf(args.rules))
  if (args.eco) add("g.eco LIKE $eco || '%'", 'eco', args.eco)
  for (const [name, own] of [['player', true], ['opponent', false]] as const) {
    if (args[`min_${name}_rating`]) add(`${ratingOf(own)} >= $min_${name}_rating`, `min_${name}_rating`, Number(args[`min_${name}_rating`]))
    if (args[`max_${name}_rating`]) add(`${ratingOf(own)} <= $max_${name}_rating`, `max_${name}_rating`, Number(args[`max_${name}_rating`]))
  }
  if (args.opponent) add('(CASE WHEN lower(g.white_username) = pg.username THEN lower(g.black_username) ELSE lower(g.white_username) END) = $opponent', 'opponent', args.opponent)
  if (args.min_plies) add('g.ply_count >= $min_plies', 'min_plies', Number(args.min_plies))
  if (args.max_plies) add('g.ply_count <= $max_plies', 'max_plies', Number(args.max_plies))
  if (args.analysed) add(args.analysed === 'true' ? 'g.analysed_at IS NOT NULL' : 'g.analysed_at IS NULL')
  if (args.from) add('pg.end_time >= $from', 'from', Number(args.from))
  if (args.to) add('pg.end_time < $to', 'to', Number(args.to))
  if (args.analysed_after) add('g.analysed_at >= $analysed_after', 'analysed_after', Number(args.analysed_after) * 1000)
  if (args.updated_after) add('COALESCE(g.updated_at, g.analysed_at, 0) >= $updated_after', 'updated_after', Number(args.updated_after) * 1000)
  if (position !== null) add('EXISTS (SELECT 1 FROM game_positions gp WHERE gp.game_id = pg.game_id AND gp.key = $position)', 'position', position)
  if (!args.last && !args.skip) return { where: where.join(' AND '), params }
  Object.assign(params, { last: args.last ? Number(args.last) : -1, skip: Number(args.skip ?? 0) })
  return {
    where: `${player.join(' AND ')} AND pg.game_id IN (SELECT pg.game_id FROM player_games pg JOIN games g ON g.id = pg.game_id
      WHERE ${where.join(' AND ')} ORDER BY ${NEWEST} LIMIT $last OFFSET $skip)`,
    params
  }
}

/** Which of an event's games, as conditions on `event_games eg JOIN games g`. */
export function buildEventFilter(args: Record<string, string>): GameFilter {
  const where = ['eg.type = $type', 'eg.event_id = $id']
  const params: Record<string, SqlValue> = { type: args.type, id: args.id }
  for (const [name, column] of [['round', 'round'], ['group', 'grp'], ['board', 'board']]) {
    if (!args[name]) continue
    where.push(`eg.${column} = $${name}`)
    params[name] = Number(args[name])
  }
  if (args.username) {
    where.push('(lower(g.white_username) = $username OR lower(g.black_username) = $username)')
    params.username = args.username
  }
  if (args.analysed) where.push(args.analysed === 'true' ? 'g.analysed_at IS NOT NULL' : 'g.analysed_at IS NULL')
  return { where: where.join(' AND '), params }
}
