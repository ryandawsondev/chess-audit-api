import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeGame, openingNameFromUrl } from '../src/chesscom/game.ts'
import { outcomeOf } from '../src/games/store.ts'
import { parsePgn, parseTimeControl, timeSpent } from '../src/chesscom/pgn.ts'
import type { FinishedGame } from '../src/chesscom/types.ts'

const PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[White "alice"]
[Black "Bob"]
[Result "0-1"]
[ECO "A41"]
[ECOUrl "https://www.chess.com/openings/Modern-Defense-3.Nc3-Bg7"]
[TimeControl "180+2"]
[Termination "Bob won by resignation"]

1. c4 {[%clk 0:03:00]} 1... g6 {[%clk 0:03:01.5]} 2. Nf3?! {[%clk 0:02:58.7]} 2... Bg7 {[%clk 0:02:59.9]} 0-1`

test('parses headers, moves and clocks', () => {
  const { headers, moves } = parsePgn(PGN)
  assert.equal(headers.ECO, 'A41')
  assert.equal(headers.Black, 'Bob')
  assert.deepEqual(moves.map((m) => m.san), ['c4', 'g6', 'Nf3', 'Bg7'])
  assert.deepEqual(moves.map((m) => m.color), ['white', 'black', 'white', 'black'])
  assert.equal(moves[2].clockMs, 178_700)
})

test('time spent accounts for increment', () => {
  const { moves } = parsePgn(PGN)
  const spent = timeSpent(moves, parseTimeControl('180+2'))
  // white: 180 -> 180 (+2) = 2s; black: 180 -> 181.5 (+2) = 0.5s; white: 180 -> 178.7 (+2) = 3.3s
  assert.deepEqual(spent, [2000, 500, 3300, 3600])
})

test('ignores variations and NAGs', () => {
  const { moves } = parsePgn('1. e4 $1 (1. d4 d5) 1... e5 {comment} 2. Nf3 *')
  assert.deepEqual(moves.map((m) => m.san), ['e4', 'e5', 'Nf3'])
})

test('time controls', () => {
  assert.deepEqual(parseTimeControl('600'), { baseSeconds: 600, incrementSeconds: 0 })
  assert.deepEqual(parseTimeControl('180+2'), { baseSeconds: 180, incrementSeconds: 2 })
  assert.equal(parseTimeControl('1/259200'), null, 'daily games are not supported')
  assert.equal(parseTimeControl('weird'), null)
})

test('outcomes', () => {
  assert.equal(outcomeOf('win'), 'win')
  assert.equal(outcomeOf('timeout'), 'loss')
  assert.equal(outcomeOf('timevsinsufficient'), 'draw')
  assert.equal(outcomeOf('aborted'), 'aborted')
})

test('opening name from URL', () => {
  assert.equal(openingNameFromUrl('https://www.chess.com/openings/Modern-Defense-3.Nc3-Bg7'), 'Modern Defense 3.Nc3 Bg7')
  assert.equal(openingNameFromUrl(undefined), null)
})

test('normalizes a finished game', () => {
  const game: FinishedGame = {
    white: { username: 'alice', rating: 1500, result: 'resigned', '@id': '' },
    black: { username: 'Bob', rating: 1520, result: 'win', '@id': '' },
    accuracies: { white: 70.1, black: 85.2 },
    url: 'https://www.chess.com/game/live/123',
    fen: '',
    pgn: PGN,
    end_time: 1_700_000_000,
    time_control: '180+2',
    time_class: 'blitz',
    rules: 'chess',
    uuid: 'abc'
  }
  const g = normalizeGame(game)
  assert.equal(g.id, 'abc')
  assert.equal(g.plyCount, 4)
  assert.equal(g.black.accuracy, 85.2)
  assert.equal(g.termination, 'Bob won by resignation')
  assert.equal(g.moves[3].spentMs, 3600)
})
