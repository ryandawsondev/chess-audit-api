/** Options that let the caller choose: which games, which positions, what a reply contains, and how openings are named. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FinishedGame } from '../src/chesscom/types.ts'
import type { Db } from '../src/db.ts'
import { analyseGames } from '../src/engine/analyse.ts'
import { storeEvaluation } from '../src/engine/evaluations.ts'
import { fenKey, replay } from '../src/engine/replay.ts'
import { gamesToAnalyse } from '../src/jobs/run.ts'
import { createLichessDb } from '../src/lichess/db.ts'
import { parseOpeningsTsv, storeOpenings } from '../src/lichess/openings.ts'
import { addGame, withApi } from './helpers.ts'

const P = '/player/chesscom/bob'
const q = encodeURIComponent
const ids = (body: any) => body.games.map((g: any) => g.id)
const player = (username: string, result: string) => ({ username, rating: 1200, result, '@id': '' }) as FinishedGame['white']

/** Four games in one sitting, then one a day later. a: MATE, lost as black. */
function games(db: Db) {
  addGame(db, 'a', 1000)
  addGame(db, 'b', 1500, { pgn: '1. e4 c5 2. Nf3 0-1', white: player('carol', 'resigned'), black: player('bob', 'win') })
  addGame(db, 'c', 2000, { pgn: '1. d4 d5 1/2-1/2', white: player('Bob', 'agreed'), black: player('alice', 'agreed'), time_class: 'rapid', time_control: '600' })
  addGame(db, 'd', 2500, { pgn: '1. e4 e5 2. Nf3 0-1', white: player('Bob', 'timeout'), black: player('alice', 'win') })
  addGame(db, 'e', 90_000, { pgn: '1. e4 e5 1-0', white: player('Bob', 'win'), black: player('alice', 'timeout') })
}
const evaluate = (db: Db, fen: string, cp: number, best = 'a2a3') =>
  storeEvaluation(db, fenKey(fen), 'sf', { bestmove: best, nodes: 50_000, depth: 10, timeMs: 1, lines: [{ multipv: 1, cp, mate: null, wdl: null, depth: 10, seldepth: 10, pv: [best] }] } as never)
const fensOf = (sans: string) => replay(sans.split(' '), null).positions.map((p) => p.fen)

test('filters: colour, result, opponent, length and the latest games, on every endpoint', () => withApi(async (get, { db }) => {
  games(db)
  const list = async (query: string) => ids((await get(`${P}/games?${query}`)).body)
  assert.deepEqual(await list('colour=white'), ['e', 'd', 'c'])
  assert.deepEqual(await list('result=win'), ['e', 'b'])
  assert.deepEqual(await list('result=draw'), ['c'])
  assert.deepEqual(await list('result=loss'), ['d', 'a'])
  assert.deepEqual(await list('opponent=Carol'), ['b'])
  assert.deepEqual(await list('min_plies=3&max_plies=3'), ['d', 'b'])
  assert.deepEqual(await list('colour=white&last=2'), ['e', 'd'], 'the latest of what the other filters leave')
  const page = (await get(`${P}/games?last=3&limit=2`)).body
  assert.deepEqual([ids(page), ids((await get(page.next)).body)], [['e', 'd'], ['c']], 'pages stay within the latest games')
  assert.equal((await get(`${P}/games/export?format=csv&last=2`)).text.trim().split('\r\n').length, 3)
  assert.equal((await get(`${P}/tree?last=2`)).body.games, 2)
  assert.equal((await get(`${P}/vs/alice?last=1`)).body.games, 1)
  // The position isn't a filter here: of the latest 4 games, one had e4 played against the player.
  assert.equal((await get(`${P}/moves?last=4&fen=${q(fensOf('e4')[1])}`)).body.games, 1)
}))

test('games: moves, positions, phases and PGN on request, as far as asked', () => withApi(async (get, { db }) => {
  games(db)
  const plain = (await get(`${P}/games`)).body.games[4]
  for (const name of ['moves', 'phases', 'pgn', 'lichess_opening']) assert.equal(name in plain, false)
  const a = (await get(`${P}/games?include=fens,phases,pgn&to_ply=2`)).body.games[4]
  assert.deepEqual(a.moves.map((m: any) => [m.ply, m.san, m.spent_ms, m.fen]), [['e4', 0], ['e5', 1000]].map(([san, ms], i) => [i + 1, san, ms, fensOf('e4 e5')[i + 1]]))
  assert.deepEqual(a.phases, {})
  assert.match(a.pgn, /Qxf7#/)
  assert.equal((await get('/game/a?to_ply=3')).body.moves.length, 3)
  assert.equal('fen' in (await get('/game/a')).body.moves[0], false)
}))

test('results in groups: endings, what came before, and local time', () => withApi(async (get, { db }) => {
  games(db)
  const by = async (query: string) => (await get(`${P}/results?${query}`)).body
  const ending = await by('by=ending')
  assert.deepEqual([ending.games, ending.wins, ending.draws, ending.losses], [5, 2, 1, 2])
  assert.deepEqual(Object.fromEntries(ending.groups.map((g: any) => [g.key, [g.wins, g.draws, g.losses]])),
    { timeout: [1, 0, 1], resigned: [1, 0, 0], checkmated: [0, 0, 1], agreed: [0, 1, 0] }, 'a win counts under the code of the side that lost')
  const keys = (r: any) => Object.fromEntries(r.groups.map((g: any) => [g.key, g.games]))
  assert.deepEqual(keys(await by('by=previous')), { first: 2, loss_1: 1, win_1: 1, draw_1: 1 })
  assert.deepEqual(keys(await by('by=previous&time_class=rapid')), { win_1: 1 }, 'games left out by the filters still come before')
  assert.deepEqual(keys(await by('by=previous&session_gap=100')), { first: 5 })
  assert.deepEqual(keys(await by('by=hour')), { 0: 4, 1: 1 })
  assert.deepEqual(keys(await by('by=weekday&time_zone=America/New_York')), { Wed: 4, Thu: 1 }, '1 January 1970 was a Thursday')
  assert.equal((await get(`${P}/results?by=hour&time_zone=Nowhere/Else`)).status, 400)
}))

test('openings: named by either rule, by family, with the win chance at a ply', () => {
  const lichess = createLichessDb(':memory:')
  storeOpenings(lichess, parseOpeningsTsv(['eco\tname\tpgn', 'B00\tKing\'s Pawn\t1. e4', 'C20\tOpen Game\t1. e4 e5', 'C20\tOpen Game: Quiet Line\t1. e4 e5 2. d3 d6 3. a3', 'D00\tOdd Game: Side Line\t1. d4 d5'].join('\n')).lines, 'test')
  lichess.prepare("INSERT OR REPLACE INTO meta VALUES ('openings', '{\"importedAt\":1000,\"lines\":4}')").run()
  return withApi(async (get, { db }) => {
    games(db)
    // Leaves the list with 2. a3, then comes back to the named position by another order.
    addGame(db, 'f', 95_000, { pgn: '1. e4 e5 2. a3 d6 3. d3 1-0', white: player('Bob', 'win'), black: player('alice', 'resigned') })
    const named = async (query: string) => (await get(`${P}/openings?${query}`)).body
    const names = (r: any) => Object.fromEntries(r.openings.map((o: any) => [o.name, o.games]))
    assert.deepEqual(names(await named('')), { 'Open Game': 4, 'Odd Game: Side Line': 1, "King's Pawn": 1 }, 'a, d, e and f are open games; b left after 1. e4')
    assert.deepEqual(names(await named('opening_rule=last')), { 'Open Game': 3, 'Open Game: Quiet Line': 1, 'Odd Game: Side Line': 1, "King's Pawn": 1 })
    const family = await named('by=family&opening_rule=last&min_games=1')
    assert.deepEqual(names(family), { 'Open Game': 4, 'Odd Game': 1, "King's Pawn": 1 })
    assert.equal(fenKey(family.openings.find((o: any) => o.name === 'Odd Game').fen), fenKey(fensOf('d4 d5')[2]), 'a family without a line of its own')
    assert.deepEqual((await get('/game/f?include=lichess_opening')).body.lichess_opening, { eco: 'C20', name: 'Open Game', ply: 2 })
    assert.equal((await get('/game/f?include=lichess_opening&opening_rule=last')).body.lichess_opening.ply, 5)

    evaluate(db, fensOf('e4 e5')[2], 0)
    evaluate(db, fensOf('d4 d5')[2], 1000)
    const open = (await named('at_ply=2')).openings
    const at = Object.fromEntries(open.map((o: any) => [o.name, [o.evaluated, o.mean_win_chance]]))
    assert.deepEqual(at['Open Game'], [4, 50])
    assert.deepEqual(at["King's Pawn"], [0, undefined])
    assert.ok(at['Odd Game: Side Line'][1] > 97, 'White is winning and the player is White')
    const moves = (await get(`${P}/moves?at_ply=2&fen=${q(fensOf('e4')[1])}`)).body
    assert.deepEqual(moves.moves.map((m: any) => [m.san, m.evaluated, m.mean_ms]), [['c5', 0, undefined], ['e5', 1, 1000]])
  }, { lichess })
})

test('part of a game: analysed as far as asked, not marked analysed, and shown with partial', () => withApi(async (get, { db }) => {
  games(db)
  const all = fensOf('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#')
  all.slice(0, 3).forEach((fen, i) => evaluate(db, fen, i * 10))
  // No engine: this works only because nothing outside the range needs one.
  const run = (options: object) => analyseGames(db, null, ['a'], { enginePath: null, engines: 1, tablebase: false, ...options })
  assert.deepEqual(await run({ toPly: 2 }), { games_analysed: 0, games_partly_analysed: 1, games_failed: 0, positions_searched: 0, tablebase_failed: 0 })
  assert.equal((await get('/game/a')).body.analysed, false)
  await assert.rejects(run({ toPly: 3 }), /Stockfish not found/)
  assert.equal((await get('/game/a/analysis')).status, 404)

  const part = (await get('/game/a/analysis?partial=true&from_ply=1&to_ply=3&include=win_chances,clock')).body
  assert.equal('analysed_at' in part, false)
  assert.deepEqual(part.positions.map((p: any) => [p.ply, p.move.san, p.move.spent_ms, p.evaluations.length]), [[1, 'e5', 1000, 0], [2, 'Bc4', 2000, 0], [3, 'Nc6', 2000, 0]])
  assert.deepEqual([part.win_chances.length, part.win_chances[2]], [3, null])
  assert.ok(part.win_chances[0] < 50 && part.win_chances[1] > 50, 'White’s view, whoever is to move')
  assert.equal((await get('/game/a/analysis?partial=true&from_ply=3&to_ply=2')).status, 400)
  assert.equal((await get(`${P}/analyses`)).text, '')
  assert.equal((await get(`${P}/analyses?partial=true&to_ply=2`)).text.trim().split('\n').length, 5)

  all.slice(3, 7).forEach((fen) => evaluate(db, fen, 0))
  assert.equal((await run({ toPly: 7 })).games_analysed, 1, 'a range covering the whole game is a whole analysis')
}))

test('analysis jobs: chosen by filter or by list', () => withApi(async (get, { db }) => {
  games(db)
  const post = (path: string, body?: string) => get(path, { method: 'POST', body })
  const job = (await post(`${P}/analysis?colour=white&min_plies=3&to_ply=20&tablebase=false`)).body
  assert.deepEqual(job.params, { filters: { colour: 'white', min_plies: '3' }, limit: 100, site: 'chesscom', tablebase: false, to_ply: 20, username: 'bob' })
  assert.deepEqual(gamesToAnalyse(db, job.params), ['d'])
  const reached = (await post(`${P}/analysis?fen=${q(fensOf('e4 e5')[2])}&time_class=blitz&limit=2`)).body
  assert.deepEqual(gamesToAnalyse(db, reached.params), ['e', 'd'])
  assert.deepEqual((await post(`${P}/analysis`)).body.params, { limit: 100, site: 'chesscom', username: 'bob' }, 'nothing extra when nothing is asked')

  const listed = await post('/games/analysis?to_ply=4', 'c\na\n\nc\n')
  assert.equal(listed.status, 202)
  assert.equal(listed.body.params.games, 2)
  assert.deepEqual(gamesToAnalyse(db, listed.body.params, listed.body.id), ['c', 'a'], 'in the order given, once each')
  assert.equal((await post('/games/analysis?to_ply=4', 'c\na')).body.id, listed.body.id)
  assert.equal((await post('/games/analysis', 'a\nnope')).status, 404)
  assert.equal((await post('/games/analysis', '')).status, 400)
}))

test('score loss: win chance, and only the moves asked for', () => withApi(async (get, { db }) => {
  games(db)
  db.prepare("UPDATE games SET analysed_at = 1 WHERE id = 'a'").run()
  // bob (black) plays e5, Nc6 and Nf6. Black's best is worth 0, 0 and -100; after Nf6 he is mated.
  const cps = [0, 0, 0, 0, 200, -100, 1000]
  fensOf('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#').slice(0, 7).forEach((fen, i) => evaluate(db, fen, cps[i], 'h7h6'))
  const loss = async (query: string) => (await get(`${P}/score-loss?${query}`)).body
  const all = await loss('unit=win_chance&edges=0,5,15')
  assert.deepEqual([all.unit, all.player.moves, all.player.counts], ['win_chance', 3, [1, 0, 2]], 'Nc6 and Nf6 lose 18 and 38')
  assert.equal('mean_cp' in all.player, false)
  assert.equal((await loss('from_ply=3&to_ply=3')).player.moves, 1)
  assert.equal((await loss('max_win_chance=45')).player.moves, 1, 'only Nf6 was played from a worse position')
  assert.equal((await loss('min_win_chance=45')).player.moves, 2)
  // bob's clock read 180, 179 and 177 before his moves.
  assert.equal((await loss('min_clock=179')).player.moves, 2)
  assert.equal((await loss('max_clock=179')).player.moves, 1)
  assert.equal((await loss('skip_book=true')).code, 503, 'no openings imported')
}))

test('clock use: a range of moves, and bands of the caller’s choosing', () => withApi(async (get, { db }) => {
  games(db)
  const { body } = await get(`${P}/clock?from_ply=2&edges=0,50`)
  assert.deepEqual([body.player.moves, body.opponent.moves], [2, 3])
  assert.deepEqual(body.player.by_time_left.map((b: any) => [b.from_percent, b.to_percent, b.moves]), [[0, 50, 0], [50, 100, 2]])
}))
