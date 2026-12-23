/**
 * Maia-2 (https://github.com/CSSLab/maia2, MIT): how likely a player of a given rating is to play
 * each move. It is a PyTorch model, so it runs in a Python process that this starts when first
 * needed and stops after a few idle minutes.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'

const IDLE_MS = 5 * 60_000
/** Loading the model takes several seconds the first time. */
const FIRST_TIMEOUT_MS = 120_000
const TIMEOUT_MS = 20_000

export interface MaiaReply {
  /** UCI move → probability, every legal move. */
  moves: Record<string, number>
  /** Maia-2's expected score for white, from 0 to 1. */
  white_score: number
}

export interface MaiaRequest {
  fen: string
  speed: 'rapid' | 'blitz'
  elo: number
  opponent_elo: number
}

export class MaiaError extends Error {}

/** One run of the Python process, with what was asked of it. */
interface Helper {
  child: ChildProcess
  ready: Promise<void>
  waiting: Map<number, { resolve: (r: MaiaReply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>
  /** Speeds whose model has been loaded. */
  warm: Set<string>
}

export class Maia {
  private readonly command: string
  private readonly args: string[]
  private helper: Helper | null = null
  private nextId = 1
  /** Requests being answered: the helper is idle when there are none. */
  private asking = 0
  private idle: ReturnType<typeof setTimeout> | undefined

  /** `command` and `args` start the helper, e.g. python -I src/engine/maia2_server.py <models>. */
  constructor(command: string, args: string[]) {
    this.command = command
    this.args = args
  }

  private start(): Helper {
    if (this.helper) return this.helper
    const child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const waiting: Helper['waiting'] = new Map()
    let stderr = ''
    child.stderr!.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
    const ready = new Promise<void>((resolve, reject) => {
      /** This helper is of no more use: the next request starts another. */
      const over = (error: MaiaError) => {
        clearTimeout(starting)
        if (this.helper === helper) this.helper = null
        reject(error)
        for (const p of waiting.values()) { clearTimeout(p.timer); p.reject(error) }
        waiting.clear()
      }
      const starting = setTimeout(() => {
        over(new MaiaError('Maia-2 took too long to start.'))
        child.kill()
      }, FIRST_TIMEOUT_MS)
      const lines = createInterface({ input: child.stdout! })
      lines.on('line', (line) => {
        let msg: { ready?: boolean; id?: number; error?: string } & Partial<MaiaReply>
        try { msg = JSON.parse(line) } catch { return }
        if (msg.ready) { clearTimeout(starting); return resolve() }
        const pending = waiting.get(msg.id ?? -1)
        if (!pending) return
        waiting.delete(msg.id!)
        clearTimeout(pending.timer)
        if (msg.error) pending.reject(new MaiaError(msg.error))
        else pending.resolve({ moves: msg.moves!, white_score: msg.white_score! })
      })
      child.on('error', (e) => over(new MaiaError(`Maia-2 could not start: ${e.message}`)))
      child.stdin!.on('error', () => {}) // it has stopped, which `exit` reports
      child.on('exit', (code) => over(new MaiaError(`Maia-2 stopped (code ${code}). ${stderr.trim().split('\n').at(-1) ?? ''}`.trim())))
    })
    const helper: Helper = { child, ready, waiting, warm: new Set() }
    this.helper = helper
    return helper
  }

  async ask(request: MaiaRequest): Promise<MaiaReply> {
    clearTimeout(this.idle)
    this.asking++
    try {
      const helper = this.start()
      await helper.ready
      const id = this.nextId++
      const timeout = helper.warm.has(request.speed) ? TIMEOUT_MS : FIRST_TIMEOUT_MS
      const reply = await new Promise<MaiaReply>((resolve, reject) => {
        const timer = setTimeout(() => {
          helper.waiting.delete(id)
          reject(new MaiaError('Maia-2 took too long to answer.'))
          helper.child.kill()
        }, timeout)
        helper.waiting.set(id, { resolve, reject, timer })
        helper.child.stdin!.write(JSON.stringify({ id, ...request }) + '\n')
      })
      helper.warm.add(request.speed)
      return reply
    } finally {
      clearTimeout(this.idle)
      if (--this.asking === 0) {
        this.idle = setTimeout(() => this.close(), IDLE_MS)
        this.idle.unref()
      }
    }
  }

  close(): void {
    clearTimeout(this.idle)
    this.helper?.child.stdin?.end()
    this.helper?.child.kill()
    this.helper = null
  }
}
