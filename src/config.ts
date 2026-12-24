import { existsSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The project's folder. Relative paths in the settings are from here, whichever folder a program is run in. */
export const ROOT = fileURLToPath(new URL('..', import.meta.url))
const fromRoot = (path: string) => (path === ':memory:' ? path : resolve(ROOT, path))

if (existsSync(fromRoot('.env'))) process.loadEnvFile(fromRoot('.env'))

const env = (name: string) => process.env[name]?.trim() || undefined

export const VERSION = '0.7.1'
export const HOST = env('HOST') ?? '127.0.0.1'
export const PORT = Number(env('PORT') ?? 3200)
export const DB_PATH = fromRoot(env('DB_PATH') ?? 'data/chess-audit-api.db')
export const LICHESS_DB_PATH = fromRoot(env('LICHESS_DB_PATH') ?? 'data/lichess.db')
export const CORS_ORIGINS = (env('CORS_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)

/** STOCKFISH_PATH, else the copy installed by `npm run install-stockfish`. Null if there is neither. */
export function stockfishPath(): string | null {
  const set = env('STOCKFISH_PATH')
  if (set) return existsSync(fromRoot(set)) ? fromRoot(set) : null
  const marker = fromRoot('engines/stockfish/VERSION')
  if (!existsSync(marker)) return null
  const path = readFileSync(marker, 'utf8').split(/\r?\n/)[1]?.trim()
  return path && existsSync(fromRoot(path)) ? fromRoot(path) : null
}

/** Engines to run side by side in a job: ENGINES, else three quarters of the logical processors. */
export function engineCount(): number {
  const set = Number(env('ENGINES'))
  return set > 0 ? set : Math.max(1, Math.floor(availableParallelism() * 0.75))
}

/** Chess.com can block requests without contact details. */
export function chesscomUserAgent(): string {
  const contact = env('CHESSCOM_CONTACT')
  return contact ? `chess-audit-api/${VERSION} (${contact})` : `chess-audit-api/${VERSION} (local development)`
}
export const hasChesscomContact = () => env('CHESSCOM_CONTACT') !== undefined

/** Maia-2: the Python with `maia2` installed, and the folder holding its model files. Null when not set up. */
export function maiaCommand(): { command: string; args: string[] } | null {
  const python = env('MAIA_PYTHON')
  const models = env('MAIA_MODELS')
  if (!python || !models || !existsSync(fromRoot(python)) || !existsSync(fromRoot(models))) return null
  return { command: fromRoot(python), args: ['-I', fileURLToPath(new URL('./engine/maia2_server.py', import.meta.url)), fromRoot(models)] }
}

/** Hosts a job's callback may go to, comma separated. Default: this computer. */
export const CALLBACK_HOSTS = (env('CALLBACK_HOSTS') ?? 'localhost,127.0.0.1,[::1]').split(',').map((s) => s.trim()).filter(Boolean)
/** Signs each callback's body with HMAC-SHA256, so the receiver can tell it came from here. */
export const CALLBACK_SECRET = env('CALLBACK_SECRET')

/** Require an API key on every request. Needed to listen on anything but this computer. */
export const REQUIRE_API_KEY = env('REQUIRE_API_KEY') === 'true'

/** Per key, or per address without one. 0 turns a limit off. */
export const RATE_LIMITS = {
  /** Requests a minute. */
  requests: Number(env('RATE_LIMIT_REQUESTS') ?? 600),
  /** Requests a minute that may start a search or ask Lichess. */
  searches: Number(env('RATE_LIMIT_SEARCHES') ?? 60),
  /** Jobs started an hour. */
  jobs: Number(env('RATE_LIMIT_JOBS') ?? 60)
}

export const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
