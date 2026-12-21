/** Keeping a copy up to date: the analyses stream, filters for what changed, callbacks, and the schema upgrade. */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { normalizeGame } from '../src/chesscom/game.ts'
import { openDb, type Db } from '../src/db.ts'
import { storeEvaluation } from '../src/engine/evaluations.ts'
import { fenKey, STANDARD_START } from '../src/engine/replay.ts'
import { storeGame } from '../src/games/store.ts'
import { deliverCallbacks, MAX_CALLBACK_ATTEMPTS } from '../src/jobs/callbacks.ts'
import { claimNext, enqueue, finishJob } from '../src/jobs/queue.ts'
import { chesscomGame, withApi } from './helpers.ts'

test('analyses stream: one line per analysed game, in the order analysed, and carries on from analysed_after', () => withApi(async (get, { db }) => {
  for (const [id, end] of [['a', 100], ['b', 200], ['c', 300]] as const) storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame(id, 'alice', 'bob', end, { uuid: id })))
  db.prepare("UPDATE games SET analysed_at = 5000, updated_at = 5000 WHERE id = 'b'").run()
  db.prepare("UPDATE games SET analysed_at = 9000, updated_at = 9000 WHERE id = 'a'").run()
  const res = await get('/player/chesscom/bob/analyses')
  assert.match(res.headers.get('content-type')!, /ndjson/)
  const lines = res.text.trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines.map((l) => l.id), ['b', 'a'])
  assert.equal(lines[0].positions.length, 8)
  assert.equal(lines[0].game.endsWith('/game/b'), true)
  assert.deepEqual((await get('/player/chesscom/bob/analyses?analysed_after=9')).text.trim().split('\n').map((l) => JSON.parse(l).id), ['a'])
  assert.equal((await get('/player/chesscom/bob/analyses?analysed_after=10')).text, '')
  assert.equal((await get('/player/chesscom/bob/analyses?limit=1')).text.trim().split('\n').length, 1)
}))

test('what changed: updated_after finds new, changed and analysed games, not ones stored again unchanged', () => withApi(async (get, { db }) => {
  const store = (id: string, extra = {}) => storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame(id, 'alice', 'bob', 100, { uuid: id, ...extra })))
  store('a')
  store('b')
  db.prepare('UPDATE games SET updated_at = 1000').run()
  store('a') // the same again: not a change
  store('b', { accuracies: { white: 90, black: 80 } })
  const ids = async (q: string) => (await get(`/player/chesscom/bob/games?${q}`)).body.games.map((g: { id: string }) => g.id)
  assert.deepEqual(await ids('updated_after=2'), ['b'])
  db.prepare("UPDATE games SET analysed_at = 3000000000000, updated_at = 3000000000000 WHERE id = 'a'").run()
  assert.deepEqual(await ids('analysed_after=2999999999'), ['a'])
  const { body } = await get('/player/chesscom/bob/games')
  assert.equal(body.games.find((g: { id: string }) => g.id === 'a').analysed_at, 3000000000)
}))

test('callbacks: only allowed hosts; told once when the job ends, signed, and tried again when refused', () => withApi(async (get, { db }) => {
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
  assert.equal((await get('/game/a/analysis?callback=http://192.168.1.5/hook', { method: 'POST' })).status, 400)
  assert.equal((await get('/game/a/analysis?callback=file:///etc/passwd', { method: 'POST' })).status, 400)
  const started = await get('/game/a/analysis?callback=http://127.0.0.1:9/hook', { method: 'POST' })
  assert.equal(started.status, 202, started.text)
  const again = await get('/game/a/analysis?callback=http://localhost:9/other', { method: 'POST' })
  assert.equal(again.body.id, started.body.id, 'the same work: the callback is added to it')
  assert.deepEqual(again.body.callbacks.map((c: { url: string; status: string }) => [c.url, c.status]),
    [['http://127.0.0.1:9/hook', 'waiting'], ['http://localhost:9/other', 'waiting']])

  const sent: { url: string; headers: Headers; body: string }[] = []
  let refuse = true
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: new Headers(init.headers), body: String(init.body) })
    return new Response(null, { status: refuse && url.includes('other') ? 500 : 204 })
  }) as typeof fetch
  assert.equal(await deliverCallbacks(db, { fetchImpl }), 0, 'not ended yet')
  claimNext(db, 'analysis')
  finishJob(db, started.body.id, 'done', { result: { games_analysed: 1 } })
  assert.equal(await deliverCallbacks(db, { fetchImpl, secret: 's3cret' }), 1)
  const hook = sent.find((s) => s.url.includes('hook'))!
  assert.equal(hook.headers.get('x-chess-audit-event'), 'job.done')
  assert.equal(hook.headers.get('x-chess-audit-signature'), `sha256=${createHmac('sha256', 's3cret').update(hook.body).digest('hex')}`)
  assert.equal(JSON.parse(hook.body).result.games_analysed, 1)
  assert.match(JSON.parse(hook.body)['@id'], /^http:\/\/127\.0\.0\.1:\d+\/job\/\d+$/)

  sent.length = 0
  assert.equal(await deliverCallbacks(db, { fetchImpl }), 0, 'the refused one waits before trying again')
  refuse = false
  assert.equal(await deliverCallbacks(db, { fetchImpl, now: Date.now() + 60_000 }), 1)
  assert.deepEqual(sent.map((s) => s.url), ['http://localhost:9/other'], 'each told once')
  const { body: job } = await get(`/job/${started.body.id}`)
  assert.deepEqual(job.callbacks.map((c: { status: string }) => c.status), ['delivered', 'delivered'])
  assert.equal(MAX_CALLBACK_ATTEMPTS, 5)
}, { callbackHosts: ['localhost', '127.0.0.1'] }))

test('a database from 0.3.0 is brought up to date in place, without its daily games', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chess-audit-api-'))
  const path = join(dir, 'old.db')
  const line = (cp: number, move: string) => ({ multipv: 1, cp, mate: null, wdl: null, depth: 10, seldepth: 10, pv: [move] })
  const evaluate = (db: Db, fen: string) => storeEvaluation(db, fenKey(fen), 'sf', { bestmove: 'e2e4', lines: [line(20, 'e2e4')], nodes: 50_000, depth: 10, timeMs: 1 })
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
  const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
  try {
    // What 0.3.0 might have stored: a blitz game and a daily one, both from the start, each going its own way.
    const old = openDb(path)
    storeGame(old, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a' })))
    storeGame(old, 'chesscom', 'bob', normalizeGame(chesscomGame('d', 'alice', 'bob', 2_000_000_000, { uuid: 'd', time_class: 'daily', time_control: '1/86400', pgn: '1. d4 d5 1/2-1/2' })))
    for (const fen of [STANDARD_START, AFTER_E4, AFTER_D4]) evaluate(old, fen)
    old.prepare("INSERT INTO players VALUES ('chesscom', 'bob', 1, '{}', ?, 1)").run(JSON.stringify({ chess_blitz: { last: { rating: 1500 } }, chess_daily: { last: { rating: 1700 } } }))
    old.prepare("INSERT INTO players VALUES ('lichess', 'bob', NULL, '{}', ?, 1)").run(JSON.stringify({ perfs: { blitz: { rating: 1500 }, correspondence: { rating: 1700 } }, count: {} }))
    old.prepare("INSERT INTO archives VALUES ('bob', 2033, 5, NULL, 1, 1)").run()
    old.prepare("INSERT INTO events VALUES ('match', '12', 'Daily match', '', 'finished', '{}', 1)").run()
    old.prepare("INSERT INTO event_games (type, event_id, game_id) VALUES ('match', '12', 'd')").run()
    enqueue(old, 'analysis', { site: 'chesscom', username: 'bob', time_class: 'daily' })
    enqueue(old, 'analysis', { site: 'chesscom', username: 'bob', time_class: 'blitz' })
    old.exec('ALTER TABLE games DROP COLUMN updated_at; ALTER TABLE games ADD COLUMN start_time INTEGER; PRAGMA user_version = 2')
    old.close()

    const db = openDb(path)
    const all = (sql: string) => db.prepare(sql).all().map((r) => Object.values(r)[0])
    assert.deepEqual(all('SELECT id FROM games'), ['a'])
    assert.deepEqual(all("SELECT COUNT(*) FROM game_positions WHERE game_id = 'd'"), [0])
    assert.deepEqual(all('SELECT fen_key FROM evals ORDER BY fen_key').sort(), [fenKey(STANDARD_START), fenKey(AFTER_E4)].sort(), 'what only the daily game reached is gone')
    assert.deepEqual(all("SELECT stats_json FROM players ORDER BY site").map((s) => JSON.parse(String(s))),
      [{ chess_blitz: { last: { rating: 1500 } } }, { perfs: { blitz: { rating: 1500 } }, count: {} }])
    assert.deepEqual(all('SELECT game_count FROM archives'), [0], 'the month only had the daily game')
    assert.deepEqual(all('SELECT COUNT(*) FROM events'), [0])
    assert.deepEqual(all("SELECT json_extract(params_json, '$.time_class') FROM jobs"), ['blitz'])
    assert.ok(!db.prepare('PRAGMA table_info(games)').all().some((c) => c.name === 'start_time'))
    storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('b', 'alice', 'bob', 200, { uuid: 'b' })))
    assert.ok(Number(db.prepare("SELECT updated_at FROM games WHERE id = 'b'").get()!.updated_at) > 0)
    db.close()
    const raw = new DatabaseSync(path)
    assert.equal(Number(raw.prepare('PRAGMA user_version').get()!.user_version), 4)
    raw.exec('PRAGMA user_version = 99')
    raw.close()
    assert.throws(() => openDb(path), /newer version/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
