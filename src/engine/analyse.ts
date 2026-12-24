/** Analyse games: find the positions nobody has evaluated yet and search them on a pool of engines. */
import { prepared, type Db } from '../db.ts'
import { fetchTablebase, inTablebase } from '../lichess/tablebase.ts'
import { evaluationsOf, isCovered, MULTIPV, NODES, storeEvaluation, type EvaluationSource } from './evaluations.ts'
import { Chess } from 'chess.js'
import { fenKey, replay, STANDARD_START, terminalState, type ReplayedGame } from './replay.ts'
import { searchTimeoutMs, UciEngine } from './uci.ts'

export interface LoadedGame extends ReplayedGame {
  /** False if a move couldn't be replayed, so the positions stop early. */
  complete: boolean
  /** Moves in the whole game. */
  plies: number
}

/** A game's positions, all of them or up to the one after `toPly` half-moves. */
export function loadGame(db: Db, id: string, toPly = Infinity): LoadedGame {
  const sans = prepared(db, 'SELECT san FROM moves WHERE game_id = ? ORDER BY ply').all(id).map((r) => String(r.san))
  const initial = prepared(db, 'SELECT initial_fen FROM games WHERE id = ?').get(id)?.initial_fen as string | null
  const wanted = sans.slice(0, toPly)
  const game = replay(wanted, initial)
  return { ...game, complete: game.positions.length === wanted.length + 1, plies: sans.length }
}

interface GameWork {
  id: string
  start: string
  moves: string[]
  todo: { ply: number; fenKey: string }[]
  /** The positions that had no evaluation, searched by this game or another. */
  keys: string[]
  /** Its positions the tablebase covers. */
  endgames: string[]
  /** Engines that crashed on it. */
  crashes?: number
  /** It crashed too many, so the rest of its positions are left. */
  skipped?: boolean
  /** Only some of its positions were asked for, so it isn't marked analysed. */
  partial?: boolean
}

/** One position to search. */
interface Task { game: GameWork; ply: number; fenKey: string }

/** Work for the engines, which take the games' positions in order while more games are still being added. */
class WorkList {
  readonly games: GameWork[] = []
  /** Nothing more will be added. */
  complete = false
  private readonly queue: Task[] = []
  private taken = 0

  add(w: GameWork) {
    this.games.push(w)
    for (const t of w.todo) this.queue.push({ game: w, ...t })
  }

  close() {
    this.complete = true
  }

  /** Positions to search, in the games so far. */
  get positions(): number {
    return this.queue.length
  }

  /** The next position, waiting for one if need be. Undefined when there are no more. */
  async next(halt: () => boolean): Promise<Task | undefined> {
    for (;;) {
      while (this.taken >= this.queue.length && !this.complete && !halt()) await sleep(20)
      if (halt()) return undefined
      const task = this.queue[this.taken++]
      if (!task?.game.skipped) return task
    }
  }
}

export interface AnalyseOptions {
  enginePath: string | null
  engines: number
  shouldStop?: () => boolean
  onProgress?: (stage: string, done: number, total: number) => void
  /** Ask Lichess for exact results in endgames. Default: true. */
  tablebase?: boolean
  /** Nodes per search. Above the usual budget, positions are searched again unless a search this deep is known. */
  nodes?: number
  /** `stockfish`: search every position ourselves, even where Lichess has an evaluation. */
  source?: EvaluationSource
  /** Only the positions from here to there, in half-moves played, both included. Default: the whole game. */
  fromPly?: number
  toPly?: number
  /** How long one search may take, for tests. Default: by its nodes. */
  searchTimeoutMs?: number
}

export interface AnalyseSummary {
  games_analysed: number
  /** With a range of plies: games whose positions in it are evaluated, but which aren't analysed as a whole. */
  games_partly_analysed?: number
  games_failed: number
  positions_searched: number
  tablebase_failed: number
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Crashes in a row, across all engines, before a run gives up. */
export const MAX_CONSECUTIVE_CRASHES = 3

/**
 * Games are analysed in the order given. Each is finished as soon as its positions are searched:
 * its endgames are looked up and it is marked analysed while the engines carry on with later
 * games, so the first games are ready within moments. Results are saved as they come, so a
 * stopped run carries on later.
 */
export async function analyseGames(db: Db, lichess: Db | null, ids: string[], options: AnalyseOptions): Promise<AnalyseSummary> {
  const stopped = () => options.shouldStop?.() ?? false
  const markDone = db.prepare('UPDATE games SET analysed_at = ?1, updated_at = ?1 WHERE id = ?2')
  const claimed = new Set<string>()
  let searching = true
  let failed = false
  // If preparing or finishing games fails, the engines stop too, and the error is thrown below.
  let broken = false
  const work = new WorkList()
  // Usual budget: any search of ours counts, as before. Deeper: only one at least this deep.
  const deep = (options.nodes ?? NODES) > NODES ? options.nodes! : 0
  const [fromPly, toPly] = [options.fromPly ?? 0, options.toPly ?? Infinity]
  const ranged = options.fromPly !== undefined || options.toPly !== undefined

  /** Finds what each game needs searched. The engines start on the first games while later ones are prepared. */
  const prepare = async () => {
    for (const [i, id] of ids.entries()) {
      if (broken || failed || stopped()) break
      const game = loadGame(db, id, toPly)
      const todo: GameWork['todo'] = []
      const keys: string[] = []
      const endgames: string[] = []
      for (const p of game.positions) {
        if (p.ply % 10 === 9) await tick() // looking positions up can be slow too, and the engines wait for their next one
        if (p.terminal || p.ply < fromPly) continue
        if (inTablebase(p.fen)) endgames.push(p.fen)
        if (claimed.has(p.fenKey)) { keys.push(p.fenKey); continue } // shared by several games: searched once
        if (isCovered(evaluationsOf(db, lichess, p.fenKey, options.source), deep)) continue
        claimed.add(p.fenKey)
        keys.push(p.fenKey)
        todo.push({ ply: p.ply, fenKey: p.fenKey })
      }
      work.add({
        id, todo, keys, endgames, partial: fromPly > 0 || toPly < game.plies,
        start: game.start === STANDARD_START ? 'startpos' : game.start,
        moves: game.positions.map((p) => p.moveUci).filter((m) => m !== null)
      })
      options.onProgress?.('preparing', i + 1, ids.length)
      await tick() // let the engines, downloads and heartbeats through
    }
  }

  // The engines search; alongside, games are finished in order as their positions come in.
  let analysed = 0
  let partly = 0
  let tablebaseFailed = 0
  const asked = new Set<string>()
  /** Every position has its evaluation. Ones found to have it aren't looked up again. */
  const ready = (w: GameWork) => {
    while (w.keys.length && isCovered(evaluationsOf(db, lichess, w.keys[w.keys.length - 1], options.source), deep)) w.keys.pop()
    return w.keys.length === 0
  }
  const finish = async () => {
    for (let i = 0; ; i++) {
      while (i >= work.games.length && !work.complete && !stopped()) await sleep(20)
      const w = work.games[i]
      if (!w) return
      while (searching && !ready(w) && !stopped()) await sleep(100)
      if (failed || stopped()) return
      if (!ready(w)) continue // a position couldn't be searched: the game is left for another run
      if (options.tablebase !== false) {
        for (const fen of w.endgames) {
          if (asked.has(fen) || stopped()) continue
          asked.add(fen)
          try {
            await fetchTablebase(db, fen, { maxWaitMs: 90_000 })
          } catch {
            tablebaseFailed++ // an optional extra: the analysis stands without it
          }
        }
        if (stopped()) return
      }
      if (w.partial) partly++
      else {
        markDone.run(Date.now(), w.id)
        analysed++
      }
      // Once the searching is over, what is left is finishing games.
      if (!searching) options.onProgress?.('finishing', analysed + partly, work.games.length)
    }
  }
  const preparing = prepare().finally(() => work.close())
  preparing.catch(() => { broken = true })
  const finishing = finish()
  finishing.catch(() => { broken = true })
  let searched = 0
  try {
    searched = await runPool(db, work, options, () => broken || stopped())
    await preparing
  } catch (error) {
    failed = true
    throw error
  } finally {
    searching = false
    await preparing.catch(() => {}) // so that nothing is using the database after this returns
    await finishing
  }
  return {
    games_analysed: analysed, ...(ranged ? { games_partly_analysed: partly } : {}), games_failed: ids.length - analysed - partly,
    positions_searched: searched, tablebase_failed: tablebaseFailed
  }
}

export interface EvaluateSummary {
  positions: number
  positions_searched: number
}

/** Positions with no game around them, as in a batch job: searched without history. */
export async function evaluatePositions(db: Db, lichess: Db | null, fens: string[], options: AnalyseOptions): Promise<EvaluateSummary> {
  const seen = new Set<string>()
  const work = new WorkList()
  for (const fen of fens) {
    const key = fenKey(fen)
    const chess = new Chess(fen)
    const deep = (options.nodes ?? NODES) > NODES ? options.nodes! : 0
    if (seen.has(key) || terminalState(chess) || isCovered(evaluationsOf(db, lichess, key, options.source), deep)) continue
    seen.add(key)
    work.add({ id: key, start: fen, moves: [], todo: [{ ply: 0, fenKey: key }], keys: [key], endgames: [] })
  }
  work.close()
  const searched = await runPool(db, work, options, () => options.shouldStop?.() ?? false)
  return { positions: fens.length, positions_searched: searched }
}

async function runPool(db: Db, work: WorkList, options: AnalyseOptions, stopped: () => boolean): Promise<number> {
  let done = 0
  let crashes = 0
  const failure: { error: Error | null } = { error: null }
  const halt = () => failure.error !== null || stopped()

  const worker = async () => {
    let engine: UciEngine | null = null
    try {
      for (let task = await work.next(halt); task && !halt(); task = await work.next(halt)) {
        const enginePath = options.enginePath
        if (!enginePath) {
          failure.error ??= new Error('Stockfish not found. Run `npm run install-stockfish` or set STOCKFISH_PATH.')
          return
        }
        const { game, ply, fenKey } = task
        const nodes = options.nodes ?? NODES
        // A game gets one more try on a fresh engine after a crash, then is skipped.
        while (!game.skipped) {
          try {
            engine ??= await UciEngine.start({ path: enginePath })
            if (halt()) return
            const searching = engine
            // A hung engine is stopped, which fails the search like a crash.
            const timer = setTimeout(() => searching.kill(), options.searchTimeoutMs ?? searchTimeoutMs(nodes))
            let result
            try {
              // Cleared before every position, so results are reproducible (see newGame).
              await engine.newGame()
              result = await engine.search({ start: game.start, moves: game.moves.slice(0, ply), nodes, multipv: MULTIPV })
            } finally {
              clearTimeout(timer)
            }
            storeEvaluation(db, fenKey, engine.name, result, nodes)
            crashes = 0
            done++
            // Until every game is prepared, how many positions there are isn't known.
            if (work.complete) options.onProgress?.('searching', done, work.positions)
            break
          } catch (error) {
            engine?.kill()
            engine = null
            // Other engines can be on the same game: once it is skipped, their crashes say nothing new.
            if (game.skipped) break
            game.crashes = (game.crashes ?? 0) + 1
            game.skipped = game.crashes >= 2
            if (++crashes >= MAX_CONSECUTIVE_CRASHES) {
              failure.error ??= new Error(`The engine failed ${crashes} times in a row. Last error: ${error instanceof Error ? error.message : error}`)
            }
            if (halt()) return
          }
        }
      }
    } finally {
      await engine?.quit()
    }
  }
  // allSettled: every engine must have shut down before this returns or throws.
  await Promise.allSettled(Array.from({ length: Math.max(1, options.engines) }, worker))
  if (failure.error) throw failure.error
  return done
}
