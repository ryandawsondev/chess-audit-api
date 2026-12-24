/**
 * Minimal UCI engine driver for Stockfish, run as a child process.
 * One search at a time per engine; run several engines for throughput.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'

export interface EngineScore {
  /** Centipawns from the side to move's point of view. Null when `mate` is set. */
  cp: number | null
  /** Moves to mate: positive = side to move mates, negative = gets mated. */
  mate: number | null
  /** Stockfish's own win/draw/loss estimate, per mille, side to move's view. */
  wdl: [number, number, number] | null
}

export interface EngineLine extends EngineScore {
  multipv: number
  depth: number
  seldepth: number
  /** Principal variation in UCI notation. */
  pv: string[]
}

export interface SearchResult {
  bestmove: string | null
  /** Best first, ordered by MultiPV rank. */
  lines: EngineLine[]
  nodes: number
  depth: number
  timeMs: number
}

export interface SearchRequest {
  /** FEN of the starting position, or 'startpos'. */
  start: string
  /** Moves played from `start` to reach the position, in UCI. Gives the engine the game history (repetitions). */
  moves: string[]
  nodes: number
  multipv: number
  /** Only consider these moves, in UCI. */
  only?: string[]
}

export interface EngineOptions {
  path: string
  /** Default: 64. Changing it changes some results: with 16, 6 of 1,607 positions scored differently (2026-12-24). */
  hashMb?: number
  threads?: number
}

/** Every engine process this program has started and not yet seen exit. */
const liveEngines = new Set<UciEngine>()
let exitHookInstalled = false

/** Kill every engine still running. Called automatically when this process exits. */
export function killAllEngines(): void {
  for (const engine of liveEngines) engine.kill()
}

/** Allowed for an engine to start. */
const START_TIMEOUT_MS = 30_000
/** Allowed for a search: 15 s, and a second more for every 100,000 nodes. An engine that takes longer has hung. */
export const searchTimeoutMs = (nodes: number) => 15_000 + nodes / 100

export function liveEngineCount(): number {
  return liveEngines.size
}

export class UciEngine {
  readonly name: string
  private readonly proc: ChildProcessWithoutNullStreams
  private listener: ((line: string) => void) | null = null
  private exited = false
  private exitError: Error | null = null
  private multipv = 1

  private constructor(proc: ChildProcessWithoutNullStreams, name: string) {
    this.proc = proc
    this.name = name
    const rl = createInterface({ input: proc.stdout })
    rl.on('line', (line) => this.listener?.(line))
    liveEngines.add(this)
    if (!exitHookInstalled) {
      // Synchronous, so it also runs on process.exit() and uncaught errors.
      process.on('exit', killAllEngines)
      exitHookInstalled = true
    }
    proc.on('exit', (code, signal) => {
      liveEngines.delete(this)
      this.exited = true
      this.exitError = new Error(`Engine exited (code ${code}, signal ${signal})`)
      this.listener?.('\u0000exit')
    })
    proc.on('error', (error) => {
      liveEngines.delete(this)
      this.exited = true
      this.exitError = error
      this.listener?.('\u0000exit')
    })
  }

  /** OS process id, for diagnostics and tests. */
  get pid(): number | undefined {
    return this.proc.pid
  }

  static async start(options: EngineOptions): Promise<UciEngine> {
    const proc = spawn(options.path, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const engine = new UciEngine(proc, 'stockfish')
    const timer = setTimeout(() => engine.kill(), START_TIMEOUT_MS)
    // Writing to an engine that died raises EPIPE on stdin; the exit handler reports it instead.
    proc.stdin.on('error', () => {})
    let idLines: string[]
    try {
      idLines = await engine.command('uci', (line) => line === 'uciok')
    } catch (error) {
      clearTimeout(timer)
      engine.kill()
      throw error
    }
    const nameLine = idLines.find((l) => l.startsWith('id name '))
    ;(engine as { name: string }).name = nameLine ? nameLine.slice('id name '.length) : 'unknown'
    try {
      engine.send(`setoption name Threads value ${options.threads ?? 1}`)
      engine.send(`setoption name Hash value ${options.hashMb ?? 64}`)
      engine.send('setoption name UCI_ShowWDL value true')
      await engine.isReady()
    } catch (error) {
      engine.kill()
      throw error
    } finally {
      clearTimeout(timer)
    }
    return engine
  }

  async isReady(): Promise<void> {
    await this.command('isready', (line) => line === 'readyok')
  }

  /**
   * Clear the engine's memory (its hash table). Done before every search, so a position's result
   * doesn't depend on what was searched before it: with memory kept between positions, searching
   * the same 30 positions in another order changed 29 of the 30 results; cleared, none changed,
   * for about 14% more time (measured 2026-12-20).
   */
  async newGame(): Promise<void> {
    this.send('ucinewgame')
    await this.isReady()
  }

  async search(request: SearchRequest): Promise<SearchResult> {
    if (request.multipv !== this.multipv) {
      this.send(`setoption name MultiPV value ${request.multipv}`)
      this.multipv = request.multipv
    }
    const start = request.start === 'startpos' ? 'startpos' : `fen ${request.start}`
    this.send(`position ${start}${request.moves.length ? ` moves ${request.moves.join(' ')}` : ''}`)

    const started = Date.now()
    const output = await this.command(`go nodes ${request.nodes}${request.only?.length ? ` searchmoves ${request.only.join(' ')}` : ''}`, (line) => line.startsWith('bestmove'))
    return parseSearch(output, Date.now() - started)
  }

  async quit(): Promise<void> {
    if (this.exited) return
    this.send('quit')
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.proc.kill()
        resolve()
      }, 2000)
      this.proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  kill(): void {
    if (!this.exited) this.proc.kill()
  }

  private send(command: string): void {
    if (this.exited) throw this.exitError ?? new Error('Engine has exited')
    this.proc.stdin.write(command + '\n')
  }

  /** Send a command and collect output lines until `done` matches. */
  private command(command: string, done: (line: string) => boolean): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (this.listener) return reject(new Error('Engine is busy'))
      const lines: string[] = []
      this.listener = (line) => {
        if (line === '\u0000exit') {
          this.listener = null
          return reject(this.exitError ?? new Error('Engine exited'))
        }
        lines.push(line)
        if (done(line)) {
          this.listener = null
          resolve(lines)
        }
      }
      try {
        this.send(command)
      } catch (error) {
        this.listener = null
        reject(error)
      }
    })
  }
}

/**
 * Parse the `info` lines of one search. Rank 1 is the last exact (non-bound) line. A node limit can
 * stop a search part way through a depth, after the best line but before an exact second one,
 * and the move it then ranks second may be the new best. So each lower rank is the deepest exact
 * line, of that rank or a better one, whose first move isn't already taken. Lines can therefore
 * come from different depths; each keeps its own.
 */
export function parseSearch(output: string[], timeMs: number): SearchResult {
  const exact: EngineLine[] = []
  let nodes = 0
  let bestmove: string | null = null

  for (const line of output) {
    if (line.startsWith('bestmove')) {
      const move = line.split(/\s+/)[1]
      bestmove = move && move !== '(none)' ? move : null
      continue
    }
    if (!line.startsWith('info ') || !line.includes(' pv ')) continue
    if (line.includes(' lowerbound') || line.includes(' upperbound')) continue

    const tokens = line.split(/\s+/)
    const get = (key: string) => {
      const i = tokens.indexOf(key)
      return i >= 0 ? tokens[i + 1] : undefined
    }
    const scoreAt = tokens.indexOf('score')
    if (scoreAt < 0) continue
    const kind = tokens[scoreAt + 1]
    const value = Number(tokens[scoreAt + 2])
    const wdlAt = tokens.indexOf('wdl')
    const pvAt = tokens.indexOf('pv')

    const parsed: EngineLine = {
      multipv: Number(get('multipv') ?? 1),
      depth: Number(get('depth') ?? 0),
      seldepth: Number(get('seldepth') ?? 0),
      cp: kind === 'cp' ? value : null,
      mate: kind === 'mate' ? value : null,
      wdl: wdlAt >= 0 ? [Number(tokens[wdlAt + 1]), Number(tokens[wdlAt + 2]), Number(tokens[wdlAt + 3])] : null,
      pv: tokens.slice(pvAt + 1)
    }
    nodes = Math.max(nodes, Number(get('nodes') ?? 0))
    exact.push(parsed)
  }

  const lines: EngineLine[] = []
  const ranks = Math.max(0, ...exact.map((l) => l.multipv))
  for (let rank = 1; rank <= ranks; rank++) {
    const taken = new Set(lines.map((l) => l.pv[0]))
    const line = exact.findLast((l) => l.multipv <= rank && !taken.has(l.pv[0]))
    if (line) lines.push(line)
  }
  return { bestmove, lines, nodes, depth: lines[0]?.depth ?? 0, timeMs }
}
