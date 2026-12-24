import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import { Board } from '../src/engine/board.ts'

/** The same numbers every run. */
function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}

const STARTS = [
  undefined,
  'r3k2r/pPppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPpP/R3K2R w KQkq - 0 1', // castling, pins and promotions
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', // en passant that would leave the king in check
  'k7/8/8/8/8/1Q3Q2/8/KQ3Q2 w - - 0 1', // several queens to one square
  'r3k2r/8/8/8/8/8/8/R3K2R b kq - 3 20',
  '4k3/P6P/8/8/8/8/p6p/4K3 w - - 0 1'
]

test('the fast board plays as chess.js does: SAN, UCI, positions, legal moves and endings', () => {
  const next = random(7)
  let checked = 0
  for (let game = 0; game < 12; game++) {
    const start = STARTS[game % STARTS.length]
    const chess = new Chess(start)
    const [bySan, byUci] = [new Board(start), new Board(start)]
    for (let ply = 0; ply < 50; ply++) {
      const moves = chess.moves({ verbose: true })
      assert.equal(bySan.legalMoves(), moves.length)
      assert.equal(bySan.terminal(), moves.length === 0 ? (chess.inCheck() ? 'checkmate' : 'stalemate') : chess.isInsufficientMaterial() ? 'draw' : null)
      if (!moves.length) break
      // Every legal move, then on with one of them.
      for (const m of moves) {
        for (const played of [bySan.play(m.san), byUci.playUci(m.lan)]) assert.deepEqual(played, { uci: m.lan, san: m.san })
        assert.equal(bySan.fen(), m.after)
        assert.equal(byUci.fen(), m.after)
        bySan.undo()
        byUci.undo()
        checked++
      }
      assert.equal(bySan.fen(), chess.fen())
      const chosen = moves[Math.floor(next() * moves.length)]
      chess.move(chosen.san)
      bySan.play(chosen.san)
      byUci.playUci(chosen.lan)
    }
  }
  assert.ok(checked > 5000, `only ${checked} moves checked`)
})

test('the fast board reads and refuses the same text as chess.js', () => {
  const start = 'r3k2r/pPppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPpP/R3K2R w KQkq - 0 1'
  for (const text of ['e2e4', 'O-O', '0-0', 'O-O-O', 'Kg1', 'Qxf6', 'Qf6', 'Qxf5', 'Nb5', 'Ncb5', 'Nc3b5', 'bxa8=Q', 'bxa8Q', 'bxa8', 'b8=N+', 'dxe6!', 'de6', 'Nxd7??', 'Bxa6+', 'e4', 'e5', 'Kd1#', 'Qf3-f4', 'nonsense', '', 'P@e4', 'Bb5']) {
    const run = (move: () => { lan: string; san: string } | { uci: string; san: string }, fen: () => string) => {
      try { const m = move(); return [('lan' in m ? m.lan : m.uci), m.san, fen()] } catch { return ['refused', fen()] }
    }
    const [chess, board] = [new Chess(start), new Board(start)]
    assert.deepEqual(run(() => board.play(text), () => board.fen()), run(() => chess.move(text), () => chess.fen()), `"${text}"`)
  }
  for (const [from, to, promotion] of [['e1', 'g1'], ['e1', 'h1'], ['b7', 'b8'], ['b7', 'b8', 'q'], ['e4', 'e5', 'q'], ['a2', 'a3', 'q'], ['a4', 'a5'], ['e8', 'e7']]) {
    const [chess, board] = [new Chess(start), new Board(start)]
    const result = (move: () => { san: string }) => { try { return move().san } catch { return 'refused' } }
    assert.equal(result(() => board.playUci(from + to + (promotion ?? ''))), result(() => chess.move({ from, to, promotion })), from + to)
  }
})
