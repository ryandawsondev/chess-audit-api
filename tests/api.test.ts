/** The API over real HTTP, with an in-memory database and no outside requests. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { request } from 'node:http'
import { endpoints } from '../src/api/endpoints.ts'
import { handlers, materialOf, sanLine } from '../src/api/handlers.ts'
import { fenKey, STANDARD_START } from '../src/engine/replay.ts'
import { evalKey, packMove } from '../src/lichess/evals.ts'
import { createLichessDb } from '../src/lichess/db.ts'
import { parseOpeningsTsv, storeOpenings } from '../src/lichess/openings.ts'
import { addGame, withApi } from './helpers.ts'

test('catalogue: every endpoint has a handler, a unique address, and examples that pass its own checks', () => {
  assert.deepEqual(Object.keys(handlers).sort(), endpoints.map((e) => e.id).sort())
  assert.equal(new Set(endpoints.map((e) => `${e.method} ${e.path}`)).size, endpoints.length)
  for (const e of endpoints) {
    assert.deepEqual([...e.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]), e.params.map((p) => p.name), e.id)
    for (const p of [...e.params, ...e.query]) {
      for (const v of [p.example, p.default]) if (v && p.pattern) assert.match(v, new RegExp(`^(?:${p.pattern})$`), `${e.id} ${p.name}`)
    }
  }
})

test('games: newest first, filtered, and paged without gaps when times are equal', () => withApi(async (get, { db }) => {
  for (const [id, t] of [['a', 100], ['b', 200], ['c', 200], ['d', 200], ['e', 300]] as const) addGame(db, id, t)
  addGame(db, 'rapid', 400, { time_class: 'rapid', time_control: '600' })
  db.prepare("UPDATE games SET analysed_at = 1 WHERE id = 'b'").run()

  const seen: string[] = []
  let next: string | undefined = '/player/chesscom/BOB/games?time_class=blitz&limit=2'
  while (next) {
    const { status, body } = await get(next)
    assert.equal(status, 200)
    seen.push(...body.games.map((g: { id: string }) => g.id))
    next = body.next
  }
  assert.deepEqual(seen, ['e', 'd', 'c', 'b', 'a'])
  const ids = async (q: string) => (await get(`/player/chesscom/bob/games?${q}`)).body.games.map((g: { id: string }) => g.id)
  assert.deepEqual(await ids('analysed=true'), ['b'])
  assert.deepEqual(await ids('from=100&to=200'), ['a'])

  const { body: player } = await get('/player/chesscom/bob')
  assert.deepEqual(player.games, { total: 6, analysed: 1, by_time_class: { blitz: 5, rapid: 1 } })
  assert.equal(player.synced_at, 5)
  assert.equal('title' in player, false, 'missing fields are left out')
}))

test('game: moves, clocks and PGN', () => withApi(async (get, { db }) => {
  addGame(db, 'a', 100)
  const { body } = await get('/game/a')
  assert.equal(body.moves.length, 7)
  assert.deepEqual(body.moves[5], { ply: 6, colour: 'black', san: 'Nf6', clock_ms: 170000, spent_ms: 7000 })
  assert.equal(body.opening.eco, 'C20')
  const pgn = await get('/game/a/pgn')
  assert.match(pgn.headers.get('content-type')!, /x-chess-pgn/)
  assert.match(pgn.body, /Qxf7#/)
}))

test('errors are JSON with a useful message', () => withApi(async (get, { db }) => {
  addGame(db, 'variant', 100, { rules: 'chess960' })
  const cases: [string, number, RegExp, RequestInit?][] = [
    ['/nope', 404, /no endpoint/],
    ['/player/chesscom/nobody', 404, /POST \/player\/chesscom\/nobody\/sync/],
    ['/player/bob', 404, /no endpoint/],
    ['/player/fics/bob', 400, /one of: chesscom, lichess/],
    ['/player/chesscom/bob/games?limit=0', 400, /1 to 200/],
    ['/player/chesscom/bob/games?limt=5', 400, /Unknown parameter "limt"/],
    ['/player/chesscom/bob/games?time_class=fast', 400, /comma separated: classical/],
    ['/player/chesscom/bob/games?time_class=daily', 400, /comma separated: classical/],
    ['/player/chesscom/bob/games?time_control=1/86400', 400, /time_control/],
    ['/player/chesscom/%E0%A4%A/games', 400, /username/],
    ['/position/evaluation', 400, /"fen" is missing/],
    ['/position/evaluation?fen=hello', 400, /not valid/],
    ['/position/evaluation?fen=4k3/8/8/8/8/8/8/4K2R+b+-+-', 503, /Stockfish is not installed/],
    ['/position/evaluation?fen=4k3/8/8/8/8/8/4R3/4K3+w+-+-', 400, /not a possible position/],
    ['/position/tablebase?fen=' + encodeURIComponent(STANDARD_START), 400, /7 or fewer/],
    ['/puzzles/random', 503, /not been imported/],
    ['/game/variant/analysis', 409, /standard chess/, { method: 'POST' }],
    ['/game/variant/analysis', 404, /not been analysed/],
    ['/players', 405, /takes GET/, { method: 'POST' }],
    ['/job/99', 404, /no job 99/]
  ]
  for (const [path, status, message, init] of cases) {
    const r = await get(path, init)
    assert.equal(r.status, status, `${path}: ${JSON.stringify(r.body)}`)
    assert.equal(r.body.code, status)
    assert.match(r.body.message, message)
  }
}))

test('ETag: an unchanged reply is a 304 with no body', () => withApi(async (get) => {
  const first = await get('/player/chesscom/bob')
  const again = await get('/player/chesscom/bob', { headers: { 'If-None-Match': first.headers.get('etag')! } })
  assert.equal(again.status, 304)
  assert.equal(again.body, '')
}))

test('other websites and rebound host names are refused, local pages allowed', () => withApi(async (get, { db }, port) => {
  const evil = await get('/player/chesscom/bob/sync', { method: 'POST', headers: { Origin: 'https://evil.example' } })
  assert.equal(evil.status, 403)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()!.n, 0)
  const docs = await get('/players', { headers: { Origin: 'http://localhost:5173' } })
  assert.equal(docs.headers.get('access-control-allow-origin'), 'http://localhost:5173')
  const status = await new Promise((resolve) => request({ port, path: '/players', headers: { Host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode) }).end())
  assert.equal(status, 403)
}))

test('jobs: the same work is queued once, can be read and cancelled', () => withApi(async (get) => {
  const post = (path: string) => get(path, { method: 'POST' })
  const a = await post('/player/chesscom/bob/analysis?limit=5')
  assert.equal(a.status, 202)
  assert.equal(a.headers.get('location'), a.body['@id'])
  assert.equal((await post('/player/chesscom/bob/analysis?limit=5')).body.id, a.body.id)
  assert.notEqual((await post('/player/chesscom/bob/analysis?limit=6')).body.id, a.body.id)
  assert.equal((await get(`/job/${a.body.id}`)).body.status, 'queued')
  assert.equal((await get(`/job/${a.body.id}`, { method: 'DELETE' })).body.status, 'cancelled')
  assert.equal((await get('/jobs?status=queued')).body.jobs.length, 1)
}))

test('Lichess data: evaluations, openings and game analysis need no engine where Lichess ranked two moves', async () => {
  const lichess = createLichessDb(':memory:')
  storeOpenings(lichess, parseOpeningsTsv("eco\tname\tpgn\nC20\tKing's Pawn Game\t1. e4 e5").lines, 'test')
  lichess.prepare("INSERT INTO meta VALUES ('evals', '{\"positions\":1,\"importedAt\":1000}')").run()
  // Deepest search ranked one move, a shallower one ranked two.
  const insert = lichess.prepare('INSERT INTO evals VALUES (?, 40, 9000, 30, NULL, ?, 25, 800, 20, NULL, ?, 15, NULL, ?)')
  insert.setReadBigInts(true) // the 64-bit key comes back as the row ID
  insert.run(evalKey(fenKey(STANDARD_START)), Buffer.from(Uint16Array.of(packMove('e2e4')).buffer), packMove('d2d4'), packMove('e2e4'))
  await withApi(async (get, { db }) => {
    const { body } = await get(`/position/evaluation?fen=${encodeURIComponent(fenKey(STANDARD_START))}`)
    assert.deepEqual(body.evaluations.map((e: any) => [e.source, e.depth, e.lines.map((l: any) => [l.cp, l.pv[0], l.san[0]])]), [
      ['lichess', 40, [[30, 'e2e4', 'e4']]], ['lichess', 25, [[20, 'd2d4', 'd4'], [15, 'e2e4', 'e4']]]
    ])
    addGame(db, 'a', 100)
    db.prepare("UPDATE games SET analysed_at = 2000 WHERE id = 'a'").run()
    const analysis = (await get('/game/a/analysis')).body
    assert.deepEqual(analysis.opening, { eco: 'C20', name: "King's Pawn Game", ply: 2 })
    assert.deepEqual(analysis.positions.map((p: any) => p.in_book), [true, true, true, false, false, false, false, false])
    assert.equal(analysis.positions[7].terminal, 'checkmate')
    assert.deepEqual(analysis.positions[0].material, { white: { pawns: 8, pieces: 31 }, black: { pawns: 8, pieces: 31 } })
    assert.deepEqual(analysis.positions[0].evaluations[0].lines[0], { cp: 30, pv: ['e2e4'], san: ['e4'] })
    assert.equal(JSON.stringify(analysis).match(/blunder|mistake|accuracy/), null, 'no judgement in the analysis')
    assert.deepEqual((await get('/openings?name=pawn king&eco=c2')).body.openings[0].uci, ['e2e4', 'e7e5'])
    assert.equal((await get('/status')).body.lichess.openings.lines, 1)
  }, { lichess })
  lichess.close()
})

test('tablebase: asked once, results turned to the mover’s side; a 429 pauses requests', async () => {
  let calls = 0
  let status = 200
  const fetchImpl = (async () => {
    calls++
    return status === 200
      ? Response.json({ category: 'draw', dtz: 0, dtm: null, moves: [{ uci: 'e1d2', san: 'Kd2', category: 'draw' }, { uci: 'e1f1', san: 'Kf1', category: 'win' }] })
      : new Response('', { status })
  }) as typeof fetch
  await withApi(async (get) => {
    const fen = encodeURIComponent('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')
    const { body } = await get(`/position/tablebase?fen=${fen}`)
    assert.equal(body.result, 'draw')
    assert.deepEqual(body.moves.map((m: any) => m.result), ['draw', 'loss'])
    await get(`/position/tablebase?fen=${fen}`)
    assert.equal(calls, 1)
    status = 429
    const other = `/position/tablebase?fen=${encodeURIComponent('8/8/8/4k3/8/4P3/8/4K3 w - - 0 1')}`
    assert.equal((await get(other)).status, 503)
    status = 200
    assert.equal((await get(other)).status, 503, 'still paused')
    assert.equal(calls, 2)
  }, { fetchImpl })
})

test('positions: material per side, and SAN that stops where a line stops applying', () => {
  assert.deepEqual(materialOf('4k3/8/8/8/8/8/1P6/RN2K2Q w - - 0 1'), { white: { pawns: 1, pieces: 17 }, black: { pawns: 0, pieces: 0 } })
  assert.deepEqual(sanLine(STANDARD_START, ['g1f3', 'g8f6', 'e1e8', 'd2d4']), ['Nf3', 'Nf6'])
})
