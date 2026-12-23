/** One engine for single positions asked for over the API. Starts when needed, quits when idle. */
import type { Db } from '../db.ts'
import { MULTIPV, NODES, stockfishEvaluations, storeEvaluation, TOP_MOVES } from './evaluations.ts'
import { fenKey } from './replay.ts'
import { UciEngine, type SearchResult } from './uci.ts'

const IDLE_MS = 60_000
/** Allowed for a search: 15 s, and a second more for every 100,000 nodes. */
const searchTimeoutMs = (nodes: number) => 15_000 + nodes / 100

export class Evaluator {
  private readonly db: Db
  private readonly path: string
  private engine: UciEngine | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(db: Db, path: string) {
    this.db = db
    this.path = path
  }

  /** Search a position unless a search of ours with at least `nodes` is stored. One at a time. */
  ensure(fen: string, nodes = NODES): Promise<void> {
    return this.queued(async () => {
      const key = fenKey(fen)
      if (stockfishEvaluations(this.db, key).some((e) => e.nodes >= nodes)) return
      const { name, result } = await this.search(fen, nodes, MULTIPV)
      storeEvaluation(this.db, key, name, result, nodes)
    })
  }

  /** Search a position for its best few moves. Not stored: it ranks another number of moves than our other searches. */
  rank(fen: string, count = TOP_MOVES, nodes = NODES, only?: string[]): Promise<SearchResult> {
    return this.queued(async () => (await this.search(fen, nodes, count, only)).result)
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async search(fen: string, nodes: number, multipv: number, only?: string[]): Promise<{ name: string; result: SearchResult }> {
    clearTimeout(this.idle)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      this.engine ??= await UciEngine.start({ path: this.path })
      const engine = this.engine
      timer = setTimeout(() => engine.kill(), searchTimeoutMs(nodes))
      await engine.newGame()
      return { name: engine.name, result: await engine.search({ start: fen, moves: [], nodes, multipv, only }) }
    } catch (error) {
      this.engine?.kill()
      this.engine = null
      throw error
    } finally {
      clearTimeout(timer)
      this.idle = setTimeout(() => void this.close(), IDLE_MS)
      this.idle.unref()
    }
  }

  /** Waits for searches already asked for, then shuts the engine down. */
  close(): Promise<void> {
    clearTimeout(this.idle)
    const run = this.queue.then(async () => {
      clearTimeout(this.idle)
      const engine = this.engine
      this.engine = null
      await engine?.quit()
    })
    this.queue = run.catch(() => undefined)
    return run
  }
}
