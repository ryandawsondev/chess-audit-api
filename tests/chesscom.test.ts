/** Chess.com data beyond a player's own games: tournaments, team matches, clubs and the rest. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PubApiClient } from '../src/chesscom/client.ts'
import { normalizeGame } from '../src/chesscom/game.ts'
import { claimNext, getJob, type Job } from '../src/jobs/queue.ts'
import type { Db } from '../src/db.ts'
import { gamesToAnalyse, runJob, type JobContext } from '../src/jobs/run.ts'
import { storeGame } from '../src/games/store.ts'
import { chesscomGame, withApi, withFakeChesscom } from './helpers.ts'

/** Start this job now, whatever else is queued. */
function runNow(db: Db, id: number): Job {
  db.prepare("UPDATE jobs SET status = 'running', heartbeat_at = ? WHERE id = ?").run(Date.now(), id)
  return getJob(db, id)!
}

const T = 'test-arena-1'
function chesscom(path: string, base: string): unknown {
  const routes: Record<string, unknown> = {
    [`/tournament/${T}`]: {
      name: 'Test Arena', url: `https://www.chess.com/tournament/live/${T}`, description: '', creator: 'x', status: 'finished', finish_time: 500,
      settings: { type: 'swiss', rules: 'chess', time_class: 'blitz', time_control: '180', is_rated: true },
      players: [{ username: 'alice', status: 'winner' }, { username: 'bob', status: 'eliminated' }],
      rounds: [`${base}/tournament/${T}/1`]
    },
    [`/tournament/${T}/1`]: { groups: [`${base}/tournament/${T}/1/1`], players: [] },
    [`/tournament/${T}/1/1`]: {
      fair_play_removals: [],
      // The second game is still being played: white is an address, and there is no end.
      games: [chesscomGame('100', 'alice', 'bob', 300), { white: 'x', black: 'y', url: 'https://www.chess.com/game/live/101', pgn: '', fen: '', turn: 'white', move_by: 0 }],
      players: [{ username: 'alice', points: 1, tie_break: 0, is_advancing: true }, { username: 'bob', points: 0, is_advancing: false }]
    },
    '/tournament/daily-one': {
      name: 'A daily one', url: 'https://www.chess.com/tournament/daily-one', description: '', creator: 'x', status: 'finished',
      settings: { type: 'round_robin', rules: 'chess', time_class: 'daily', time_control: '1/259200', is_rated: true }, players: [], rounds: []
    },
    '/match/live/12': {
      '@id': '', name: 'Test Match', url: 'https://www.chess.com/club/matches/live/12', status: 'in_progress', start_time: 1000, boards: 1,
      settings: { time_class: 'blitz', time_control: '180', time_increment: 2, rules: 'chess', min_team_players: 1, min_required_games: 0, autostart: false },
      teams: {
        team1: { '@id': '', name: 'Team A', score: 1, players: [{ username: 'alice', board: '', stats: '', played_as_white: 'win' }] },
        team2: { '@id': '', name: 'Team B', score: 0, players: [{ username: 'carol', board: '', stats: '' }] }
      }
    },
    // A daily game where only live ones belong: skipped all the same.
    '/match/live/12/1': { board_scores: { alice: 1 }, games: [chesscomGame('200', 'alice', 'carol', 2000, { time_control: '180+2' }),
      chesscomGame('201', 'alice', 'carol', 2100, { url: 'https://www.chess.com/game/daily/201', time_class: 'daily', time_control: '1/86400' })] }
  }
  return routes[path]
}

test('events: a tournament and a team match download with their games, shared with players, and delete cleanly', () =>
  withFakeChesscom(chesscom, (base, asked) => withApi(async (get, ctx) => {
    const jobs: JobContext = {
      db: ctx.db, lichess: null, client: new PubApiClient({ userAgent: 'test', baseUrl: base, maxRetries: 0 }),
      enginePath: null, engines: 1, stopping: () => false, tablebase: false
    }
    const sync = async (path: string) => {
      const started = await get(path, { method: 'POST' })
      assert.equal(started.status, 202, started.text)
      await runJob(jobs, claimNext(ctx.db, 'sync')!)
      return (await get(`/job/${started.body.id}`)).body
    }
    // bob's archive already has the tournament game, under its uuid.
    storeGame(ctx.db, 'chesscom', 'bob', normalizeGame(chesscomGame('100', 'alice', 'Bob', 300, { uuid: 'uuid-100' })))

    assert.deepEqual((await sync(`/event/tournament/${T}/sync`)).result, { pages_fetched: 3, games_stored: 1 })
    assert.equal(Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n), 1, 'the same game, found by its address')
    const { body: event } = await get(`/event/tournament/${T}`)
    assert.equal(event.games, 1)
    assert.equal(event.rated, true)
    assert.deepEqual(event.rounds, [{ round: 1, groups: [{ group: 1, players: [
      { username: 'alice', points: 1, tie_break: 0, advancing: true }, { username: 'bob', points: 0, advancing: false }] }] }])
    const { body: games } = await get(`/event/tournament/${T}/games`)
    assert.deepEqual(games.games.map((g: { id: string; round: number; group: number }) => [g.id, g.round, g.group]), [['uuid-100', 1, 1]])

    asked.length = 0
    assert.deepEqual((await sync(`/event/tournament/${T}/sync`)).result, { pages_fetched: 0, games_stored: 0 }, 'finished: not asked again')
    assert.equal(asked.length, 0)

    const match = await sync('/event/live-match/12/sync')
    assert.deepEqual(match.result, { pages_fetched: 2, games_stored: 1 })
    const { body: m } = await get('/event/live-match/12')
    assert.equal(m.time_control, '180+2')
    assert.deepEqual(m.teams.map((t: { name: string; players: { username: string }[] }) => [t.name, t.players[0].username]), [['Team A', 'alice'], ['Team B', 'carol']])
    assert.equal(m.teams[0].players[0].played_as_white, 'win')
    assert.deepEqual((await get('/events')).body.events.map((e: { id: string }) => e.id), ['12', T])
    assert.deepEqual((await get('/event/live-match/12/games?username=CAROL')).body.games.length, 1)
    assert.deepEqual((await get('/event/live-match/12/games?username=bob')).body.games.length, 0)

    const analyse = await get('/event/live-match/12/analysis', { method: 'POST' })
    assert.equal(analyse.status, 202)
    assert.deepEqual(gamesToAnalyse(ctx.db, analyse.body.params), ['live:200'])

    assert.equal((await get('/event/live-match/12', { method: 'DELETE' })).status, 409, 'its analysis is queued')
    ctx.db.prepare("UPDATE jobs SET status = 'cancelled'").run()
    assert.deepEqual((await get('/event/live-match/12', { method: 'DELETE' })).body, { type: 'live-match', id: '12', games_deleted: 1 })
    assert.deepEqual((await get(`/event/tournament/${T}`, { method: 'DELETE' })).body.games_deleted, 0, 'bob still has it')
    assert.equal((await get(`/event/tournament/${T}`)).status, 404)

    assert.equal((await get('/event/live-match/abc/sync', { method: 'POST' })).status, 400)
    assert.equal((await get('/event/match/12/sync', { method: 'POST' })).status, 400, 'daily team matches are not supported')
    assert.match((await sync('/event/live-match/99/sync')).error, /no live team match "99"/)
    assert.match((await sync('/event/tournament/daily-one/sync')).error, /daily tournament/)
    assert.equal(Number(ctx.db.prepare("SELECT COUNT(*) AS n FROM events WHERE id = 'daily-one'").get()!.n), 0, 'nothing kept of it')
  })))

test('clubs and countries: members are read, each chosen one is queued once, and the list shows who is downloaded', () =>
  withFakeChesscom((path) => ({
    '/club/test-club': { '@id': '', name: 'Test Club', club_id: 5, country: 'https://api.chess.com/pub/country/GB', members_count: 3, created: 1, last_activity: 2, visibility: 'public', admin: [], description: 'A club' },
    '/club/test-club/members': { weekly: [{ username: 'Bob', joined: 10 }], monthly: [{ username: 'carol', joined: 11 }], all_time: [{ username: 'dave', joined: 12 }] },
    '/country/GB': { '@id': '', name: 'United Kingdom', code: 'GB' },
    '/country/GB/players': { players: ['erin', 'bob'] }
  } as Record<string, unknown>)[path], (base) => withApi(async (get, ctx) => {
    const jobs: JobContext = {
      db: ctx.db, lichess: null, client: new PubApiClient({ userAgent: 'test', baseUrl: base, maxRetries: 0 }),
      enginePath: null, engines: 1, stopping: () => false, tablebase: false
    }
    const run = async (path: string) => {
      const started = await get(path, { method: 'POST' })
      assert.equal(started.status, 202, started.text)
      await runJob(jobs, runNow(ctx.db, started.body.id))
      return (await get(`/job/${started.body.id}`)).body
    }
    assert.deepEqual((await run('/group/club/test-club/sync?members=monthly')).result, { members: 3, players_queued: 2, players_already_queued: 0 })
    const queued = (await get('/jobs?status=queued')).body.jobs.map((j: { params: { username: string; since?: string } }) => j.params.username)
    assert.deepEqual(queued.sort(), ['bob', 'carol'])
    assert.deepEqual((await run('/group/country/gb/sync?limit=5')).result, { members: 2, players_queued: 1, players_already_queued: 1 })

    const { body: club } = await get('/group/club/test-club?limit=2')
    assert.equal(club.country, 'GB')
    assert.equal(club.downloaded, 1, 'bob is in the test database')
    assert.deepEqual(club.members.map((m: { username: string; activity: string; player?: string }) => [m.username, m.activity, Boolean(m.player)]),
      [['bob', 'weekly', true], ['carol', 'monthly', false]])
    assert.match(club.next, /offset=2/)
    assert.deepEqual((await get('/group/club/test-club?downloaded=false')).body.members.map((m: { username: string }) => m.username), ['carol', 'dave'])
    assert.deepEqual((await get('/groups')).body.groups.map((g: { type: string; id: string }) => `${g.type}:${g.id}`), ['club:test-club', 'country:GB'])
    assert.equal((await get('/group/country/GB', { method: 'DELETE' })).status, 200)
    assert.equal((await get('/group/country/gb')).status, 404)
    assert.equal((await get('/group/country/GBR/sync', { method: 'POST' })).status, 400)
    assert.match((await run('/group/club/nope/sync')).error, /no club "nope"/)
  })))

const API = 'https://api.chess.com/pub'
function live(path: string): unknown {
  const routes: Record<string, unknown> = {
    '/player/bob/clubs': { clubs: [{ '@id': 'https://www.chess.com/club/test-club', name: 'Test Club', last_activity: 2, icon: '', url: 'https://www.chess.com/club/test-club', joined: 1 }] },
    '/player/bob/tournaments': { finished: [
      { url: 'https://www.chess.com/tournament/test-arena-1', '@id': `${API}/tournament/test-arena-1`, wins: 1, losses: 0, draws: 0, placement: 1, status: 'winner', total_players: 2, time_class: 'blitz' },
      { url: 'https://www.chess.com/tournament/slow', '@id': `${API}/tournament/slow`, wins: 1, losses: 0, draws: 0, placement: 1, status: 'winner', total_players: 2, time_class: 'daily' }
    ], in_progress: [], registered: [] },
    '/player/bob/matches': { finished: [{ name: 'Daily one', url: 'https://www.chess.com/club/matches/8', '@id': `${API}/match/8`, club: `${API}/club/test-club` }],
      in_progress: [{ name: 'Live one', url: 'https://www.chess.com/club/matches/live/7', '@id': `${API}/match/live/7`, club: `${API}/club/test-club`, board: `${API}/match/live/7/3` }], registered: [] },
    '/titled/GM': { players: ['Bob', 'zed'] },
    '/leaderboards': { live_blitz: [{ player_id: 1, '@id': '', url: '', username: 'Bob', score: 3000, rank: 1, country: `${API}/country/GB`, win_count: 5 }], daily: [{ player_id: 2, '@id': '', url: '', username: 'zed', score: 2000, rank: 1 }] },
    '/streamers': { streamers: [{ username: 'zed', avatar: '', url: 'https://www.chess.com/member/zed', platforms: [{ type: 'twitch', channel_url: 'x', is_live: true }] }, { username: 'bob', avatar: '', url: '', is_live: false }] },
    '/puzzle': { title: 'Back rank', url: 'https://www.chess.com/daily-chess-puzzle/x', publish_time: 5, fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
      pgn: '[Event "x"]\n[SetUp "1"]\n[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]\n\n1. Rd8# 1-0', image: 'i' }
  }
  return routes[path]
}

test('Chess.com, read as asked: a player’s live events, titled players, leaderboards, streamers and puzzles', () =>
  withFakeChesscom(live, (base, asked) => withApi(async (get) => {
    assert.equal((await get('/player/chesscom/bob/games/current')).status, 404, 'daily games in progress are not supported')
    const { body: events } = await get('/player/chesscom/bob/events')
    asked.length = 0
    await get('/player/chesscom/bob/events')
    assert.equal(asked.length, 0, 'kept for a while')
    assert.equal((await get('/player/lichess/bob/events')).status, 400)
    assert.equal(events.tournaments.length, 1, 'the daily tournament is left out')
    assert.equal(events.matches.length, 1, 'the daily team match is left out')
    assert.deepEqual(events.clubs.map((c: { id: string; downloaded: boolean }) => [c.id, c.downloaded]), [['test-club', false]])
    assert.deepEqual([events.tournaments[0].id, events.tournaments[0].state, events.tournaments[0].placement], ['test-arena-1', 'finished', 1])
    assert.deepEqual([events.matches[0].type, events.matches[0].id, events.matches[0].club, events.matches[0].board], ['live-match', '7', 'test-club', 3])
    assert.match(events.matches[0]['@id'], /\/event\/live-match\/7$/)

    const { body: gms } = await get('/chesscom/titled/gm')
    assert.deepEqual(gms.players.map((p: { username: string; player?: string }) => [p.username, Boolean(p.player)]), [['Bob', true], ['zed', false]])
    const { body: boards } = await get('/chesscom/leaderboards')
    assert.deepEqual(Object.keys(boards.leaderboards), ['live_blitz'], 'no daily boards')
    assert.equal((await get('/chesscom/leaderboards?boards=daily')).status, 400)
    assert.deepEqual([boards.leaderboards.live_blitz[0].country, boards.leaderboards.live_blitz[0].wins], ['GB', 5])
    assert.deepEqual((await get('/chesscom/streamers?live=true')).body.streamers.map((s: { username: string }) => s.username), ['zed'])
    const { body: puzzle } = await get('/chesscom/puzzles/daily')
    assert.deepEqual([puzzle.side_to_move, puzzle.moves, puzzle.san], ['white', ['d1d8'], ['Rd8#']])
  }, { chesscom: new PubApiClient({ userAgent: 'test', baseUrl: base, maxRetries: 0 }) })))

test('time controls: games filter by exact time control on either site, and summaries have it read', () => withApi(async (get, { db }) => {
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('a', 'alice', 'bob', 100, { uuid: 'a', time_control: '180' })))
  storeGame(db, 'chesscom', 'bob', normalizeGame(chesscomGame('b', 'alice', 'bob', 200, { uuid: 'b', time_control: '180+2' })))
  db.prepare("UPDATE games SET time_control = '180+0' WHERE id = 'a'").run()
  const ids = async (q: string) => (await get(`/player/chesscom/bob/games?${q}`)).body.games.map((g: { id: string }) => g.id)
  assert.deepEqual(await ids('time_control=180'), ['a'])
  assert.deepEqual(await ids('time_control=180%2B0'), ['a'])
  assert.deepEqual(await ids('time_control=180%2B2'), ['b'])
  const { body } = await get('/player/chesscom/bob/games')
  assert.deepEqual(body.games.map((g: { clock?: object }) => g.clock), [{ initial: 180, increment: 2 }, { initial: 180, increment: 0 }])
  assert.equal((await get('/player/chesscom/bob/games?time_control=fast')).status, 400)
}))
