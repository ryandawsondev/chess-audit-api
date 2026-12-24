/** Lichess games, position search, exports, scores, batches, Maia, the explorer, puzzle search, events, OpenAPI and keys. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createKey } from '../src/api/auth.ts'
import { endpoints } from '../src/api/endpoints.ts'
import { buildOpenApi } from '../src/api/openapi.ts'
import { PubApiClient } from '../src/chesscom/client.ts'
import { VERSION } from '../src/config.ts'
import { moveScore, topMoves, type Evaluation } from '../src/engine/evaluations.ts'
import type { SearchResult } from '../src/engine/uci.ts'
import { Maia } from '../src/engine/maia.ts'
import { fenKey, replay, STANDARD_START, positionKey } from '../src/engine/replay.ts'
import { lichessResults, normalizeLichessGame, type LichessGame } from '../src/lichess/games.ts'
import { claimNext, enqueue, finishJob } from '../src/jobs/queue.ts'
import { runJob, type JobContext } from '../src/jobs/run.ts'
import { createLichessDb } from '../src/lichess/db.ts'
import { evalKey, packMove } from '../src/lichess/evals.ts'
import { buildPuzzleIndex, keyAfterMove } from '../src/lichess/puzzleIndex.ts'
import type { Db } from '../src/db.ts'
import { addGame, withApi } from './helpers.ts'

const START_KEY = fenKey(STANDARD_START)
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
const AFTER_D4_KEY = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -'
const q = encodeURIComponent

function threeGames(db: Db) {
  addGame(db, 'a', Date.UTC(2024, 0, 10) / 1000, { rated: true }) // 1. e4 e5 ... 4. Qxf7#: bob (black) is mated
  addGame(db, 'b', Date.UTC(2024, 0, 20) / 1000, { pgn: '1. d4 d5 1/2-1/2', white: { username: 'alice', rating: 1200, result: 'agreed', '@id': '' }, black: { username: 'Bob', rating: 1210, result: 'agreed', '@id': '' } })
  addGame(db, 'c', Date.UTC(2024, 1, 5) / 1000, { pgn: '1. e4 c5 0-1', white: { username: 'alice', rating: 1200, result: 'resigned', '@id': '' }, black: { username: 'Bob', rating: 1220, result: 'win', '@id': '' }, rated: false })
}

test('positions: games by position, moves from a position with results, export, months and delete', () => withApi(async (get, { db }) => {
  threeGames(db)
  const base = '/player/chesscom/bob'
  const reached = (await get(`${base}/games?fen=${q(AFTER_E4)}`)).body.games
  assert.deepEqual(reached.map((g: any) => [g.id, g.reached_at_ply]), [['c', 1], ['a', 1]])
  assert.equal('reached_at_ply' in (await get(`${base}/games`)).body.games[0], false)

  const white = (await get(`${base}/moves?fen=${q(STANDARD_START)}&by=opponent`)).body
  assert.deepEqual([white.games, white.wins, white.draws, white.losses], [3, 1, 1, 1])
  assert.deepEqual(white.moves.map((m: any) => [m.san, m.games, m.wins, m.losses, m.draws]), [['e4', 2, 1, 1, 0], ['d4', 1, 0, 0, 1]])
  assert.equal((await get(`${base}/moves?fen=${q(STANDARD_START)}`)).body.games, 0, 'bob never had white')
  const black = (await get(`${base}/moves?fen=${q(AFTER_E4)}&rated=true`)).body
  assert.deepEqual(black.moves.map((m: any) => m.uci), ['e7e5'], 'the casual game is filtered out')

  const csv = await get(`${base}/games/export?format=csv`)
  assert.match(csv.headers.get('content-type')!, /text\/csv/)
  assert.match(csv.headers.get('content-disposition')!, /chesscom-bob-games\.csv/)
  const rows = csv.text.trim().split('\r\n')
  assert.equal(rows.length, 4)
  assert.equal(rows[0].split(',')[0], 'id')
  const pgn = await get(`${base}/games/export?fen=${q(AFTER_E4)}`)
  assert.equal(pgn.text.match(/0-1|1-0/g)!.length, 2)

  assert.deepEqual((await get(`${base}/games/archives`)).body.archives.map((a: any) => [a.year, a.month, a.games]), [[2024, 1, 2], [2024, 2, 1]])

  const job = (await get(`${base}/sync`, { method: 'POST' })).body
  assert.equal((await get(base, { method: 'DELETE' })).status, 409)
  await get(`/job/${job.id}`, { method: 'DELETE' })
  const deleted = await get(base, { method: 'DELETE' })
  assert.deepEqual(deleted.body, { site: 'chesscom', username: 'bob', games_deleted: 3 })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM game_positions').get()!.n, 0)
  assert.equal((await get(base)).status, 404)
}))

const LICHESS_GAMES: LichessGame[] = [
  {
    id: 'aaaa1111', rated: true, variant: 'standard', speed: 'blitz', createdAt: 1_700_000_000_000, lastMoveAt: 1_700_000_300_000, status: 'mate',
    players: { white: { user: { id: 'bob', name: 'Bob' }, rating: 1500, ratingDiff: 6 }, black: { aiLevel: 3 } }, winner: 'white',
    opening: { eco: 'C20', name: "King's Pawn Game" }, clock: { initial: 180, increment: 2 },
    pgn: '[Event "Rated blitz game"]\n\n1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:03:00] } 2. Bc4 { [%clk 0:02:59] } 2... Nc6 { [%clk 0:02:58] } 3. Qh5 { [%clk 0:02:55] } 3... Nf6 { [%clk 0:02:50] } 4. Qxf7# { [%clk 0:02:54] } 1-0'
  },
  {
    id: 'bbbb2222', rated: false, variant: 'standard', speed: 'correspondence', createdAt: 1_700_100_000_000, lastMoveAt: 1_700_200_000_000, status: 'draw',
    players: { white: { user: { id: 'carol', name: 'Carol' }, rating: 1700 }, black: { user: { id: 'bob', name: 'Bob' }, rating: 1506 } },
    pgn: '1. d4 d5 1/2-1/2'
  },
  { id: 'cccc3333', variant: 'standard', speed: 'bullet', createdAt: 1, lastMoveAt: 1_700_300_000_000, status: 'aborted', players: { white: {}, black: {} }, pgn: '' }
]

test('Lichess: results in Chess.com codes, games downloaded as a stream and carried on from the newest', async () => {
  assert.deepEqual(lichessResults({ status: 'resign', winner: 'black' }), { white: 'resigned', black: 'win' })
  assert.deepEqual(lichessResults({ status: 'outoftime' }), { white: 'timevsinsufficient', black: 'timevsinsufficient' })
  const g = normalizeLichessGame(LICHESS_GAMES[0])
  assert.deepEqual([g.timeControl, g.timeClass, g.white.rating, g.black.username, g.moves[2].spentMs], ['180+2', 'blitz', 1506, 'Lichess AI level 3', 3000])

  const asked: string[] = []
  delete process.env.LICHESS_TOKEN // .env may set one: this test is for downloading without it.
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    asked.push(url)
    assert.equal((init?.headers as Record<string, string>).Authorization, undefined, 'no token set')
    if (url.includes('/api/user/')) return Response.json({ id: 'bob', username: 'Bob', createdAt: 1_600_000_000_000, seenAt: 1_700_000_000_000, perfs: { blitz: { rating: 1506 }, correspondence: { rating: 1700 } }, count: { all: 3 } })
    const since = Number(new URL(url).searchParams.get('since'))
    const lines = LICHESS_GAMES.filter((x) => x.lastMoveAt >= since).map((x) => JSON.stringify(x)).join('\n')
    return new Response(lines.slice(0, 40) === lines ? lines : new Blob([lines.slice(0, 500), lines.slice(500)]).stream(), { headers: { 'Content-Type': 'application/x-ndjson' } })
  }) as typeof fetch
  await withApi(async (get, { db }) => {
    const ctx: JobContext = {
      db, lichess: null, client: new PubApiClient({ userAgent: 'test' }), enginePath: null, engines: 1, stopping: () => false, fetchImpl, lichessBaseUrl: 'https://lichess.test'
    }
    const first = (await get('/player/lichess/Bob/sync', { method: 'POST' })).body
    assert.equal(first.params.site, 'lichess')
    await runJob(ctx, claimNext(db, 'sync')!)
    assert.deepEqual((await get(`/job/${first.id}`)).body.result, { games_stored: 1 }, 'the correspondence and aborted games are skipped')
    const profile = (await get('/player/lichess/bob')).body
    assert.deepEqual([profile.site, profile.url, profile.joined, profile.games.total, profile.games.by_time_class], ['lichess', 'https://lichess.org/@/bob', 1_600_000_000, 1, { blitz: 1 }])
    assert.deepEqual((await get('/player/lichess/bob/stats')).body.perfs, { blitz: { rating: 1506 } }, 'no correspondence rating')
    const game = (await get('/game/aaaa1111')).body
    assert.deepEqual([game.site, game.url, game.white.result, game.black.result, game.termination], ['lichess', 'https://lichess.org/aaaa1111', 'win', 'checkmated', 'Checkmate'])
    assert.equal((await get('/player/chesscom/bob')).body.games.total, 0, 'sites are kept apart')

    enqueue(db, 'sync', { site: 'lichess', username: 'bob' })
    await runJob(ctx, claimNext(db, 'sync')!)
    assert.equal(new URL(asked.at(-1)!).searchParams.get('since'), String(1_700_000_300_000), 'carries on from the newest game')
    const moves = (await get(`/player/lichess/bob/moves?fen=${q(STANDARD_START)}`)).body
    assert.deepEqual(moves.moves.map((m: any) => [m.san, m.wins]), [['e4', 1]])
  })
})

test('move scores: the same search when it ranked the move, else the next position turned round', () => {
  const sf = (lines: Evaluation['lines']): Evaluation => ({ source: 'stockfish', engine: 'sf', depth: 12, nodes: 50000, lines })
  const here = [sf([{ cp: 40, mate: null, wdl: [100, 850, 50], depth: 12, pv: ['e2e4'] }, { cp: 10, mate: null, depth: 11, pv: ['d2d4'] }])]
  assert.deepEqual(moveScore(here, 'd2d4', { terminal: null, evaluations: [] }), { cp: 10, mate: undefined, wdl: undefined, from: 'ranked_line', rank: 2, source: 'stockfish', depth: 11 })
  assert.deepEqual(moveScore(here, 'g1f3', { terminal: null, evaluations: [sf([{ cp: null, mate: -3, wdl: [0, 10, 990], pv: ['a7a6'] }])] }),
    { cp: undefined, mate: 4, wdl: [990, 10, 0], from: 'next_position', source: 'stockfish', depth: 12 })
  assert.deepEqual(moveScore(here, 'h5f7', { terminal: 'checkmate', evaluations: [] }), { terminal: 'checkmate', from: 'next_position' })
  assert.equal(moveScore([], 'e2e4', { terminal: null, evaluations: [] }), null)
})

test('evaluate a move, and scores in a game analysis, without an engine when the evaluations are stored', async () => {
  const lichess = createLichessDb(':memory:')
  lichess.prepare("INSERT INTO meta VALUES ('evals', '{\"positions\":1,\"importedAt\":1000}')").run()
  const insert = lichess.prepare('INSERT INTO evals VALUES (?, 40, 9000, 30, NULL, ?, 25, 800, 20, NULL, ?, 15, NULL, ?)')
  insert.setReadBigInts(true)
  insert.run(evalKey(START_KEY), Buffer.from(Uint16Array.of(packMove('e2e4')).buffer), packMove('d2d4'), packMove('e2e4'))
  await withApi(async (get, { db }) => {
    const e4 = (await get(`/position/move?fen=${q(STANDARD_START)}&move=e4`)).body
    assert.deepEqual([e4.move, e4.score], [{ san: 'e4', uci: 'e2e4' }, { cp: 30, from: 'ranked_line', rank: 1, source: 'lichess', depth: 40 }])
    assert.equal((await get(`/position/move?fen=${q(STANDARD_START)}&move=d2d4`)).status, 503, 'the position after d4 needs a search')
    db.prepare("INSERT INTO evals VALUES (?, 'sf', 50000, 14, ?, 1, ?)").run(AFTER_D4_KEY, JSON.stringify([{ cp: -25, mate: null, depth: 14, pv: ['d7d5'] }]), positionKey(AFTER_D4_KEY))
    const d4 = (await get(`/position/move?fen=${q(STANDARD_START)}&move=d2d4`)).body
    assert.deepEqual(d4.score, { cp: 25, from: 'next_position', source: 'stockfish', depth: 14 })
    assert.equal(d4.evaluations[0].source, 'lichess')
    assert.equal((await get(`/position/move?fen=${q(STANDARD_START)}&move=e5`)).status, 400)

    addGame(db, 'a', 100)
    db.prepare("UPDATE games SET analysed_at = 2000 WHERE id = 'a'").run()
    const positions = (await get('/game/a/analysis')).body.positions
    assert.deepEqual(positions[0].move.score, { cp: 30, from: 'ranked_line', rank: 1, source: 'lichess', depth: 40 })
    assert.deepEqual(positions[6].move.score, { terminal: 'checkmate', from: 'next_position' })
    assert.equal(positions[1].move.score, undefined, 'nothing known about the next position')
  }, { lichess })
  lichess.close()
})

test('batch evaluation: positions in the body, checked line by line, queued once, results in order', () => withApi(async (get) => {
  const send = (body: string) => get('/positions/evaluation', { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } })
  const body = `${STANDARD_START}\n\n  ${AFTER_E4}  \n`
  const job = await send(body)
  assert.equal(job.status, 202)
  assert.deepEqual([job.body.kind, job.body.params.positions], ['evaluate', 2])
  assert.equal((await send(body)).body.id, job.body.id)
  assert.match((await send(`${STANDARD_START}\nnonsense`)).body.message, /^Line 2: the FEN is not valid/)
  assert.equal((await send('')).status, 400)
  assert.equal((await send('x'.repeat(300 * 1024))).status, 413)
  const results = (await get(`/job/${job.body.id}/evaluations`)).body
  assert.deepEqual(results.positions.map((p: any) => [p.fen, p.side_to_move, p.evaluations.length]), [[STANDARD_START, 'white', 0], [AFTER_E4, 'black', 0]])
  assert.equal((await get('/job/999/evaluations')).status, 404)
}))

test('Maia: probabilities for legal moves, most likely first, and the score turned to the side to move', async () => {
  const maia = new Maia(process.execPath, [fileURLToPath(new URL('./fixtures/fake-maia.mjs', import.meta.url))])
  try {
    await withApi(async (get) => {
      const white = (await get(`/position/human-moves?fen=${q(STANDARD_START)}&rating=1800`)).body
      assert.deepEqual(white.moves.map((m: any) => [m.san, m.probability]), [['e4', 0.6], ['d4', 0.3]], 'illegal e7e5 dropped')
      assert.deepEqual([white.expected_score, white.rating, white.opponent_rating, white.model], [0.55, 1800, 1800, 'Maia-2 rapid'])
      const black = (await get(`/position/human-moves?fen=${q(AFTER_E4)}`)).body
      assert.equal(black.expected_score, 0.45)
      const failed = await get(`/position/human-moves?fen=${q('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')}`)
      assert.deepEqual([failed.status, failed.body.message], [503, 'no model for this'])
    }, { maia })
    await withApi(async (get) => assert.equal((await get(`/position/human-moves?fen=${q(STANDARD_START)}`)).status, 503))
  } finally {
    maia.close()
  }
})

test('explorer: needs the token, sends it only to Lichess, names castling by its real move, and is kept', async () => {
  const before = process.env.LICHESS_TOKEN
  const seen: { url: string; auth?: string }[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: (init?.headers as Record<string, string>).Authorization })
    if (url.includes('tablebase')) return Response.json({ category: 'win', dtz: 1, dtm: 1, moves: [] })
    return Response.json({ white: 10, draws: 5, black: 3, moves: [{ uci: 'e1h1', san: 'O-O', averageRating: 2100, white: 6, draws: 3, black: 1 }],
      topGames: [{ id: 'g1', winner: null, white: { name: 'A', rating: 2500 }, black: { name: 'B', rating: 2490 }, year: 2020, month: '2020-05' }], opening: { eco: 'C50', name: 'Italian Game' } })
  }) as typeof fetch
  const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'
  try {
    delete process.env.LICHESS_TOKEN
    await withApi(async (get) => {
      assert.match((await get(`/position/explorer?fen=${q(fen)}`)).body.message, /needs a token/)
      process.env.LICHESS_TOKEN = 'secret-token'
      const r = (await get(`/position/explorer?fen=${q(fen)}&speeds=blitz,rapid&ratings=1600,1800&since=2023-01`)).body
      assert.deepEqual([r.white, r.moves[0].uci, r.moves[0].average_rating, r.top_games[0].month, r.top_games[0].winner], [10, 'e1g1', 2100, 5, undefined])
      const url = new URL(seen[0].url)
      assert.deepEqual([url.host, url.pathname, url.searchParams.get('speeds'), url.searchParams.get('since'), seen[0].auth], ['explorer.lichess.ovh', '/lichess', 'blitz,rapid', '2023-01', 'Bearer secret-token'])
      await get(`/position/explorer?fen=${q(fen)}&speeds=blitz,rapid&ratings=1600,1800&since=2023-01`)
      assert.equal(seen.length, 1, 'kept')
      await get(`/position/explorer?fen=${q(fen)}&database=masters&since=2001-06`)
      assert.equal(new URL(seen[1].url).searchParams.get('since'), '2001', 'masters counts years')
      assert.equal((await get(`/position/explorer?fen=${q(fen)}&speeds=slow`)).status, 400)
      await get(`/position/tablebase?fen=${q('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')}`)
      assert.equal(seen.at(-1)!.auth, undefined, 'the tablebase never gets the token')
    }, { fetchImpl })
  } finally {
    if (before === undefined) delete process.env.LICHESS_TOKEN
    else process.env.LICHESS_TOKEN = before
  }
})

test('puzzle index: the solver’s position matches chess.js, and puzzles are found by opening and position', async () => {
  const italian = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3'
  assert.equal(keyAfterMove(italian, 'g8f6'), 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq -')
  assert.equal(keyAfterMove('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1c1'), 'r3k2r/8/8/8/8/8/8/2KR3R b kq -')
  assert.equal(keyAfterMove('4k3/8/8/8/1p6/8/P7/4K3 w - - 0 1', 'a2a4'), '4k3/8/8/8/Pp6/8/8/4K3 b - a3', 'en passant possible')

  const lichess = createLichessDb(':memory:')
  const add = lichess.prepare('INSERT INTO puzzles VALUES (?, ?, ?, ?, 75, 90, 500, ?, NULL, ?)')
  add.run('p1', italian, 'g8f6 f3g5 d7d5', 1200, 'fork short', 'Italian_Game Italian_Game_Two_Knights_Defense')
  add.run('p2', italian, 'f8c5 c2c3 g8f6', 1500, 'pin', 'Italian_Game')
  add.run('p3', STANDARD_START, 'e2e4 e7e5', 1300, 'opening', '')
  lichess.prepare("INSERT INTO puzzle_themes SELECT 'fork', 1200, 'p1'").run()
  lichess.prepare("INSERT INTO meta VALUES ('puzzles', ?)").run(JSON.stringify({ puzzles: 3, themes: { fork: 1, short: 1, pin: 1, opening: 1 }, importedAt: 1000 }))
  await withApi(async (get, { db }) => {
    assert.equal((await get('/puzzles?opening=Italian_Game')).status, 503, 'index not built')
    buildPuzzleIndex(db, lichess)
    const page1 = (await get('/puzzles?opening=Italian_Game&limit=1&min_rating=0&max_rating=3000')).body
    assert.deepEqual(page1.puzzles.map((p: any) => p.id), ['p1'])
    const page2 = (await get(page1.next)).body
    assert.deepEqual([page2.puzzles.map((p: any) => p.id), page2.next], [['p2'], undefined])
    assert.deepEqual((await get('/puzzles?opening=Italian_Game&themes=pin&min_rating=0')).body.puzzles.map((p: any) => p.id), ['p2'])
    const solver = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'
    assert.deepEqual((await get(`/puzzles?fen=${q(solver)}`)).body.puzzles.map((p: any) => p.id), ['p1'])
    assert.deepEqual((await get('/puzzles/openings')).body.openings[0], { key: 'Italian_Game', name: 'Italian Game', puzzles: 2 })
    assert.equal((await get('/puzzles/random?opening=Italian_Game_Two_Knights_Defense&min_rating=0')).body.id, 'p1')
    assert.match((await get('/puzzles?opening=Nope')).body.message, /Unknown opening tag/)
    assert.equal((await get('/puzzles')).status, 400)
    assert.deepEqual((await get('/status')).body.lichess.puzzle_index.outdated, false)
  }, { lichess })
  lichess.close()
})

test('events: a job’s progress is pushed until it finishes', () => withApi(async (get, { db }) => {
  const { job } = enqueue(db, 'analysis', { game_id: 'x' })
  setTimeout(() => finishJob(db, job.id, 'done', { result: { games_analysed: 1 } }), 700)
  const started = Date.now()
  const r = await get(`/job/${job.id}/events`)
  assert.match(r.headers.get('content-type')!, /text\/event-stream/)
  const events = r.text.trim().split('\n\n').map((block) => JSON.parse(block.split('\n')[1].slice(6)))
  assert.deepEqual(events.map((e) => e.status), ['queued', 'done'])
  assert.ok(Date.now() - started < 5000)
  assert.equal((await get('/job/77/events')).status, 404)
}))

test('OpenAPI: the file is up to date, and every response type is described', () => withApi(async (get) => {
  const built = buildOpenApi(VERSION)
  assert.deepEqual(JSON.parse(readFileSync('docs/public/openapi.json', 'utf8')), built, 'run `npm run openapi`')
  const schemas = (built.components as { schemas: Record<string, unknown> }).schemas
  for (const e of endpoints) assert.ok(e.response === 'string' || e.response in schemas, `${e.id}: ${e.response}`)
  const served = await get('/openapi.json')
  assert.equal(served.status, 503, 'not loaded in this test server')
}, {}))

test('keys: required when set, read-only keys can’t change things, and limits answer 429', async () => {
  await withApi(async (get, { db }) => {
    const none = await get('/players')
    assert.deepEqual([none.status, none.headers.get('www-authenticate')], [401, 'Bearer'])
    assert.equal((await get('/players', { headers: { Authorization: 'Bearer nope' } })).status, 401)
    const { key } = createKey(db, 'test', true)
    const reader = createKey(db, 'reader', false).key
    assert.equal((await get('/players', { headers: { Authorization: `Bearer ${key}` } })).status, 200)
    assert.equal((await get('/player/chesscom/bob/sync', { method: 'POST', headers: { Authorization: `Bearer ${reader}` } })).status, 403)
    assert.equal((await get('/player/chesscom/bob/sync', { method: 'POST', headers: { Authorization: `Bearer ${key}` } })).status, 202)
    const preflight = await get('/players', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } })
    assert.match(preflight.headers.get('access-control-allow-headers')!, /Authorization/)
  }, {}, { requireKey: true })

  await withApi(async (get) => {
    const statuses = []
    for (let i = 0; i < 4; i++) statuses.push((await get('/players')).status)
    assert.deepEqual(statuses, [200, 200, 200, 429])
  }, {}, { limits: { requests: 3, searches: 0, jobs: 0 } })
  await withApi(async (get) => {
    assert.equal((await get('/player/chesscom/bob/sync', { method: 'POST' })).status, 202)
    const second = await get('/player/chesscom/bob/analysis', { method: 'POST' })
    assert.equal(second.status, 429)
    assert.ok(Number(second.headers.get('retry-after')) > 3000)
  }, {}, { limits: { requests: 0, searches: 0, jobs: 1 } })
})

test('top moves: Lichess scores only when it has one for every move, else all from our search', async () => {
  const lichess = createLichessDb(':memory:')
  const insert = lichess.prepare('INSERT INTO evals (key, depth, knodes, cp, mate, pv) VALUES (?, ?, 9000, ?, ?, ?)')
  insert.setReadBigInts(true)
  const know = (moves: string[], cp: number | null, mate: number | null = null, depth = 40) => insert.run(evalKey(replay(moves, null).positions.at(-1)!.fenKey), depth, cp, mate, Buffer.from(Uint16Array.of(packMove('a7a6')).buffer))
  const line = (uci: string, cp: number) => ({ multipv: 1, depth: 14, cp, mate: null, wdl: null, pv: [uci] })
  const search = { depth: 14, timeMs: 1, lines: [line('g1f3', 30), line('d2d4', 28), line('e2e4', 25)] } as unknown as SearchResult
  know(['Nf3'], -20)
  know(['d4'], -31)
  const before = topMoves(lichess, STANDARD_START, search)
  assert.deepEqual([before.source, before.moves.map((m) => [m.san, m.cp])], ['stockfish', [['Nf3', 30], ['d4', 28], ['e4', 25]]])
  know(['e4'], -35)
  const after = topMoves(lichess, STANDARD_START, search)
  assert.deepEqual([after.source, after.moves.map((m) => [m.san, m.cp, m.depth])], ['lichess', [['e4', 35, 40], ['d4', 31, 40], ['Nf3', 20, 40]]])
  // A move our search missed is ranked too if Lichess has it, and one it doesn't have changes nothing.
  know(['c4'], -33)
  know(['a4'], -90, null, 20) // too shallow to be added
  assert.deepEqual(topMoves(lichess, STANDARD_START, search).moves.map((m) => [m.san, m.cp]), [['e4', 35], ['c4', 33], ['d4', 31]])
  assert.deepEqual(topMoves(lichess, STANDARD_START, search, 3, ['g1f3', 'd2d4']).moves.map((m) => m.san), ['d4', 'Nf3'], 'only the moves asked for')
  // Mate now beats mate later, and both beat any score.
  const mating = topMoves(null, '6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1', { ...search, lines: [line('e1e7', 900), { ...line('e1e8', 0), cp: null, mate: 1 }] } as unknown as SearchResult)
  assert.deepEqual(mating.moves.map((m) => m.san), ['Re8#', 'Re7'])
  lichess.close()
})
