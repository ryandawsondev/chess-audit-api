import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { importEvals, lookupEval, packMove, parseEvalLine, standardLine, unpackMove } from '../src/lichess/evals.ts'
import { createLichessDb } from '../src/lichess/db.ts'

test('evals: moves pack into 16 bits and back', () => {
  for (const m of ['e2e4', 'a7a8q', 'h2h1n', 'e1g1', 'b7b8r']) assert.equal(unpackMove(packMove(m)), m)
})

test('evals: king-takes-rook castling becomes standard UCI, also later in the line', () => {
  const fen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq -'
  assert.deepEqual(standardLine(fen, ['e1h1', 'e8a8', 'f1f2']), ['e1g1', 'e8c8', 'f1f2'])
  // The rook really moved: after O-O the rook is on f1, so f1f2 is a rook move (kept).
  // En passant is followed too: after e2e4 ... the board stays consistent.
  const ep = '4k3/8/8/3pP3/8/8/8/4K3 w - d6'
  assert.deepEqual(standardLine(ep, ['e5d6', 'e8d7', 'd6d7']), ['e5d6', 'e8d7', 'd6d7'])
})

test('evals: scores are flipped from White\'s view to the side to move\'s; deepest eval and deepest 2-line eval', () => {
  const line = JSON.stringify({
    fen: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq -',
    evals: [
      { knodes: 900, depth: 30, pvs: [{ cp: 40, line: 'e8h8 e1h1' }] },
      { knodes: 500, depth: 24, pvs: [{ cp: 35, line: 'e8h8 e1g1' }, { mate: 3, line: 'a7a6 e1h1' }] },
      { knodes: 100, depth: 18, pvs: [{ cp: 10, line: 'a7a6' }, { cp: 20, line: 'b7b6' }] }
    ]
  })
  const p = parseEvalLine(line)!
  assert.equal(p.fenKey, 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq -')
  assert.equal(p.eval.depth, 30)
  assert.deepEqual(p.eval.score, { cp: -40, mate: null }) // Black to move: White's +40 is Black's -40
  assert.deepEqual(p.eval.pv, ['e8g8', 'e1g1'])
  assert.equal(p.eval.two!.depth, 24)
  assert.deepEqual(p.eval.two!.best, { cp: -35, mate: null, uci: 'e8g8' })
  assert.deepEqual(p.eval.two!.second, { cp: null, mate: -3, uci: 'a7a6' })
  assert.equal(parseEvalLine('not json'), null)
})

/** A pzstd-style file (skippable frame before each frame) with these JSON lines. */
function evalFile(dir: string, lines: object[]): string {
  const frames = [lines.slice(0, 1), lines.slice(1)].map((part) => {
    const data = zstdCompressSync(Buffer.from(part.map((l) => JSON.stringify(l) + '\n').join('')))
    const skip = Buffer.alloc(12)
    skip.writeUInt32LE(0x184d2a50, 0); skip.writeUInt32LE(4, 4); skip.writeUInt32LE(data.length, 8)
    return Buffer.concat([skip, data])
  })
  const path = join(dir, 'evals.jsonl.zst')
  writeFileSync(path, Buffer.concat(frames))
  return path
}

test('evals: import from a file, then look positions up', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evals-'))
  const db = createLichessDb(':memory:')
  try {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -'
    const after = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -'
    const file = evalFile(dir, [
      { fen: start, evals: [{ knodes: 20000, depth: 40, pvs: [{ cp: 20, line: 'e2e4 e7e5' }, { cp: 15, line: 'd2d4 d7d5' }] }] },
      { fen: after, evals: [{ knodes: 9000, depth: 35, pvs: [{ cp: 25, line: 'c7c5 g1f3' }] }] },
      { fen: '8/8/8/8/8/8/8/K6k w - -', evals: [] } // unusable: skipped
    ])
    assert.deepEqual(await importEvals(db, file, { workDir: join(dir, 'work'), workers: 2 }), { positions: 2, withTwoLines: 1, skipped: 1 })
    assert.equal(lookupEval(db, start)!.depth, 40)
    assert.deepEqual(lookupEval(db, after)!.score, { cp: -25, mate: null })
    assert.equal(lookupEval(db, '8/8/8/8/8/8/8/K6k b - -'), null)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
