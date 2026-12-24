/** Things going wrong part way: the computer sleeping, downloads cut off, engines hanging, odd games. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import { PubApiClient } from '../src/chesscom/client.ts'
import { syncEvent } from '../src/chesscom/events.ts'
import { normalizeGame } from '../src/chesscom/game.ts'
import { stockfishPath } from '../src/config.ts'
import { openDb } from '../src/db.ts'
import { analyseGames } from '../src/engine/analyse.ts'
import { Maia } from '../src/engine/maia.ts'
import { liveEngineCount } from '../src/engine/uci.ts'
import { storeGame } from '../src/games/store.ts'
import { cancelJob, claimNext, enqueue, finishJob, getJob, heartbeat, recoverStaleJobs, STALE_AFTER_MS } from '../src/jobs/queue.ts'
import { runJob } from '../src/jobs/run.ts'
import { createLichessDb, importInfo } from '../src/lichess/db.ts'
import { importEvals } from '../src/lichess/evals.ts'
import { syncLichessPlayer } from '../src/lichess/games.ts'
import { importPuzzles } from '../src/lichess/puzzleImport.ts'
import { randomPuzzle } from '../src/lichess/puzzles.ts'
import { phasesOf } from '../src/api/facts.ts'
import { evaluationsByKey, evaluationsOf } from '../src/engine/evaluations.ts'
import { fenKey, positionKey, STANDARD_START } from '../src/engine/replay.ts'
import { fetchTablebase } from '../src/lichess/tablebase.ts'
import { decompressZstd } from '../src/lichess/zstd.ts'
import { addGame, chesscomGame, withApi, withFakeChesscom } from './helpers.ts'

test('settings: relative paths are from the project’s folder, wherever a program is run', () => {
  const config = new URL('../src/config.ts', import.meta.url).href
  const program = `const c = await import('${config}'); console.log(JSON.stringify([c.DB_PATH, c.LICHESS_DB_PATH, c.stockfishPath()]))`
  const read = (cwd: string) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', program], { cwd, encoding: 'utf8', env: { ...process.env, DB_PATH: 'data/some.db' } }).stdout)
  assert.equal(read(tmpdir())[0], resolve('data/some.db'))
  assert.deepEqual(read(tmpdir()), read('.'))
})

test('database: one from before 0.7.1 gets the keys of its evaluations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keys-'))
  try {
    const path = join(dir, 'old.db')
    const old = openDb(path)
    old.exec('DROP INDEX evals_key; ALTER TABLE evals DROP COLUMN key; DROP INDEX deep_evals_key; ALTER TABLE deep_evals DROP COLUMN key; PRAGMA user_version = 4')
    const key = fenKey(STANDARD_START)
    old.prepare("INSERT INTO evals VALUES (?, 'sf', 50000, 14, ?, 1)").run(key, JSON.stringify([{ cp: 30, mate: null, pv: ['e2e4'] }]))
    old.prepare("INSERT INTO deep_evals VALUES (?, 200000, 'sf', 20, ?, 1)").run(key, JSON.stringify([{ cp: 25, mate: null, pv: ['d2d4'] }]))
    old.close()
    const db = openDb(path)
    assert.deepEqual(evaluationsByKey(db, null, positionKey(key)), evaluationsOf(db, null, key))
    assert.deepEqual(evaluationsByKey(db, null, positionKey(key)).map((e) => e.nodes), [200000, 50000])
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('phases: kept when a game is stored, and saved together for games stored before', async () => {
  const db = openDb(':memory:')
  addGame(db, 'a', 100)
  addGame(db, 'b', 200)
  const stored = () => db.prepare('SELECT * FROM game_phases ORDER BY game_id').all().map((r) => ({ ...r }))
  const both = stored()
  assert.equal(both.length, 2)
  db.exec('DELETE FROM game_phases')
  for (const id of ['a', 'b', 'a']) assert.deepEqual(phasesOf(db, id), { middle: both[0].middlegame, end: both[0].endgame })
  db.exec("UPDATE games SET ply_count = 3 WHERE id = 'b'") // corrected meanwhile, so what was worked out isn't kept
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.deepEqual(stored(), [both[0]])
  db.close()
})

const later = () => Date.now() + STALE_AFTER_MS + 1000
const json = (body: unknown) => new Response(JSON.stringify(body))

test('sleep: a worker keeps the jobs it is running, takes back one queued by mistake, and leaves one another worker has', async () => {
  const db = openDb(':memory:')
  enqueue(db, 'sync', { site: 'lichess', username: 'x' })
  const job = claimNext(db, 'sync')!
  recoverStaleJobs(db, later(), [job.id])
  assert.equal(getJob(db, job.id)!.status, 'running')

  // Another worker queued it again, but nobody has taken it: this one finishes it.
  let reply = () => {}
  const held = new Promise<void>((resolve) => { reply = resolve })
  const fetchImpl = (async (url: string) => {
    await held
    return String(url).includes('/api/user/') ? json({ id: 'x', username: 'x', perfs: {}, count: { all: 0 } }) : new Response('')
  }) as typeof fetch
  const running = runJob({ db, lichess: null, client: null as never, enginePath: null, engines: 1, stopping: () => false, fetchImpl, lichessBaseUrl: 'http://x' }, job)
  recoverStaleJobs(db, later())
  assert.equal(getJob(db, job.id)!.status, 'queued')
  reply()
  await running
  assert.equal(getJob(db, job.id)!.status, 'done')

  // Another worker has it: the first one must not touch it.
  enqueue(db, 'sync', { site: 'lichess', username: 'y' })
  const first = claimNext(db, 'sync')!
  recoverStaleJobs(db, later())
  const second = claimNext(db, 'sync')!
  assert.equal(second.id, first.id)
  assert.equal(heartbeat(db, first.id, first.attempts), 'lost')
  assert.equal(heartbeat(db, second.id, second.attempts), 'running')
  db.close()
})

test('a job asked for again while the old one is being cancelled is a new job', () => {
  const db = openDb(':memory:')
  const old = enqueue(db, 'sync', { username: 'x' }).job
  claimNext(db, 'sync')
  cancelJob(db, old.id)
  const next = enqueue(db, 'sync', { username: 'x' })
  assert.deepEqual([next.created, next.job.status, next.job.id === old.id], [true, 'queued', false])
  assert.equal(enqueue(db, 'sync', { username: 'x' }).job.id, next.job.id)
  finishJob(db, old.id, 'cancelled')
  assert.equal(claimNext(db, 'sync')!.id, next.job.id)
  db.close()
})

test('events: a download that fails part way is not taken for complete', async () => {
  let broken = true
  await withFakeChesscom((path, base) => ({
    '/tournament/t': { name: 't', url: 'u', status: 'finished', settings: { time_class: 'blitz' }, rounds: [`${base}/tournament/t/1`] },
    '/tournament/t/1': { groups: [`${base}/tournament/t/1/1`], players: [] },
    '/tournament/t/1/1': broken ? undefined : { players: [], games: [chesscomGame('1', 'a', 'b', 100)] }
  })[path], async (baseUrl) => {
    const db = openDb(':memory:')
    const client = new PubApiClient({ userAgent: 'test', baseUrl, maxRetries: 0 })
    // Downloaded before, while it was still going on.
    db.exec("INSERT INTO events (type, id, name, url, status, info_json, synced_at) VALUES ('tournament', 't', 't', 'u', 'in_progress', '{}', 5)")
    await assert.rejects(syncEvent(db, client, 'tournament', 't'))
    assert.equal(db.prepare('SELECT status FROM events').get()!.status, 'in_progress')
    broken = false
    await syncEvent(db, client, 'tournament', 't')
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM event_games').get()!.n, 1)
    assert.equal(db.prepare('SELECT status FROM events').get()!.status, 'finished')
    db.close()
  })
})

const lichessGame = (id: string, at: number, extra: object = {}) => ({
  id, rated: true, variant: 'standard', speed: 'blitz', createdAt: at, lastMoveAt: at, status: 'resign', winner: 'white',
  players: { white: { user: { name: 'x', id: 'x' }, rating: 1500 }, black: { user: { name: 'y', id: 'y' }, rating: 1500 } },
  clock: { initial: 180, increment: 0 }, pgn: '1. e4 e5 1-0', ...extra
})
const fakeLichess = (games: ReturnType<typeof lichessGame>[], asked: URL[] = []) => (async (url: string) => {
  if (String(url).includes('/api/user/')) return json({ id: 'x', username: 'x', perfs: {}, count: { all: games.length } })
  const u = new URL(url)
  asked.push(u)
  const since = Number(u.searchParams.get('since'))
  return new Response(games.filter((g) => g.createdAt >= since).map((g) => JSON.stringify(g)).join('\n'))
}) as typeof fetch

test('Lichess: games from before the first download are fetched when asked for, and then not again', async () => {
  const db = openDb(':memory:')
  const asked: URL[] = []
  const january = Date.UTC(2024, 0, 10)
  const june = Date.UTC(2024, 5, 10)
  const options = { baseUrl: 'http://x', fetchImpl: fakeLichess([lichessGame('aaaaaaaa', january), lichessGame('bbbbbbbb', june)], asked) }
  assert.equal((await syncLichessPlayer(db, 'x', { ...options, since: '2024-06' })).games_stored, 1)
  await syncLichessPlayer(db, 'x', options)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n, 2)
  await syncLichessPlayer(db, 'x', options)
  await syncLichessPlayer(db, 'x', { ...options, since: '2024-03' })
  assert.deepEqual(asked.map((u) => Number(u.searchParams.get('since'))), [Date.UTC(2024, 5, 1), 0, june, june])
  assert.equal(asked[0].searchParams.get('lastFen'), 'true')
  db.close()
})

test('Lichess: variants chess.js can’t set up are stored, with the final position only when Lichess gives it', async () => {
  const db = openDb(':memory:')
  const horde = 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1'
  const games = [
    lichessGame('aaaaaaaa', 1000),
    lichessGame('bbbbbbbb', 2000, { variant: 'horde', initialFen: horde, lastFen: 'given' }),
    lichessGame('cccccccc', 3000, { variant: 'crazyhouse' }),
    lichessGame('dddddddd', 4000, { variant: 'chess960', initialFen: 'nrkbbqnr/pppppppp/8/8/8/8/PPPPPPPP/NRKBBQNR w HBhb - 0 1' }),
    lichessGame('eeeeeeee', 5000, { variant: 'fromPosition', initialFen: horde })
  ]
  assert.equal((await syncLichessPlayer(db, 'x', { baseUrl: 'http://x', fetchImpl: fakeLichess(games) })).games_stored, 5)
  const stored = db.prepare('SELECT rules, final_fen FROM games ORDER BY id').all()
  assert.match(String(stored[0].final_fen), /^rnbqkbnr\/pppp1ppp/)
  assert.deepEqual(stored.slice(1).map((g) => [g.rules, g.final_fen]), [['horde', 'given'], ['crazyhouse', null], ['chess960', null], ['fromPosition', null]])
  db.close()
})

test('a game the site corrects is stored again as it is now, and needs analysing again', () => {
  const db = openDb(':memory:')
  const game = chesscomGame('1', 'bob', 'al', 100)
  storeGame(db, 'chesscom', 'bob', normalizeGame({ ...game, pgn: '1. e4 e5 1-0' }))
  db.exec('UPDATE games SET analysed_at = 5')
  storeGame(db, 'chesscom', 'bob', normalizeGame({ ...game, end_time: 200, fen: 'the end' }))
  const g = db.prepare('SELECT ply_count, analysed_at, end_time, final_fen FROM games').get()!
  assert.deepEqual([g.ply_count, g.analysed_at, g.end_time], [7, null, 200])
  assert.equal(g.final_fen, 'the end')
  assert.equal(db.prepare('SELECT end_time FROM player_games').get()!.end_time, 200)
  db.close()
})

test('aborted games count nowhere', () => withApi(async (get, { db }) => {
  addGame(db, 'g1', 100)
  const aborted = { rating: 1, result: 'aborted' as const, '@id': '' }
  addGame(db, 'g2', 200, { white: { username: 'alice', ...aborted }, black: { username: 'Bob', ...aborted } } as never)
  assert.equal((await get('/player/chesscom/bob/opponents')).body.opponents[0].games, 1)
  const start = encodeURIComponent('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
  for (const path of [`moves?by=opponent&fen=${start}`, 'vs/alice', 'tree?depth=1', 'results?by=colour']) {
    assert.equal((await get(`/player/chesscom/bob/${path}`)).body.games, 1, path)
  }
}))

test('an address or Host header that can’t be read is a bad request', () => withApi(async (_get, _ctx, port) => {
  const raw = (path: string, host: string) => new Promise<string>((resolve) => {
    let reply = ''
    const socket = connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`))
    socket.on('data', (d) => { reply += d })
    socket.on('close', () => resolve(reply.split('\r\n')[0]))
  })
  assert.match(await raw('//', `127.0.0.1:${port}`), / 40[04] /)
  assert.match(await raw('/status', 'localhost:99999999'), / 40[03] /)
}))

test('Chess.com: a reply cut off half way is asked for again', async () => {
  let asked = 0
  const server = createServer((_req, res) => {
    if (++asked > 1) return void res.end('{"ok":true}')
    res.writeHead(200, { 'Content-Length': 100 })
    res.write('{"ok"')
    setTimeout(() => res.destroy(), 20)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const client = new PubApiClient({ userAgent: 'test', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, retryDelayMs: 1 })
  assert.deepEqual(await client.get('/x'), { ok: true })
  server.closeAllConnections()
  server.close()
})

test('imports: a file that can’t be read leaves the puzzles as they were, and never hangs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chess-audit-api-'))
  const db = createLichessDb(':memory:')
  const header = 'PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags'
  const row = (id: string, theme: string) => `${id},8/8/8/8/8/8/8/K1k5 w - - 0 1,a1a2 c1c2,1500,80,90,500,${theme},u,`
  const good = join(dir, 'good.zst')
  const bad = join(dir, 'bad.zst')
  writeFileSync(good, zstdCompressSync(`${header}\n${row('a', 'fork')}\n${row('b', 'pin')}\n`))
  writeFileSync(bad, 'not a zstd file at all')
  assert.equal((await importPuzzles(db, good)).puzzles, 2)
  await assert.rejects(importPuzzles(db, bad))
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM puzzles').get()!.n, 2)
  assert.equal(importInfo(db, 'puzzles')!.puzzles, 2)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'new_%'").get()!.n, 0)
  assert.equal((await importPuzzles(db, good)).puzzles, 2) // and again over what is there

  // Several themes, and only one of them has a puzzle: it is found whatever is drawn.
  const found = randomPuzzle(db, { themes: ['none', 'nothing', 'pin'], minRating: 1000, maxRating: 2000, random: () => 0 })
  assert.equal(found?.id, 'b')

  await assert.rejects(importEvals(db, bad, { workDir: join(dir, 'work'), workers: 1 }))
  const broken = (async function* () { yield zstdCompressSync('some text').subarray(0, 8); throw new Error('cut off') })()
  await assert.rejects(async () => { for await (const _ of decompressZstd(broken)) { /* read it all */ } }, /cut off/)
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('tablebase: only answers that settle the result are kept', async () => {
  const db = openDb(':memory:')
  const fen = '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1'
  const reply = (category: string) => ({ fetchImpl: (async () => json({ category, dtz: 1, dtm: 1, moves: [] })) as typeof fetch })
  assert.equal((await fetchTablebase(db, fen, reply('unknown'))).category, 'unknown')
  assert.equal((await fetchTablebase(db, fen, reply('draw'))).category, 'draw')
  assert.equal((await fetchTablebase(db, fen, reply('win'))).category, 'draw')
  db.close()
})

test('Maia-2: starts again after being closed or failing to start', async () => {
  const program = "console.log(JSON.stringify({ready:true}));require('readline').createInterface({input:process.stdin}).on('line',l=>console.log(JSON.stringify({id:JSON.parse(l).id,moves:{},white_score:1})))"
  const request = { fen: 'x', speed: 'rapid' as const, elo: 1500, opponent_elo: 1500 }
  const maia = new Maia(process.execPath, ['-e', program])
  await maia.ask(request)
  maia.close()
  assert.equal((await maia.ask(request)).white_score, 1)
  await new Promise((resolve) => setTimeout(resolve, 300)) // the first one's exit must not touch the second
  assert.equal((await maia.ask(request)).white_score, 1)
  maia.close()

  const missing = new Maia('no-such-program', [])
  await assert.rejects(missing.ask(request), /could not start/)
  Object.assign(missing, { command: process.execPath, args: ['-e', program] })
  assert.equal((await missing.ask(request)).white_score, 1)
  missing.close()
})

const enginePath = stockfishPath()
test('an engine that takes too long is stopped, and the job ends', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('1', 'bob', 'al', 100)))
  const id = String(db.prepare('SELECT id FROM games').get()!.id)
  const outcome = await analyseGames(db, null, [id], { enginePath: enginePath!, engines: 1, nodes: 50_000_000, tablebase: false, searchTimeoutMs: 100 })
    .then((r) => r.games_failed, () => 1)
  assert.equal(outcome, 1)
  assert.equal(liveEngineCount(), 0)
  db.close()
})

test('analysis: an error while finishing games ends the job with that error', { skip: enginePath ? false : 'Stockfish not installed' }, async () => {
  const db = openDb(':memory:')
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('1', 'bob', 'al', 100)))
  const id = String(db.prepare('SELECT id FROM games').get()!.id)
  db.exec("CREATE TRIGGER broken BEFORE UPDATE OF analysed_at ON games BEGIN SELECT RAISE(FAIL, 'no room left'); END")
  await assert.rejects(analyseGames(db, null, [id], { enginePath: enginePath!, engines: 1, tablebase: false }), /no room left/)
  assert.equal(liveEngineCount(), 0)
  db.close()
})
