/** Shared by the tests: an in-memory API over real HTTP, and sample games. */
import type { AddressInfo } from 'node:net'
import { createApi, type ServerOptions } from '../src/api/server.ts'
import type { AppContext } from '../src/api/handlers.ts'
import { normalizeGame } from '../src/chesscom/game.ts'
import type { FinishedGame } from '../src/chesscom/types.ts'
import { openDb, type Db } from '../src/db.ts'
import { storeGame } from '../src/games/store.ts'

export type Get = (path: string, init?: RequestInit) => Promise<{ status: number; body: any; headers: Headers; text: string }>

export const MATE = '1. e4 {[%clk 0:03:00]} 1... e5 {[%clk 0:02:59]} 2. Bc4 {[%clk 0:02:58]} 2... Nc6 {[%clk 0:02:57]} 3. Qh5 {[%clk 0:02:55]} 3... Nf6 {[%clk 0:02:50]} 4. Qxf7# {[%clk 0:02:54]} 1-0'

export function addGame(db: Db, id: string, endTime: number, extra: Partial<FinishedGame> = {}) {
  storeGame(db, 'chesscom', 'bob', normalizeGame({
    white: { username: 'alice', rating: 1200, result: 'win', '@id': '' },
    black: { username: 'Bob', rating: 1210, result: 'checkmated', '@id': '' },
    url: `https://www.chess.com/game/live/${id}`, fen: '', pgn: `[ECO "C20"]\n\n${MATE}`, end_time: endTime,
    time_control: '180', time_class: 'blitz', rules: 'chess', uuid: id, ...extra
  }))
}

export function addPlayer(db: Db) {
  const profile = { url: 'https://www.chess.com/member/Bob', username: 'bob', player_id: 7, joined: 1, last_online: 2, country: 'x' }
  db.prepare("INSERT INTO players (site, username, player_id, profile_json, stats_json, synced_at) VALUES ('chesscom', ?, 7, ?, ?, 5000)")
    .run('bob', JSON.stringify(profile), '{"chess_blitz":{"last":{"rating":1210}}}')
}

export async function withApi(run: (get: Get, ctx: AppContext, port: number) => Promise<void>, extra: Partial<AppContext> = {}, options: ServerOptions = {}) {
  const db = openDb(':memory:')
  addPlayer(db)
  const ctx: AppContext = { db, lichess: null, evaluator: null, version: 'test', chesscomContact: false, ...extra }
  const server = createApi(ctx, options)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    await run(async (path, init) => {
      const res = await fetch(path.startsWith('http') ? path : `http://127.0.0.1:${port}${path}`, init)
      const text = await res.text()
      return { status: res.status, headers: res.headers, text, body: text && /application\/json/.test(res.headers.get('content-type') ?? '') ? JSON.parse(text) : text }
    }, ctx, port)
  } finally {
    server.closeAllConnections()
    server.close()
    db.close()
  }
}

/** A stand-in for Chess.com's PubAPI. `reply` gets the path and the server's own address, and returns the body, or undefined for a 404. */
export async function withFakeChesscom(reply: (path: string, base: string) => unknown, run: (base: string, asked: string[]) => Promise<void>) {
  const { createServer } = await import('node:http')
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(req.url!)
    const body = reply(req.url!, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body ?? { message: 'not found' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

/** A finished Chess.com game, as archives, tournament groups and match boards give it. */
export function chesscomGame(id: string, white: string, black: string, endTime: number, extra: Partial<FinishedGame> = {}): FinishedGame {
  return {
    white: { username: white, rating: 1200, result: 'win', '@id': '' },
    black: { username: black, rating: 1200, result: 'checkmated', '@id': '' },
    url: `https://www.chess.com/game/live/${id}`, fen: '', pgn: MATE, end_time: endTime,
    time_control: '180', time_class: 'blitz', rules: 'chess', ...extra
  }
}
