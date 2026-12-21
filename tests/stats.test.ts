/** A player's games counted: opening tree, clock use, score loss, puzzles from their positions, and opponents. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeGame } from '../src/chesscom/game.ts'
import type { FinishedGame } from '../src/chesscom/types.ts'
import type { Db } from '../src/db.ts'
import { storeEvaluation } from '../src/engine/evaluations.ts'
import { fenKey, STANDARD_START } from '../src/engine/replay.ts'
import { storeGame } from '../src/games/store.ts'
import { createLichessDb } from '../src/lichess/db.ts'
import { buildPuzzleIndex } from '../src/lichess/puzzleIndex.ts'
import { chesscomGame, withApi } from './helpers.ts'

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
const clocks = (sans: string[], left: number[]) => sans.map((s, i) => `${i % 2 === 0 ? `${i / 2 + 1}. ` : ''}${s} {[%clk 0:0${Math.floor(left[i] / 60)}:${String(left[i] % 60).padStart(2, '0')}]}`).join(' ')

function games(db: Db) {
  const add = (id: string, end: number, white: string, black: string, pgn: string, extra: Partial<FinishedGame> = {}) =>
    storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame(id, white, black, end, { uuid: id, pgn, ...extra })))
  // bob loses as black to alice, and beats her as white; draws carol.
  add('a', 100, 'alice', 'Bob', clocks(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], [178, 170, 176, 150, 175, 130, 174]) + ' 1-0')
  add('b', 200, 'Bob', 'alice', '1. e4 c5 2. Nf3 1-0', { white: { username: 'Bob', rating: 1250, result: 'win', '@id': '' }, black: { username: 'alice', rating: 1180, result: 'resigned', '@id': '' } })
  add('c', 300, 'carol', 'bob', '1. d4 d5 1/2-1/2', { time_class: 'rapid', white: { username: 'carol', rating: 1300, result: 'agreed', '@id': '' }, black: { username: 'bob', rating: 1200, result: 'agreed', '@id': '' } })
}

test('opening tree: both sides’ moves, the player’s results, pruned and from any position', () => withApi(async (get, { db }) => {
  games(db)
  const { body } = await get('/player/chesscom/bob/tree?depth=2')
  assert.deepEqual([body.games, body.wins, body.draws, body.losses], [3, 1, 1, 1])
  assert.deepEqual(body.moves.map((m: { san: string; games: number }) => [m.san, m.games]), [['e4', 2], ['d4', 1]])
  assert.deepEqual(body.moves[0].moves.map((m: { san: string; wins: number; losses: number }) => [m.san, m.wins, m.losses]), [['e5', 0, 1], ['c5', 1, 0]], 'equal counts: in the order first played')
  assert.equal(body.moves[0].moves[0].moves.length, 0, 'depth 2')
  assert.deepEqual((await get('/player/chesscom/bob/tree?min_games=2')).body.moves.map((m: { san: string }) => m.san), ['e4'])
  assert.deepEqual((await get('/player/chesscom/bob/tree?colour=white')).body.games, 1)
  const from = (await get(`/player/chesscom/bob/tree?fen=${encodeURIComponent(AFTER_E4_E5)}&depth=1`)).body
  assert.deepEqual([from.games, from.moves.map((m: { san: string }) => m.san)], [1, ['Bc4']])
}))

test('clock use: time spent for the player and the opponent, by phase and by time left', () => withApi(async (get, { db }) => {
  games(db)
  const { body } = await get('/player/chesscom/bob/clock')
  assert.equal(body.games, 1, 'only game a has clocks')
  assert.equal(body.player.moves, 3)
  assert.equal(body.opponent.moves, 4)
  // bob's moves took 10, 20 and 20 s: his clock read 170, 150 and 130 after them, from a 180 s start with no increment.
  assert.deepEqual([body.player.median_ms, body.player.p10_ms, body.player.p90_ms], [20000, 10000, 20000])
  assert.equal(body.player.by_phase.opening.moves, 3)
  assert.equal(body.player.by_time_left.find((b: { from_percent: number }) => b.from_percent === 75).moves, 3)
}))

test('score loss: centipawns lost against the best line, capped, in buckets, for both sides', () => withApi(async (get, { db }) => {
  games(db)
  db.prepare("UPDATE games SET analysed_at = 1 WHERE id = 'b'").run()
  const line = (cp: number | null, mate: number | null, pv: string) => ({ multipv: 1, cp, mate, wdl: null, depth: 10, seldepth: 10, pv: [pv] })
  const store = (fen: string, lines: ReturnType<typeof line>[]) => storeEvaluation(db, fenKey(fen), 'sf', { bestmove: lines[0].pv[0], lines, nodes: 50_000, depth: 10, timeMs: 1 })
  store(STANDARD_START, [line(30, null, 'e2e4'), line(25, null, 'd2d4')]) // bob plays the best: 0
  store(AFTER_E4, [line(-20, null, 'c7c5'), line(-25, null, 'e7e5')]) // alice plays the best: 0
  const afterC5 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
  store(afterC5, [line(null, 3, 'd1h5'), line(40, null, 'b1c3')]) // Nf3 isn't ranked: scored from the next position
  store('rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', [line(-30, null, 'd7d6'), line(-35, null, 'b8c6')])
  const { body } = await get('/player/chesscom/bob/score-loss?edges=0,1,100&by=time_class')
  assert.equal(body.games, 1)
  assert.equal(body.player.moves, 2)
  assert.deepEqual(body.player.counts, [1, 0, 1], 'e4: 0; Nf3: mate counts as 1000, minus 30 = 970')
  assert.equal(body.player.mean_cp, 485)
  assert.deepEqual(body.opponent.counts, [1, 0, 0])
  assert.deepEqual(Object.keys(body.player.groups), ['blitz'])
  assert.equal((await get('/player/chesscom/bob/score-loss?edges=10,5')).status, 400)
}))

test('puzzles from a player’s games: by the position the solver faces, and who the solver was', () => withApi(async (get, { db, lichess }) => {
  games(db)
  const add = lichess!.prepare('INSERT INTO puzzles VALUES (?, ?, ?, ?, 75, 90, 500, ?, NULL, ?)')
  add.run('p1', STANDARD_START, 'e2e4 e7e5', 1300, 'opening', '') // faces bob after 1.e4 in games a and b... b is bob as white
  add.run('p2', AFTER_E4, 'e7e5 f1c4', 1500, 'short', '') // faces white after 1...e5: alice in game a
  add.run('p3', AFTER_E4, 'g7g5 d2d4', 1100, 'short', '') // never reached
  lichess!.prepare("INSERT INTO meta VALUES ('puzzles', ?)").run(JSON.stringify({ puzzles: 3, themes: { opening: 1, short: 2 }, importedAt: 1000 }))
  assert.equal((await get('/player/chesscom/bob/puzzles')).status, 503, 'index not built')
  buildPuzzleIndex(db, lichess!)
  const { body } = await get('/player/chesscom/bob/puzzles')
  assert.deepEqual(body.puzzles.map((p: { id: string; games: { id: string; solver: string }[] }) => [p.id, p.games.map((g) => `${g.id}:${g.solver}`).sort()]),
    [['p1', ['a:player', 'b:opponent']], ['p2', ['a:opponent']]])
  assert.deepEqual((await get('/player/chesscom/bob/puzzles?solver=player')).body.puzzles.map((p: { id: string }) => p.id), ['p1'])
  assert.deepEqual((await get('/player/chesscom/bob/puzzles?themes=short')).body.puzzles.map((p: { id: string }) => p.id), ['p2'])
}, { lichess: createLichessDb(':memory:') }))

test('opponents and head to head', () => withApi(async (get, { db }) => {
  games(db)
  const { body } = await get('/player/chesscom/bob/opponents')
  assert.deepEqual(body.opponents.map((o: { username: string; games: number; wins: number; losses: number }) => [o.username, o.games, o.wins, o.losses]),
    [['alice', 2, 1, 1], ['carol', 1, 0, 0]])
  assert.deepEqual([body.opponents[0].rating, body.opponents[0].mean_rating], [1180, 1190])
  assert.equal(body.opponents[0].player, undefined, 'alice is not downloaded')
  assert.deepEqual((await get('/player/chesscom/bob/opponents?min_games=2')).body.opponents.length, 1)
  const { body: h2h } = await get('/player/chesscom/bob/vs/Alice')
  assert.deepEqual([h2h.games, h2h.wins, h2h.losses, h2h.as_white.wins, h2h.as_black.losses], [2, 1, 1, 1, 1])
  assert.deepEqual(h2h.recent.map((g: { id: string }) => g.id), ['b', 'a'])
  assert.deepEqual(Object.keys(h2h.by_time_class), ['blitz'])
  assert.equal((await get('/player/chesscom/bob/vs/nobody')).body.games, 0)
}))
