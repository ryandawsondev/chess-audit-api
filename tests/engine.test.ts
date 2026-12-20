import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import { stockfishPath } from '../src/config.ts'
import { UciEngine } from '../src/engine/uci.ts'

const path = stockfishPath()

test('a search gives the same result whatever was searched before it', { skip: path ? false : 'Stockfish not installed' }, async () => {
  const chess = new Chess()
  const moves = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'].map((san) => chess.move(san).lan)
  const engine = await UciEngine.start({ path: path! })
  try {
    const search = async (ply: number) => {
      await engine.newGame()
      const r = await engine.search({ start: 'startpos', moves: moves.slice(0, ply), nodes: 20_000, multipv: 2 })
      return JSON.stringify(r.lines.map((l) => [l.cp, l.mate, l.pv[0]]))
    }
    const first = await search(10)
    for (const ply of [3, 7, 1]) await search(ply)
    assert.equal(await search(10), first)
  } finally {
    await engine.quit()
  }
})
