/** `npm start`: the API server, plus the worker that runs its jobs. Ctrl+C stops both. */
import { fork, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { hasKeys } from './api/auth.ts'
import { createApi } from './api/server.ts'
import { PubApiClient } from './chesscom/client.ts'
import { CALLBACK_HOSTS, chesscomUserAgent, CORS_ORIGINS, DB_PATH, hasChesscomContact, HOST, isLoopback, LICHESS_DB_PATH, maiaCommand, PORT, RATE_LIMITS, REQUIRE_API_KEY, stockfishPath, VERSION } from './config.ts'
import { openDb } from './db.ts'
import { Evaluator } from './engine/evaluator.ts'
import { Maia } from './engine/maia.ts'
import { importInfo, openLichessDb } from './lichess/db.ts'
import { lichessToken } from './lichess/http.ts'
import { puzzleIndexInfo } from './lichess/puzzleIndex.ts'

if (!isLoopback(HOST) && !REQUIRE_API_KEY) {
  console.error(`HOST is ${HOST}, so other computers could reach the API. Set REQUIRE_API_KEY=true and make a key with \`npm run keys -- create <name>\` first.`)
  process.exit(1)
}
const db = openDb(DB_PATH)
if (REQUIRE_API_KEY && !hasKeys(db)) console.warn('REQUIRE_API_KEY is on but there are no keys. Make one with `npm run keys -- create <name>`.')
const lichess = openLichessDb(LICHESS_DB_PATH)
const enginePath = stockfishPath()
const evaluator = enginePath ? new Evaluator(db, enginePath) : null
const maiaSetup = maiaCommand()
const maia = maiaSetup ? new Maia(maiaSetup.command, maiaSetup.args) : null
const openapiFile = new URL('../docs/public/openapi.json', import.meta.url)
const openapi = existsSync(openapiFile) ? JSON.parse(readFileSync(openapiFile, 'utf8')) : null

if (!enginePath) console.warn('Stockfish not found: games can’t be analysed. Run `npm run install-stockfish`.')
if (!hasChesscomContact()) console.warn('CHESSCOM_CONTACT is not set in .env. Chess.com asks for contact details and may refuse downloads.')
for (const data of ['openings', 'puzzles', 'evals'] as const) {
  if (!importInfo(lichess, data)) console.warn(`Lichess ${data} not imported. Run \`npm run lichess -- ${data}\`.`)
}
if (importInfo(lichess, 'puzzles') && !puzzleIndexInfo(db)) console.warn('Puzzles can’t be found by opening or position yet. Run `npm run lichess -- puzzle-index`.')
if (!maia) console.warn('Maia-2 is not set up, so there are no likely human moves. Set MAIA_PYTHON and MAIA_MODELS.')
if (!lichessToken()) console.warn('LICHESS_TOKEN is not set, so the opening explorer is off.')

let stopping = false
let worker: ChildProcess
const RESTART_MS = 5000
function startWorker() {
  worker = fork(new URL('./worker.ts', import.meta.url))
  worker.on('exit', (code) => {
    if (stopping) return
    console.error(`The worker stopped (code ${code}). Starting it again.`)
    setTimeout(() => { if (!stopping) startWorker() }, RESTART_MS)
  })
}

const chesscom = new PubApiClient({ userAgent: chesscomUserAgent(), maxRetries: 2, timeoutMs: 15_000 })
const server = createApi(
  { db, lichess, chesscom, callbackHosts: CALLBACK_HOSTS, evaluator, maia, openapi, version: VERSION, chesscomContact: hasChesscomContact(), lichessToken: Boolean(lichessToken()), keysRequired: REQUIRE_API_KEY },
  { origins: CORS_ORIGINS, host: HOST, requireKey: REQUIRE_API_KEY, limits: RATE_LIMITS }
)
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set PORT in .env.` : error.message)
  process.exit(1)
})
server.listen(PORT, HOST, () => {
  console.log(`chess-audit-api ${VERSION} on http://${HOST}:${PORT}`)
  startWorker()
})

async function stop() {
  if (stopping) return
  stopping = true
  console.log('Stopping after the current searches. Unfinished jobs carry on next time.')
  server.close()
  server.closeIdleConnections()
  // A worker stopped by a signal has a signal code instead of an exit code.
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const gone = new Promise((resolve) => worker.once('exit', resolve))
    if (worker.connected) worker.disconnect()
    await gone
  }
  await evaluator?.close()
  maia?.close()
  lichess?.close()
  db.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
