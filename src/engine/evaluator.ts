/** One engine for single positions asked for over the API. Starts when needed, quits when idle. */
import type { Db } from '../db.ts'
import { MULTIPV, NODES, stockfishEvaluation, storeEvaluation } from './evaluations.ts'
import { fenKey } from './replay.ts'
import { UciEngine } from './uci.ts'

const IDLE_MS = 60_000
const SEARCH_TIMEOUT_MS = 15_000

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

  /** Search a position unless it is already stored. One at a time. */
  ensure(fen: string): Promise<void> {
    const run = this.queue.then(() => this.search(fen))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async search(fen: string): Promise<void> {
    const key = fenKey(fen)
    if (stockfishEvaluation(this.db, key)) return
    clearTimeout(this.idle)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      this.engine ??= await UciEngine.start({ path: this.path })
      const engine = this.engine
      timer = setTimeout(() => engine.kill(), SEARCH_TIMEOUT_MS)
      await engine.newGame()
      storeEvaluation(this.db, key, engine.name, await engine.search({ start: fen, moves: [], nodes: NODES, multipv: MULTIPV }))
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
