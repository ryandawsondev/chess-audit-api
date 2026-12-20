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

export class Maia {
  private readonly command: string
  private readonly args: string[]
  private child: ChildProcess | null = null
  private ready: Promise<void> | null = null
  private nextId = 1
  private readonly waiting = new Map<number, { resolve: (r: MaiaReply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private idle: ReturnType<typeof setTimeout> | undefined
  private warm = new Set<string>()

  /** `command` and `args` start the helper, e.g. python -I src/engine/maia2_server.py <models>. */
  constructor(command: string, args: string[]) {
    this.command = command
    this.args = args
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    let stderr = ''
    child.stderr!.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
    this.ready = new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout! })
      lines.on('line', (line) => {
        let msg: { ready?: boolean; id?: number; error?: string } & Partial<MaiaReply>
        try { msg = JSON.parse(line) } catch { return }
        if (msg.ready) return resolve()
        const pending = this.waiting.get(msg.id ?? -1)
        if (!pending) return
        this.waiting.delete(msg.id!)
        clearTimeout(pending.timer)
        if (msg.error) pending.reject(new MaiaError(msg.error))
        else pending.resolve({ moves: msg.moves!, white_score: msg.white_score! })
      })
      child.on('error', (e) => reject(new MaiaError(`Maia-2 could not start: ${e.message}`)))
      child.on('exit', (code) => {
        const error = new MaiaError(`Maia-2 stopped (code ${code}). ${stderr.trim().split('\n').at(-1) ?? ''}`.trim())
        reject(error)
        for (const p of this.waiting.values()) { clearTimeout(p.timer); p.reject(error) }
        this.waiting.clear()
        this.child = null
        this.ready = null
        this.warm.clear()
      })
    })
    return this.ready
  }

  async ask(request: MaiaRequest): Promise<MaiaReply> {
    clearTimeout(this.idle)
    try {
      await this.start()
      const id = this.nextId++
      const timeout = this.warm.has(request.speed) ? TIMEOUT_MS : FIRST_TIMEOUT_MS
      const reply = await new Promise<MaiaReply>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting.delete(id)
          reject(new MaiaError('Maia-2 took too long to answer.'))
          this.child?.kill()
        }, timeout)
        this.waiting.set(id, { resolve, reject, timer })
        this.child!.stdin!.write(JSON.stringify({ id, ...request }) + '\n')
      })
      this.warm.add(request.speed)
      return reply
    } finally {
      this.idle = setTimeout(() => this.close(), IDLE_MS)
      this.idle.unref()
    }
  }

  close(): void {
    clearTimeout(this.idle)
    this.child?.stdin?.end()
    this.child?.kill()
    this.child = null
    this.ready = null
  }
}
