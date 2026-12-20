import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import { createLichessDb } from '../src/lichess/db.ts'
import { randomPuzzle, themeName } from '../src/lichess/puzzles.ts'
import { puzzleColumns } from '../src/lichess/puzzleImport.ts'
import { zstdLines } from '../src/lichess/zstd.ts'

test('zstd: multi-frame pzstd files with skippable frames decompress', async () => {
  const frame = (text: string) => {
    const data = zstdCompressSync(Buffer.from(text))
    const skip = Buffer.alloc(12)
    skip.writeUInt32LE(0x184d2a50, 0)
    skip.writeUInt32LE(4, 4)
    skip.writeUInt32LE(data.length, 8)
    return Buffer.concat([skip, data])
  }
  const file = Buffer.concat([frame('a,b\nfirst li'), frame('ne é\nsecond\n')])
  // Feed it in awkward chunk sizes, splitting frames and headers.
  async function* chunks() { for (let i = 0; i < file.length; i += 7) yield file.subarray(i, i + 7) }
  const lines: string[] = []
  for await (const line of zstdLines(chunks())) lines.push(line)
  assert.deepEqual(lines, ['a,b', 'first line é', 'second'])

  // A plain single-frame file works too.
  const plain: string[] = []
  async function* one() { yield zstdCompressSync(Buffer.from('x\ny')) }
  for await (const line of zstdLines(one())) plain.push(line)
  assert.deepEqual(plain, ['x', 'y'])
})

test('puzzles: rows parse and random picks respect theme, rating and quality', () => {
  const parse = puzzleColumns('PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags')
  const p = parse('00008,r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24,f2g3 e6e7 b2b1 b3c1,1800,75,95,8000,crushing hangingPiece long middlegame,https://lichess.org/787zsVup/black#47,')!
  assert.equal(p.moves.length, 4)
  assert.deepEqual(p.themes, ['crushing', 'hangingPiece', 'long', 'middlegame'])
  assert.deepEqual(p.openingTags, [])

  const db = createLichessDb(':memory:')
  const add = (id: string, rating: number, themes: string, plays = 500, popularity = 90) => {
    db.prepare(`INSERT INTO puzzles (id, fen, moves, rating, rating_dev, popularity, plays, themes) VALUES (?, ?, 'a1a2 a2a3', ?, 80, ?, ?, ?)`).run(id, p.fen, rating, popularity, plays, themes)
    for (const t of themes.split(' ')) db.prepare('INSERT INTO puzzle_themes (theme, rating, puzzle_id) VALUES (?, ?, ?)').run(t, rating, id)
  }
  add('fork1500', 1500, 'fork short')
  add('pin1500', 1500, 'pin short')
  add('fork2500', 2500, 'fork')
  add('forkUnpopular', 1500, 'fork', 500, -20)
  for (let i = 0; i < 10; i++) {
    const got = randomPuzzle(db, { themes: ['fork'], minRating: 1400, maxRating: 1600, random: () => i / 10 })
    assert.equal(got?.id, 'fork1500')
  }
  assert.equal(randomPuzzle(db, { themes: ['fork'], minRating: 1400, maxRating: 1600, exclude: ['fork1500'] }), null)
  const any = randomPuzzle(db, { minRating: 1400, maxRating: 1600 })
  assert.ok(any && ['fork1500', 'pin1500'].includes(any.id))
  assert.equal(themeName('mateIn2'), 'Mate in 2')
  assert.equal(themeName('discoveredAttack'), 'Discovered attack')
  db.close()
})
