/** Deeper searches, game phases and the other engine extras. The Stockfish tests are skipped when it isn't installed. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PubApiClient } from '../src/chesscom/client.ts'
import { normalizeGame } from '../src/chesscom/game.ts'
import { stockfishPath } from '../src/config.ts'
import { openDb } from '../src/db.ts'
import { evaluationsOf, isCovered, stockfishEvaluations, storeEvaluation } from '../src/engine/evaluations.ts'
import { Evaluator } from '../src/engine/evaluator.ts'
import { fenKey } from '../src/engine/replay.ts'
import { storeGame } from '../src/games/store.ts'
import { claimNext, enqueue, getJob } from '../src/jobs/queue.ts'
import { gamesToAnalyse, runJob } from '../src/jobs/run.ts'
import { fileURLToPath } from 'node:url'
import { ratingBand } from '../src/api/games.ts'
import { backrankSparse, divide, mixedness, parseBoard, phaseAt } from '../src/engine/divider.ts'
import { Maia } from '../src/engine/maia.ts'
import { winChance, winChanceFromCp } from '../src/engine/winChance.ts'
import { chesscomGame, withApi } from './helpers.ts'

const enginePath = stockfishPath()
const line = (cp: number, move: string) => ({ multipv: 1, cp, mate: null, wdl: null, depth: 10, seldepth: 10, pv: [move] })

test('deeper searches are kept beside the usual one, deepest first, and count only when deep enough', () => {
  const db = openDb(':memory:')
  const key = fenKey('4k3/8/8/8/8/8/8/4K2R w K - 0 1')
  storeEvaluation(db, key, 'sf', { bestmove: 'h1h8', lines: [line(500, 'h1h8')], nodes: 50_000, depth: 12, timeMs: 1 })
  assert.equal(isCovered(evaluationsOf(db, null, key), 1_000_000), false)
  storeEvaluation(db, key, 'sf', { bestmove: 'h1h7', lines: [line(600, 'h1h7')], nodes: 1_000_000, depth: 20, timeMs: 1 }, 1_000_000)
  assert.deepEqual(stockfishEvaluations(db, key).map((e) => e.nodes), [1_000_000, 50_000])
  assert.equal(isCovered(evaluationsOf(db, null, key), 1_000_000), true)
  assert.equal(isCovered(evaluationsOf(db, null, key), 5_000_000), false)

  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
  db.prepare("UPDATE games SET analysed_at = 1").run()
  assert.deepEqual(gamesToAnalyse(db, { site: 'chesscom', username: 'bob' }), [], 'analysed already')
  assert.deepEqual(gamesToAnalyse(db, { site: 'chesscom', username: 'bob', nodes: 1_000_000 }), ['a'], 'deeper: again')
  db.close()
})

test('deeper requests are their own jobs; the usual budget is left out of the job', () => withApi(async (get, { db }) => {
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
  const usual = (await get('/game/a/analysis', { method: 'POST' })).body
  const deep = (await get('/game/a/analysis?nodes=1000000', { method: 'POST' })).body
  assert.deepEqual([usual.params, deep.params], [{ game_id: 'a' }, { game_id: 'a', nodes: 1000000 }])
  assert.notEqual(usual.id, deep.id)
  assert.equal((await get('/game/a/analysis?nodes=123', { method: 'POST' })).status, 400)
}))

test('a deeper analysis searches each position again at that budget', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
  const ctx = { db, lichess: null, client: new PubApiClient({ userAgent: 'test' }), enginePath, engines: 2, stopping: () => false, tablebase: false }
  enqueue(db, 'analysis', { game_id: 'a' })
  await runJob(ctx, claimNext(db, 'analysis')!)
  const { job } = enqueue(db, 'analysis', { game_id: 'a', nodes: 250_000 })
  await runJob(ctx, claimNext(db, 'analysis')!)
  assert.equal(getJob(db, job.id)!.result!.positions_searched, 7)
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM deep_evals WHERE nodes = 250000').get()!.n), 7)

  const evaluator = new Evaluator(db, enginePath!)
  const fen = '4k3/8/8/8/8/8/8/4K2R w K - 0 1'
  await evaluator.ensure(fen, 250_000)
  await evaluator.ensure(fen, 250_000)
  assert.deepEqual(stockfishEvaluations(db, fenKey(fen)).map((e) => e.nodes), [250_000])
  await evaluator.close()
  db.close()
})

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

test('divide: opening until development, endgame by piece count, not points (Lichess)', () => {
  const developed = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N1Q/PPPP1PPP/R4RK1 b kq - 6 5'
  const fourMinorsEach = '2b1kb2/pp3ppp/2n2n2/8/8/2N2N2/PP3PPP/2B1KB2 w - - 0 30'
  const queenAndRookEach = '3qk2r/pp3ppp/8/8/8/8/PP3PPP/3QK2R w - - 0 40'
  assert.equal(mixedness(parseBoard(START)), 0)
  assert.equal(backrankSparse(parseBoard(developed)), true)
  const d = divide([START, START, developed, fourMinorsEach, queenAndRookEach])
  assert.deepEqual(d, { middle: 2, end: 4 })
  assert.deepEqual([0, 1, 2, 3, 4].map((ply) => phaseAt(ply, d)), ['opening', 'opening', 'middlegame', 'middlegame', 'endgame'])
  assert.deepEqual(divide([START, queenAndRookEach]), { middle: null, end: 1 }, 'straight to the endgame')
})

test('game analysis: phases, and win chances only when asked', () => withApi(async (get, { db }) => {
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
  db.prepare("UPDATE games SET analysed_at = 1").run()
  const key = fenKey(START)
  storeEvaluation(db, key, 'sf', { bestmove: 'e2e4', lines: [line(30, 'e2e4'), { ...line(-2000, 'g1h3'), multipv: 2 }], nodes: 50_000, depth: 12, timeMs: 1 })
  const { body: plain } = await get('/game/a/analysis')
  assert.deepEqual(plain.phases, {}, 'never left the opening')
  assert.deepEqual(new Set(plain.positions.map((p: { phase: string }) => p.phase)), new Set(['opening']))
  assert.equal('win_chance' in plain.positions[0].evaluations[0].lines[0], false)
  const { body: win } = await get('/game/a/analysis?win_chance=true')
  const [best, worst] = win.positions[0].evaluations[0].lines
  assert.equal(best.win_chance, Math.round(winChanceFromCp(30) * 100) / 100)
  assert.equal(worst.win_chance, Math.round(winChanceFromCp(-1000) * 100) / 100, 'past 1000 counts as 1000')
  assert.equal(win.positions[0].move.score.win_chance, best.win_chance)
  assert.equal(win.positions[6].move.score.win_chance, 100, 'Qxf7# mates')
  assert.equal(winChance({ mate: -3 }), 0)
}))

test('a game’s moves through Maia-2: probability and rank of each move played, kept for next time', async () => {
  const maia = new Maia(process.execPath, [fileURLToPath(new URL('./fixtures/fake-maia.mjs', import.meta.url))])
  try {
    await withApi(async (get, { db }) => {
      storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
      const { body } = await get('/game/a/human-moves?black_rating=1500&top=1')
      assert.deepEqual([body.model, body.ratings], ['Maia-2 blitz', { white: 1200, black: 1500 }])
      assert.equal(body.positions.length, 7)
      assert.deepEqual([body.positions[0].move, body.positions[0].rating, body.positions[0].opponent_rating], [{ san: 'e4', uci: 'e2e4', probability: 0.6, rank: 1 }, 1200, 1500])
      assert.deepEqual(body.positions[0].moves, [{ uci: 'e2e4', san: 'e4', probability: 0.6 }])
      assert.equal(body.positions[1].expected_score, 0.45)
      assert.deepEqual(body.positions[2].move, { san: 'Bc4', uci: 'f1c4', probability: 0, rank: 2 }, 'not among its moves: last')
      assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM maia_answers').get()!.n), 7)
      maia.close()
      assert.equal((await get('/game/a/human-moves?black_rating=1500')).status, 200, 'kept: Maia-2 not asked again')
    }, { maia })
  } finally {
    maia.close()
  }
})

test('a game in the explorer: the band of each mover, until the band has no games or the game leaves what it played', async () => {
  const before = process.env.LICHESS_TOKEN
  process.env.LICHESS_TOKEN = 'secret'
  const asked: URL[] = []
  const fetchImpl = (async (url: string) => {
    const u = new URL(url)
    asked.push(u)
    const start = u.searchParams.get('fen') === START
    return Response.json({ white: 10, draws: 2, black: 8, moves: start
      ? [{ uci: 'e2e4', san: 'e4', white: 6, draws: 1, black: 3 }, { uci: 'd2d4', san: 'd4', white: 4, draws: 1, black: 5 }]
      : [{ uci: 'c7c5', san: 'c5', white: 5, draws: 1, black: 4 }] })
  }) as typeof fetch
  try {
    await withApi(async (get, { db }) => {
      storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a', black: { username: 'bob', rating: 1850, result: 'checkmated', '@id': '' } })))
      const { body } = await get('/game/a/explorer?top=1')
      assert.equal(body.complete, true)
      assert.deepEqual(body.speeds, ['blitz'])
      assert.deepEqual(body.positions.map((p: { ply: number; ratings: string[]; move: { white: number } }) => [p.ply, p.ratings, p.move.white]), [[0, ['1200'], 6], [1, ['1800'], 0]])
      assert.equal(body.positions[0].moves.length, 1)
      assert.deepEqual([asked[0].searchParams.get('ratings'), asked[1].searchParams.get('ratings')], ['1200', '1800'])
      assert.equal(ratingBand(2600), '2500')
      assert.equal(ratingBand(999), '0')
    }, { fetchImpl })
  } finally {
    if (before === undefined) delete process.env.LICHESS_TOKEN
    else process.env.LICHESS_TOKEN = before
  }
})

test('game analysis: an endgame position carries the tablebase result after every move, so no extra request is needed', () => withApi(async (get, { db }) => {
  const fen = '6k1/6pp/8/8/8/8/6PP/3R2K1 w - - 0 1' // 7 pieces
  const pgn = `[Event "x"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n1. Rd8+ 1-0`
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('tb', 'alice', 'bob', 100, { uuid: 'tb', pgn })))
  db.prepare('UPDATE games SET analysed_at = 1').run()
  db.prepare('INSERT INTO tablebase (fen, category, dtz, dtm, moves_json, fetched_at) VALUES (?, ?, ?, ?, ?, 1)')
    .run('6k1/6pp/8/8/8/8/6PP/3R2K1 w - - 0', 'win', 1, 1, JSON.stringify([{ uci: 'd1d8', san: 'Rd8+', category: 'loss' }, { uci: 'g1f1', san: 'Kf1', category: 'draw' }]))
  const { body } = await get('/game/tb/analysis')
  assert.deepEqual(body.positions[0].tablebase, {
    category: 'win', result: 'win', dtz: 1, dtm: 1,
    moves: [{ san: 'Rd8+', uci: 'd1d8', result: 'win' }, { san: 'Kf1', uci: 'g1f1', result: 'draw' }]
  })
}))
