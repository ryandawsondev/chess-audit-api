/** Options shared across endpoints: which games, which moves, whose evaluations, which puzzles, and what a reply contains. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppContext } from '../src/api/handlers.ts'
import { syncGroup } from '../src/chesscom/groups.ts'
import { PubApiClient } from '../src/chesscom/client.ts'
import { syncPlayer } from '../src/chesscom/sync.ts'
import { parsePgn } from '../src/chesscom/pgn.ts'
import type { FinishedGame } from '../src/chesscom/types.ts'
import type { Db } from '../src/db.ts'
import { analyseGames } from '../src/engine/analyse.ts'
import { storeEvaluation, topMoves } from '../src/engine/evaluations.ts'
import { fenKey, replay, STANDARD_START } from '../src/engine/replay.ts'
import { gamesToAnalyse } from '../src/jobs/run.ts'
import { createLichessDb } from '../src/lichess/db.ts'
import { randomPuzzle } from '../src/lichess/puzzles.ts'
import { addGame, chesscomGame, withApi, withFakeChesscom } from './helpers.ts'

const P = '/player/chesscom/bob'
const q = encodeURIComponent
const ids = (body: any) => body.games.map((g: any) => g.id)
const who = (username: string, result: string, rating = 1200) => ({ username, rating, result, '@id': '' }) as FinishedGame['white']
const fensOf = (sans: string) => replay(sans.split(' '), null).positions.map((p) => p.fen)
const post = (get: any, path: string, body?: string) => get(path, { method: 'POST', body })
const evaluate = (db: Db, fen: string, cp: number, best = 'a2a3') =>
  storeEvaluation(db, fenKey(fen), 'sf', { bestmove: best, nodes: 50_000, depth: 10, timeMs: 1, lines: [{ multipv: 1, cp, mate: null, wdl: null, depth: 10, seldepth: 10, pv: [best] }] } as never)

/** a: lost to mate as black, blitz. b: won, blitz. c: drawn, rapid. d: lost on time, bullet. e: a chess960 win. */
function games(db: Db) {
  addGame(db, 'a', 1000)
  addGame(db, 'b', 2000, { pgn: '[ECO "B20"]\n\n1. e4 c5 2. Nf3 0-1', white: who('carol', 'resigned', 1450), black: who('Bob', 'win', 1210) })
  addGame(db, 'c', 3000, { pgn: '1. d4 d5 1/2-1/2', white: who('Bob', 'agreed', 1300), black: who('alice', 'agreed', 1190), time_class: 'rapid', time_control: '600' })
  addGame(db, 'd', 90_000, { pgn: '1. e4 e5 2. Nf3 0-1', white: who('Bob', 'timeout', 1220), black: who('dave', 'win', 1290), time_class: 'bullet', time_control: '60' })
  addGame(db, 'e', 200_000, { pgn: '1. e4 e5 1-0', white: who('Bob', 'win'), black: who('alice', 'checkmated'), rules: 'chess960' })
}

test('game filters: lists, endings, rules, ratings, ECO, and an earlier stretch', () => withApi(async (get, { db }) => {
  games(db)
  const list = async (query: string) => ids((await get(`${P}/games?${query}`)).body)
  assert.deepEqual(await list('time_class=blitz,rapid&rules=chess'), ['c', 'b', 'a'])
  assert.deepEqual(await list('time_control=60,600'), ['d', 'c'])
  assert.deepEqual(await list('result=win,draw'), ['e', 'c', 'b'])
  assert.deepEqual(await list('result=loss,draw&time_class=rapid,bullet'), ['d', 'c'], 'either result, and either class')
  assert.deepEqual(await list('ending=checkmated'), ['e', 'a'], 'won and lost')
  assert.deepEqual(await list('ending=timeout,resigned'), ['d', 'b'])
  assert.deepEqual(await list('rules=chess960'), ['e'])
  assert.deepEqual(await list('eco=b2'), ['b'])
  assert.deepEqual(await list('min_opponent_rating=1200&max_opponent_rating=1290&rules=chess'), ['d', 'a'])
  assert.deepEqual(await list('min_player_rating=1220'), ['d', 'c'])
  assert.deepEqual(await list('skip=1&last=2'), ['d', 'c'])
  assert.deepEqual(await list('skip=3'), ['b', 'a'])
  assert.deepEqual(await list('colour=white&skip=1&last=1'), ['d'], 'counted among what the other filters leave')
  const first = (await get(`${P}/games?order=oldest&limit=2`)).body
  assert.deepEqual([ids(first), ids((await get(first.next)).body)], [['a', 'b'], ['c', 'd']])
  assert.equal((await get(`${P}/games?time_class=blitz,daily`)).status, 400)
  // The same filters everywhere, a reached position included.
  const e5 = q(fensOf('e4 e5')[2])
  assert.equal((await get(`${P}/results?rules=chess&fen=${e5}`)).body.games, 2)
  assert.deepEqual((await get(`${P}/opponents?rules=chess&fen=${e5}`)).body.opponents.map((o: any) => o.username), ['dave', 'alice'])
  assert.deepEqual((await get(`${P}/games/archives?time_class=blitz`)).body.archives.map((a: any) => a.games), [3])
  assert.equal((await get(`${P}/vs/alice?last=1&limit=0`)).body.games, 1, 'the last game between the two')
  const job = (await post(get, `${P}/analysis?time_class=blitz,rapid&ending=agreed,resigned&skip=1`)).body
  assert.deepEqual(gamesToAnalyse(db, job.params), ['b'], 'jobs take them too')
}))

test('results: groups of several things, rating bands, dates and small groups', () => withApi(async (get, { db }) => {
  games(db)
  const by = async (query: string) => (await get(`${P}/results?rules=chess&${query}`)).body
  const keys = (r: any) => Object.fromEntries(r.groups.map((g: any) => [g.key, g.games]))
  const both = await by('by=colour,time_class')
  assert.deepEqual(both.by, ['colour', 'time_class'])
  assert.deepEqual(keys(both), { 'black,blitz': 2, 'white,bullet': 1, 'white,rapid': 1 })
  assert.deepEqual(both.groups[0].keys, { colour: 'black', time_class: 'blitz' })
  assert.deepEqual((await by('by=opponent_rating')).groups.map((g: any) => g.key), ['1100', '1200', '1400'])
  assert.deepEqual(keys(await by('by=opponent_rating&band=500')), { 1000: 4 })
  assert.deepEqual(keys(await by('by=date')), { '1970-01-01': 3, '1970-01-02': 1 })
  assert.deepEqual(keys(await by('by=year')), { 1970: 4 })
  assert.deepEqual(keys(await by('by=time_class&min_games=2')), { blitz: 2 })
  assert.deepEqual(keys((await get(`${P}/results?by=rules`)).body), { chess: 4, chess960: 1 })
  evaluate(db, fensOf('e4')[1], 0)
  const at = (await by('by=time_class&at_ply=1')).groups
  assert.deepEqual(at.map((g: any) => [g.key, g.evaluated, g.mean_win_chance]), [['blitz', 2, 50], ['bullet', 1, 50], ['rapid', 0, undefined]])
}))

test('counted games: tree tops and win chances, move minimums, opponent order', () => withApi(async (get, { db }) => {
  games(db)
  evaluate(db, fensOf('e4')[1], -100) // Black to move, and worse
  const tree = (await get(`${P}/tree?rules=chess&depth=20&top=1&win_chance=true`)).body
  assert.deepEqual(tree.moves.map((m: any) => m.san), ['e4'])
  assert.ok(tree.moves[0].white_win_chance > 55, 'White’s view')
  assert.deepEqual(tree.moves[0].moves.map((m: any) => [m.san, m.white_win_chance]), [['e5', undefined]])
  assert.equal('white_win_chance' in (await get(`${P}/tree?rules=chess`)).body.moves[0], false)
  assert.deepEqual((await get(`${P}/moves?rules=chess&by=opponent&min_games=2&fen=${q(STANDARD_START)}`)).body.moves.map((m: any) => m.san), ['e4'])
  const order = async (by: string) => (await get(`${P}/opponents?rules=chess&order=${by}`)).body.opponents.map((o: any) => o.username)
  assert.deepEqual([await order('games'), await order('recent'), await order('rating')], [['alice', 'dave', 'carol'], ['dave', 'alice', 'carol'], ['carol', 'dave', 'alice']])
}))

test('moves counted: by phase and clock, and by ply', () => withApi(async (get, { db }) => {
  games(db)
  const clock = async (query: string) => (await get(`${P}/clock?${query}`)).body
  const byPly = await clock('include=ply')
  assert.deepEqual(byPly.player.by_ply.map((m: any) => [m.ply, m.moves, m.mean_ms]), [[1, 1, 1000], [3, 1, 2000], [5, 1, 7000]])
  assert.equal('by_phase' in byPly.player, false)
  assert.equal((await clock('max_clock=179')).player.moves, 1)
  assert.equal((await clock('phases=opening')).player.moves, 3)
  const none = await clock('phases=endgame')
  assert.deepEqual([none.games, none.player.moves], [0, 0])
}))

test('score loss: the cap, more groups, and one source', () => withApi(async (get, { db }) => {
  games(db)
  db.prepare("UPDATE games SET analysed_at = 1 WHERE id = 'a'").run()
  const cps = [0, 0, 0, 0, 200, 0, 1000]
  fensOf('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#').slice(0, 7).forEach((fen, i) => evaluate(db, fen, cps[i], 'h7h6'))
  const loss = async (query: string) => (await get(`${P}/score-loss?${query}`)).body
  const byPly = await loss('by=ply')
  assert.deepEqual(Object.entries(byPly.player.groups).map(([k, g]: any) => [k, g.mean_cp]), [['1', 0], ['3', 200], ['5', 1000]])
  assert.equal((await loss('by=ply&cap=300')).player.groups['5'].mean_cp, 300)
  assert.deepEqual(Object.keys((await loss('by=colour')).player.groups), ['black'])
  assert.deepEqual(Object.keys((await loss('by=result')).opponent.groups), ['loss'], 'the game’s result, for the player')
  assert.equal((await loss('phases=endgame')).player.moves, 0)
  const lichess = await loss('source=lichess')
  assert.deepEqual([lichess.player.moves, lichess.unscored], [0, 7], 'no Lichess data here')
}))

test('exports and PGN: chosen columns, one game per line, and scores written in', () => withApi(async (get, { db }) => {
  games(db)
  const csv = (await get(`${P}/games/export?format=csv&columns=white,id&order=newest&last=2`)).text
  assert.equal(csv, 'white,id\r\nBob,e\r\nBob,d\r\n')
  const lines = (await get(`${P}/games/export?format=ndjson&include=moves,phases&from_ply=1&to_ply=2`)).text.trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines.map((g) => g.id), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(lines[1].moves.map((m: any) => [m.ply, m.san]), [[2, 'c5']])
  assert.deepEqual((await get('/game/a?from_ply=5')).body.moves.map((m: any) => m.san), ['Nf6', 'Qxf7#'])

  const original = (await get('/game/a/pgn')).text
  assert.match(original, /%clk 0:02:59/)
  const all = fensOf('e4 e5 Bc4')
  evaluate(db, all[1], -30)
  evaluate(db, all[2], 25)
  const scored = (await get('/game/a/pgn?evals=true')).text
  assert.match(scored, /^\[ECO "C20"\]\n\n1\. e4 \{ \[%eval 0\.30\] \[%clk 0:03:00\] \} 1\.\.\. e5 \{ \[%eval 0\.25\] \[%clk 0:02:59\] \} 2\. Bc4 \{ \[%clk/)
  assert.deepEqual(parsePgn(scored).moves, parsePgn(original).moves, 'the same moves and clocks')
  assert.equal((await get('/game/b/pgn?clocks=false')).text, '[ECO "B20"]\n\n1. e4 c5 2. Nf3 0-1\n')
  assert.equal((await get('/game/e/pgn?evals=true')).status, 409)
}))

test('evaluations: known ones only, one source, and moves of the caller’s choosing', async () => {
  const asked: unknown[][] = []
  const line = (uci: string, cp: number, multipv: number) => ({ multipv, cp, mate: null, wdl: null, depth: 9, seldepth: 9, pv: [uci] })
  const evaluator = {
    ensure: async () => { throw new Error('searched') },
    rank: async (...args: unknown[]) => { asked.push(args); return { bestmove: 'd2d4', nodes: 1, depth: 9, timeMs: 1, lines: [line('d2d4', 30, 1), line('a2a3', 0, 2)] } }
  } as unknown as AppContext['evaluator']
  await withApi(async (get, { db }) => {
    games(db)
    const start = `fen=${q(STANDARD_START)}`
    assert.deepEqual((await get(`/position/evaluation?${start}&search=false`)).body.evaluations, [])
    assert.equal((await get(`/position/move?${start}&move=e4&search=false`)).status, 404)
    evaluate(db, fensOf('e4')[1], -40)
    const move = (await get(`/position/move?${start}&move=e4&search=false&source=stockfish`)).body
    assert.equal(move.score.cp, 40)
    const top = (await get(`/position/top-moves?${start}&moves=a3,d2d4&limit=1&win_chance=true`)).body
    assert.deepEqual(asked[0].slice(1), [2, 50_000, ['a2a3', 'd2d4']])
    assert.deepEqual(top.moves.map((m: any) => [m.san, m.win_chance]), [['d4', 52.76], ['a3', 50]], 'all of them, whatever the limit')
    assert.equal((await get(`/position/top-moves?${start}&moves=Nf6`)).status, 400)

    const job = (await post(get, '/game/a/analysis?source=stockfish')).body
    assert.equal(job.params.source, 'stockfish')
    assert.equal((await post(get, '/positions/evaluation?source=stockfish', STANDARD_START)).body.params.source, 'stockfish')
    db.prepare("UPDATE games SET analysed_at = 1 WHERE id = 'a'").run()
    assert.deepEqual(gamesToAnalyse(db, { site: 'chesscom', username: 'bob', time_class: 'blitz', source: 'stockfish' }), ['b', 'a'], 'analysed games are gone over again')
    const seen = (await get('/game/a/analysis?partial=true&source=stockfish&to_ply=2')).body.positions
    assert.deepEqual(seen.map((p: any) => p.evaluations.length), [0, 1, 0])
    assert.deepEqual((await get('/game/a/analysis?partial=true&source=lichess&to_ply=2')).body.positions[1].evaluations, [])
    // With our own searches only, a position not searched here needs the engine.
    await assert.rejects(analyseGames(db, null, ['a'], { enginePath: null, engines: 1, tablebase: false, source: 'stockfish', toPly: 0 }), /Stockfish not found/)
    assert.equal((await analyseGames(db, null, ['a'], { enginePath: null, engines: 1, tablebase: false, source: 'stockfish', fromPly: 1, toPly: 1 })).games_partly_analysed, 1)
  }, { evaluator })
  assert.equal(topMoves(null, STANDARD_START, { bestmove: 'd2d4', nodes: 1, depth: 9, timeMs: 1, lines: [line('d2d4', 30, 1), line('a2a3', 0, 2)] } as never, 3, ['a2a3']).moves.length, 1)
})

test('human moves: only the positions and moves asked for', async () => {
  const asked: any[] = []
  const maia = { ask: async (r: any) => { asked.push(r); return { moves: { e7e5: 0.5, c7c5: 0.3, a7a6: 0.2, e2e4: 0.6, f1c4: 0.4 }, white_score: 0.5 } } } as unknown as AppContext['maia']
  await withApi(async (get, { db }) => {
    games(db)
    const body = (await get('/game/a/human-moves?colour=black&to_ply=2')).body
    assert.deepEqual(body.positions.map((p: any) => p.ply), [1])
    assert.equal(asked.length, 1, 'the model isn’t asked about the others')
    assert.equal((await get(`/position/human-moves?fen=${q(fensOf('e4')[1])}&top=2`)).body.moves.length, 2)
  }, { maia })
})

test('puzzles: all of several themes, none of others, how played, and not the ones seen', async () => {
  const lichess = createLichessDb(':memory:')
  const add = (id: string, rating: number, themes: string, plays = 500, popularity = 90) => {
    lichess.prepare('INSERT INTO puzzles (id, fen, moves, rating, rating_dev, popularity, plays, themes, game_url, opening_tags) VALUES (?, ?, ?, ?, 75, ?, ?, ?, NULL, ?)')
      .run(id, STANDARD_START, 'e2e4 e7e5', rating, popularity, plays, themes, 'Open_Game')
    for (const t of themes.split(' ')) lichess.prepare('INSERT INTO puzzle_themes (theme, rating, puzzle_id) VALUES (?, ?, ?)').run(t, rating, id)
  }
  add('p1', 1100, 'fork short')
  add('p2', 1200, 'fork endgame')
  add('p3', 1300, 'pin endgame', 20)
  add('p4', 1400, 'fork endgame long', 500, 10)
  lichess.prepare("INSERT OR REPLACE INTO meta VALUES ('puzzles', ?)").run(JSON.stringify({ importedAt: 1000, puzzles: 4, themes: { fork: 3, short: 1, endgame: 3, pin: 1, long: 1 } }))
  const range = { minRating: 1000, maxRating: 2000 }
  const picks = (query: object) => [...new Set(Array.from({ length: 40 }, () => randomPuzzle(lichess, { ...range, ...query })?.id ?? null))].sort()
  assert.deepEqual(picks({ themes: ['fork', 'endgame'], allThemes: true }), ['p2'])
  assert.deepEqual(picks({ withoutThemes: ['short'] }), ['p2'])
  assert.deepEqual(picks({ minPlays: 0, minPopularity: 0, exclude: ['p1', 'p2'] }), ['p3', 'p4'])
  assert.deepEqual(picks({ themes: ['short', 'pin'], allThemes: true, minPlays: 0 }), [null])
  await withApi(async (get, { db }) => {
    games(db)
    const { buildPuzzleIndex } = await import('../src/lichess/puzzleIndex.ts')
    buildPuzzleIndex(db, lichess)
    const found = async (path: string) => { const r = await get(path); return r.body.puzzles?.map((p: any) => p.id) ?? r.status }
    assert.deepEqual(await found('/puzzles?opening=Open_Game&themes=fork,endgame&themes_match=all'), ['p2', 'p4'])
    assert.deepEqual(await found('/puzzles?opening=Open_Game&without_themes=endgame'), ['p1'])
    assert.deepEqual(await found('/puzzles?opening=Open_Game&min_popularity=50&min_plays=100'), ['p1', 'p2'])
    assert.equal(await found('/puzzles?opening=Open_Game&without_themes=nope'), 400)
    assert.equal((await get('/puzzles/random?opening=Open_Game&exclude=p1&max_rating=1250')).body.id, 'p2')
    assert.equal((await get('/puzzles/random?opening=Open_Game&exclude=p1,p2')).status, 404)
    // Every puzzle's position is after 1. e4, which three standard games reached at ply 1.
    assert.deepEqual(await found(`${P}/puzzles?rules=chess&without_themes=pin&min_popularity=50`), ['p1', 'p2'])
    assert.deepEqual(await found(`${P}/puzzles?rules=chess&from_ply=2`), [])
    assert.deepEqual((await get('/puzzles/themes?name=end')).body.themes.map((t: any) => t.key), ['endgame'])
    assert.deepEqual((await get('/puzzles/openings?name=sicilian')).body.openings, [])
  }, { lichess })
})

test('events: rounds, boards, lists of choice, and what jobs take from them', () => withApi(async (get, { db }) => {
  games(db)
  const info = { type: 'tournament', id: 'cup', name: 'Winter Cup', url: 'x', status: 'finished', time_class: 'blitz', players: [{ username: 'bob', status: 'winner' }], rounds: [] }
  db.prepare("INSERT INTO events (type, id, name, url, status, info_json, synced_at) VALUES ('tournament', 'cup', 'Winter Cup', 'x', 'finished', ?, 5000)").run(JSON.stringify(info))
  const link = db.prepare("INSERT INTO event_games (type, event_id, game_id, round, grp, board) VALUES ('tournament', 'cup', ?, ?, ?, NULL)")
  link.run('a', 1, 1); link.run('b', 1, 2); link.run('d', 2, 1)
  const list = async (query: string) => ids((await get(`/event/tournament/cup/games?${query}`)).body)
  assert.deepEqual(await list('round=1'), ['a', 'b'])
  assert.deepEqual(await list('round=1&group=2'), ['b'])
  assert.equal((await get('/event/tournament/cup/games?include=moves&to_ply=1')).body.games[0].moves.length, 1)
  const event = (await get('/event/tournament/cup?include=rounds')).body
  assert.deepEqual(['players' in event, 'rounds' in event], [false, true])
  assert.equal((await get('/events?name=cup winter&status=finished&time_class=blitz,rapid')).body.events.length, 1)
  assert.equal((await get('/events?time_class=rapid')).body.events.length, 0)
  const job = (await post(get, '/event/tournament/cup/analysis?round=1&username=carol')).body
  assert.deepEqual(job.params.filters, { round: '1', username: 'carol' })
  assert.deepEqual(gamesToAnalyse(db, job.params), ['b'])
}))

test('players, groups and jobs: search, spans and paging back', () => withApi(async (get, { db }) => {
  assert.equal((await get('/players?username=BO')).body.players.length, 1)
  assert.equal((await get('/players?username=zed')).body.players.length, 0)
  const members = [['ann', 'weekly'], ['bob', 'weekly'], ['cat', 'monthly'], ['dan', 'all_time']].map(([username, activity]) => ({ username, activity }))
  db.prepare("INSERT INTO player_groups (type, id, name, info_json, members_json, synced_at) VALUES ('club', 'x', 'X', '{\"name\":\"X\"}', ?, 5000)").run(JSON.stringify(members))
  const names = async (query: string) => (await get(`/group/club/x?${query}`)).body.members.map((m: any) => m.username)
  assert.deepEqual(await names('activity=monthly,all_time'), ['cat', 'dan'])
  assert.deepEqual(await names('activity=weekly&downloaded=false'), ['ann'])
  assert.deepEqual(await names('username=A'), ['ann', 'cat', 'dan'])

  const sync = (await post(get, `${P}/sync?until=2026-01&profile_only=true`)).body
  assert.deepEqual(sync.params, { profile_only: true, site: 'chesscom', until: '2026-01', username: 'bob' })
  const analysis = (await post(get, `${P}/analysis`)).body
  const jobs = async (query: string) => (await get(`/jobs?${query}`)).body.jobs.map((j: any) => j.id)
  assert.deepEqual(await jobs('status=queued,running'), [analysis.id, sync.id])
  assert.deepEqual(await jobs('kind=sync'), [sync.id])
  assert.deepEqual(await jobs(`before=${analysis.id}`), [sync.id])
}))

test('downloads: some months, only the profile, and part of a club', async () => {
  const month = (m: string) => `/player/bob/games/2026/${m}`
  await withFakeChesscom((path, base) => {
    if (path === '/player/bob') return { player_id: 7, username: 'bob', url: 'x', joined: 1, last_online: 2 }
    if (path === '/player/bob/stats') return {}
    if (path === '/player/bob/games/archives') return { archives: ['01', '02', '03'].map((m) => `${base}${month(m)}`) }
    if (path.startsWith('/player/bob/games/2026/')) return { games: [chesscomGame(`g${path.slice(-2)}`, 'bob', 'al', 1_770_000_000)] }
    if (path === '/club/x') return { name: 'X', club_id: 1, members_count: 4 }
    if (path === '/club/x/members') return { weekly: ['ann', 'bob', 'cat', 'dan'].map((username) => ({ username, joined: 1 })), monthly: [], all_time: [] }
    return undefined
  }, (base, asked) => withApi(async (_get, { db }) => {
    const client = new PubApiClient({ baseUrl: base } as never)
    await syncPlayer(db, client, 'bob', { profileOnly: true })
    assert.deepEqual(asked, ['/player/bob', '/player/bob/stats'])
    assert.equal((await syncPlayer(db, client, 'bob', { since: '2026-02', until: '2026-02' })).months_fetched, 1)
    assert.deepEqual(asked.filter((p) => /2026/.test(p)), [month('02')])
    const queued = async (options: object) => {
      db.exec('DELETE FROM jobs')
      await syncGroup(db, client, 'club', 'x', options)
      return db.prepare('SELECT username FROM jobs ORDER BY id').all().map((r) => r.username)
    }
    assert.deepEqual(await queued({ limit: 0 }), [])
    assert.deepEqual(await queued({ offset: 1, limit: 2 }), ['bob', 'cat'])
    assert.deepEqual(await queued({ downloaded: false, limit: 2 }), ['ann', 'cat'])
    assert.deepEqual(await queued({ downloaded: true }), ['bob'])
  }))
})

test('Chess.com lists: only what is asked for', async () => {
  await withFakeChesscom((path) => {
    if (path === '/titled/GM') return { players: ['bob', 'zed'] }
    if (path === '/leaderboards') return { live_blitz: ['US', 'GB', 'US'].map((c, i) => ({ username: `p${i}`, rank: i + 1, score: 3000 - i, country: `https://api.chess.com/pub/country/${c}` })) }
    if (path === '/streamers') return { streamers: [{ username: 's1', url: 'x', platforms: [{ type: 'twitch', channel_url: 'x', is_live: true }] }, { username: 's2', url: 'x', platforms: [{ type: 'youtube', channel_url: 'x', is_live: false }] }] }
    if (path === '/player/bob/clubs') return { clubs: [] }
    return undefined
  }, (base, asked) => withApi(async (get) => {
    assert.deepEqual((await get('/chesscom/titled/GM?downloaded=false')).body.players.map((p: any) => p.username), ['zed'])
    assert.deepEqual((await get('/chesscom/leaderboards?country=us&limit=1')).body.leaderboards.live_blitz.map((p: any) => p.username), ['p0'])
    assert.deepEqual((await get('/chesscom/streamers?platform=YouTube')).body.streamers.map((s: any) => s.username), ['s2'])
    const events = await get(`${P}/events?include=clubs`)
    assert.deepEqual([events.status, events.body.tournaments], [200, []])
    assert.ok(!asked.some((p) => /tournaments|matches/.test(p)), 'the other lists aren’t fetched')
  }, { chesscom: new PubApiClient({ baseUrl: base } as never) }))
})
