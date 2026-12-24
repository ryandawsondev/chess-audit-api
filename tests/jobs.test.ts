/** Jobs, downloads and analysis. The Stockfish test is skipped when it isn't installed. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { PubApiClient } from '../src/chesscom/client.ts'
import { normalizeGame } from '../src/chesscom/game.ts'
import { storeGame } from '../src/games/store.ts'
import { stockfishPath } from '../src/config.ts'
import { openDb, type Db } from '../src/db.ts'
import { analyseGames, loadGame } from '../src/engine/analyse.ts'
import { evaluationsOf, NODES, storeEvaluation } from '../src/engine/evaluations.ts'
import { Evaluator } from '../src/engine/evaluator.ts'
import { liveEngineCount } from '../src/engine/uci.ts'
import { cancelJob, claimNext, enqueue, getJob, MAX_ATTEMPTS, recoverStaleJobs, STALE_AFTER_MS } from '../src/jobs/queue.ts'
import { runJob, type JobContext } from '../src/jobs/run.ts'

const game = (id: string, month = 1) => ({
  white: { username: 'alice', rating: 1200, result: 'win' as const, '@id': '' },
  black: { username: 'bob', rating: 1200, result: 'checkmated' as const, '@id': '' },
  url: `https://www.chess.com/game/live/${id}`, fen: '', pgn: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0',
  end_time: Date.UTC(2024, month - 1, 5) / 1000, time_control: '180', time_class: 'blitz' as const, rules: 'chess' as const, uuid: id
})
const context = (db: Db, extra: Partial<JobContext> = {}): JobContext => ({
  db, lichess: null, client: new PubApiClient({ userAgent: 'test', baseUrl: 'http://127.0.0.1:1', maxRetries: 0 }),
  enginePath: null, engines: 1, stopping: () => false, tablebase: false, ...extra
})

test('download: months are stored, settled ones skipped next time, daily games and ratings left out, and failures recorded', async () => {
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(req.url!)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const reply: Record<string, unknown> = {
      '/player/bob': { username: 'bob', player_id: 7 },
      '/player/bob/stats': { chess_blitz: { last: { date: 1, rating: 1500 } }, chess_daily: { last: { date: 1, rating: 1700 } }, chess960_daily: {} },
      '/player/bob/games/archives': { archives: [1, 2].map((m) => `${base}/player/bob/games/2024/0${m}`) },
      '/player/bob/games/2024/01': { games: [game('a', 1)] },
      '/player/bob/games/2024/02': { games: [game('b', 2), { ...game('c', 2), url: 'https://www.chess.com/game/daily/c', time_class: 'daily', time_control: '1/86400' }] }
    }
    const body = reply[req.url!]
    res.writeHead(body ? 200 : 404).end(JSON.stringify(body ?? { message: 'not found' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const db = openDb(':memory:')
  try {
    const ctx = context(db, { client: new PubApiClient({ userAgent: 'test', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) })
    const run = async (username: string) => {
      const { job } = enqueue(db, 'sync', { site: 'chesscom', username })
      await runJob(ctx, claimNext(db, 'sync')!)
      return getJob(db, job.id)!
    }
    assert.deepEqual((await run('bob')).result, { months_fetched: 2, months_unchanged: 0, games_stored: 2 })
    assert.deepEqual(db.prepare('SELECT id FROM games ORDER BY id').all().map((r) => r.id), ['a', 'b'])
    assert.deepEqual(Object.keys(JSON.parse(String(db.prepare('SELECT stats_json FROM players').get()!.stats_json))), ['chess_blitz'])
    asked.length = 0
    assert.equal((await run('bob')).result!.months_fetched, 0)
    assert.equal(asked.length, 3)
    const failed = await run('nobody')
    assert.equal(failed.status, 'failed')
    assert.match(failed.error!, /no player called "nobody"/)
  } finally {
    server.closeAllConnections()
    server.close()
    db.close()
  }
})

test('queue: kinds run separately; dead workers are recovered, then given up; running jobs are asked to stop', () => {
  const db = openDb(':memory:')
  const { job } = enqueue(db, 'analysis', { username: 'bob', limit: 1 })
  assert.equal(claimNext(db, 'sync'), null)
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    assert.equal(claimNext(db, 'analysis')!.attempts, i)
    recoverStaleJobs(db) // fresh heartbeat: left alone
    assert.equal(getJob(db, job.id)!.status, 'running')
    recoverStaleJobs(db, Date.now() + STALE_AFTER_MS + 1000)
  }
  assert.equal(getJob(db, job.id)!.status, 'failed')
  const second = enqueue(db, 'analysis', { username: 'bob', limit: 1 }).job
  claimNext(db, 'analysis')
  assert.equal(cancelJob(db, second.id)!.status, 'cancelling')
  db.close()
})

test('a stopping worker puts its job back; without Stockfish an analysis fails with the reason', async () => {
  const db = openDb(':memory:')
  storeGame(db, 'chesscom', 'bob', normalizeGame(game('a')))
  const { job } = enqueue(db, 'analysis', { site: 'chesscom', username: 'bob' })
  await runJob(context(db, { stopping: () => true }), claimNext(db, 'analysis')!)
  assert.deepEqual([getJob(db, job.id)!.status, getJob(db, job.id)!.attempts], ['queued', 0])
  await runJob(context(db), claimNext(db, 'analysis')!)
  assert.match(getJob(db, job.id)!.error!, /Stockfish not found/)
  db.close()
})

const enginePath = stockfishPath()
test('analysis: every position is evaluated once, shared ones included, and engines shut down', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  for (const id of ['a', 'b']) storeGame(db, 'chesscom', 'bob', normalizeGame(game(id)))
  const { job } = enqueue(db, 'analysis', { site: 'chesscom', username: 'bob' })
  await runJob(context(db, { enginePath, engines: 2 }), claimNext(db, 'analysis')!)
  assert.deepEqual(getJob(db, job.id)!.result, { games_analysed: 2, games_failed: 0, positions_searched: 7, tablebase_failed: 0 })
  for (const r of db.prepare("SELECT lines_json FROM evals").all()) {
    const lines = JSON.parse(String(r.lines_json))
    assert.equal(new Set(lines.map((l: { pv: string[] }) => l.pv[0])).size, lines.length, "no move twice")
  }
  const { positions } = loadGame(db, 'a')
  const beforeMate = evaluationsOf(db, null, positions[6].fenKey)[0]
  assert.equal(beforeMate.lines[0].mate, 1)
  assert.equal(beforeMate.lines[0].pv[0], 'h5f7')
  assert.equal(beforeMate.lines.length, 2)

  const evaluator = new Evaluator(db, enginePath!)
  await Promise.all(['4k3/8/8/8/8/8/8/4K2R w K - 0 1', '4k3/8/8/8/8/8/8/4K2Q b - - 0 1'].map((fen) => evaluator.ensure(fen)))
  assert.ok(evaluationsOf(db, null, '4k3/8/8/8/8/8/8/4K2R w K -')[0].lines[0].cp! > 300 || evaluationsOf(db, null, '4k3/8/8/8/8/8/8/4K2R w K -')[0].lines[0].mate! > 0)
  await evaluator.close()
  assert.equal(liveEngineCount(), 0)
  db.close()
})

test('analysis: games are marked analysed newest first as their positions come in, before the searching ends', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  const pgns = ['1. d4 d5 2. c4 e6 3. Nc3 Nf6 1-0', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 1-0', '1. c4 e5 2. g3 Nf6 3. Bg2 d5 1-0']
  pgns.forEach((pgn, i) => storeGame(db, 'chesscom', 'bob', normalizeGame({ ...game(`g${i}`, 3 - i), pgn })))
  const ids = ['g0', 'g1', 'g2'] // newest first
  const analysedAt = (id: string) => db.prepare('SELECT analysed_at FROM games WHERE id = ?').get(id)!.analysed_at as number | null
  let newestDoneWhileSearching = false
  const summary = await analyseGames(db, null, ids, {
    enginePath, engines: 1, tablebase: false,
    onProgress: (stage, done, total) => { if (stage === 'searching' && done < total && analysedAt('g0') !== null) newestDoneWhileSearching = true }
  })
  assert.equal(summary.games_analysed, 3)
  assert.ok(newestDoneWhileSearching, 'the newest game is ready before the last one is searched')
  const times = ids.map((id) => analysedAt(id)!)
  assert.deepEqual([...times].sort((a, b) => a - b), times, 'marked in the order given')
  db.close()
})

test('analysis: a game that keeps crashing the engines is skipped, and does not fail the job', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  storeGame(db, 'chesscom', 'bob', normalizeGame(game('a')))
  // Every search is stopped at once, as a hung one would be, on more engines than the crashes allowed in a row.
  const summary = await analyseGames(db, null, ['a'], { enginePath, engines: 7, tablebase: false, searchTimeoutMs: 0 })
  assert.deepEqual([summary.games_analysed, summary.games_failed], [0, 1])
  assert.equal(liveEngineCount(), 0)
  db.close()
})

/** A game whose every position already has an evaluation at the usual budget. */
const evaluatedGame = (db: Db) => {
  storeGame(db, 'chesscom', 'bob', normalizeGame(game('a')))
  const line = (move: string) => ({ cp: 0, mate: null, wdl: null, depth: 10, pv: [move] })
  for (const p of loadGame(db, 'a').positions) {
    if (!p.terminal) storeEvaluation(db, p.fenKey, 'test', { bestmove: 'a2a3', lines: [line('a2a3'), line('a2a4')], nodes: NODES, depth: 10, timeMs: 1 } as never)
  }
  return () => db.prepare("SELECT analysed_at FROM games WHERE id = 'a'").get()!.analysed_at as number | null
}

test('deeper analysis: a run that fails does not mark a game analysed on its usual evaluations', async () => {
  const db = openDb(':memory:')
  const analysedAt = evaluatedGame(db)
  await assert.rejects(analyseGames(db, null, ['a'], { enginePath: null, engines: 1, tablebase: false, nodes: NODES * 2 }), /Stockfish not found/)
  assert.equal(analysedAt(), null)
  db.close()
})

test('deeper analysis: a game is marked analysed only once its deeper searches are in', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  const analysedAt = evaluatedGame(db)
  let early = false
  const summary = await analyseGames(db, null, ['a'], {
    enginePath, engines: 1, tablebase: false, nodes: NODES * 2,
    onProgress: (stage, done, total) => { if (stage === 'searching' && done < total && analysedAt() !== null) early = true }
  })
  assert.equal(early, false, 'marked before its deeper searches finished')
  assert.deepEqual([summary.games_analysed, summary.positions_searched], [1, 7])
  assert.notEqual(analysedAt(), null)
  db.close()
})

test('engine output: a second line cut short by the node limit never repeats the best move', async () => {
  const { parseSearch } = await import('../src/engine/uci.ts')
  const out = [
    'info depth 10 multipv 1 score cp 21 nodes 25987 pv f1e2 e8g8',
    'info depth 10 multipv 2 score cp 13 nodes 25987 pv f1d3 e8g8',
    'info depth 11 multipv 1 score cp 13 nodes 50026 pv f1d3 e8g8',
    'info depth 11 multipv 2 score cp 9 upperbound nodes 50026 pv f1e2 e8g8',
    'bestmove f1d3 ponder e8g8'
  ]
  const r = parseSearch(out, 1)
  assert.deepEqual(r.lines.map((l) => [l.depth, l.cp, l.pv[0]]), [[11, 13, 'f1d3'], [10, 21, 'f1e2']])
})

test('batch: each position searched once, terminal and known ones skipped', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  const fens = ['4k3/8/8/8/8/8/8/4K2R w K - 0 1', '4k3/8/8/8/8/8/8/4K2R w K - 0 1', '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', '4k3/4Q3/4K3/8/8/8/8/8 b - - 0 1']
  const { job } = enqueue(db, 'evaluate', { positions: fens.length, checksum: 'x' })
  fens.forEach((fen, i) => db.prepare('INSERT INTO job_positions (job_id, idx, fen) VALUES (?, ?, ?)').run(job.id, i, fen))
  await runJob(context(db, { enginePath, engines: 2 }), claimNext(db, ['analysis', 'evaluate'])!)
  assert.deepEqual(getJob(db, job.id)!.result, { positions: 4, positions_searched: 1 }, 'a repeat, a stalemate and a mate are not searched')
  assert.equal(liveEngineCount(), 0)
  db.close()
})
