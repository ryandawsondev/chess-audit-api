/**
 * Import Lichess data into LICHESS_DB_PATH. Restart the server afterwards.
 *
 *   npm run lichess -- openings              named opening lines
 *   npm run lichess -- puzzles [--file=PATH] the puzzle database, streamed or from a downloaded .csv.zst
 *   npm run lichess -- evals [--file=PATH] [--limit=N] [--partial] [--workers=N]
 *                                            the evaluation database: about 23 GB stored, plus 27 GB of
 *                                            temporary files while importing
 *   npm run lichess -- puzzle-index          index the puzzles by opening and position, in this API's own
 *                                            database (DB_PATH). Run after importing puzzles
 *   npm run lichess -- status                what has been imported
 *
 * Each import replaces what was there. Add --force to replace data in a file outside this project.
 */
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DB_PATH, LICHESS_DB_PATH } from '../src/config.ts'
import { openDb } from '../src/db.ts'
import { buildPuzzleIndex } from '../src/lichess/puzzleIndex.ts'
import { createLichessDb, importInfo, openLichessDb } from '../src/lichess/db.ts'
import { EVALS_URL, importEvals } from '../src/lichess/evals.ts'
import { importOpenings } from '../src/lichess/openings.ts'
import { importPuzzles } from '../src/lichess/puzzleImport.ts'

const [command = 'status', ...rest] = process.argv.slice(2)
const flags = Object.fromEntries(rest.map((a) => a.replace(/^--/, '').split('=') as [string, string | undefined]))

if (command === 'status') {
  const db = openLichessDb(LICHESS_DB_PATH)
  console.log(LICHESS_DB_PATH)
  for (const data of ['openings', 'puzzles', 'evals'] as const) {
    const info = importInfo(db, data)
    console.log(`  ${data}: ${info ? `imported ${new Date(Number(info.importedAt)).toISOString().slice(0, 10)}` : 'not imported'}`)
  }
  process.exit()
}
/** Reads the Lichess file and writes only to this API's database, so it is safe on a shared file. */
function puzzleIndex() {
  const lichess = openLichessDb(LICHESS_DB_PATH)
  if (!lichess) throw new Error(`There is no Lichess data at ${LICHESS_DB_PATH}.`)
  const own = openDb(DB_PATH)
  const started = Date.now()
  const info = buildPuzzleIndex(own, lichess, (done) => process.stdout.write(`\r  ${done.toLocaleString()} puzzles   `))
  console.log(`\n${info.puzzles.toLocaleString()} puzzles, ${info.tags.length.toLocaleString()} opening tags, in ${Math.round((Date.now() - started) / 1000)} s.`)
  own.close()
  lichess.close()
}
if (command === 'puzzle-index') {
  puzzleIndex()
  process.exit()
}
if (!['openings', 'puzzles', 'evals'].includes(command)) {
  console.error(`Unknown command "${command}". Use openings, puzzles, evals, puzzle-index or status.`)
  process.exit(1)
}
const outside = relative('.', resolve(LICHESS_DB_PATH))
if ((outside.startsWith('..') || isAbsolute(outside)) && !('force' in flags)) {
  console.error(`LICHESS_DB_PATH is ${LICHESS_DB_PATH}, which belongs to another project. Importing would replace its data.\nAdd --force to do that, or set LICHESS_DB_PATH=data/lichess.db.`)
  process.exit(1)
}

/** A flag that must be a whole number above 0. */
function countFlag(name: string): number | undefined {
  if (!(name in flags)) return undefined
  const value = Number(flags[name])
  if (Number.isInteger(value) && value > 0) return value
  console.error(`--${name} must be a whole number above 0, such as --${name}=1000.`)
  process.exit(1)
}
const limit = countFlag('limit')
const workers = countFlag('workers')

const db = createLichessDb(LICHESS_DB_PATH)
const progress = (text: string) => process.stdout.write(`\r  ${text}   `)
if (command === 'openings') {
  const r = await importOpenings(db)
  console.log(`${r.lines.toLocaleString()} named lines, ${r.positions.toLocaleString()} positions.`)
  for (const e of r.errors) console.warn(`  skipped: ${e}`)
} else if (command === 'puzzles') {
  const r = await importPuzzles(db, flags.file, ({ rows }) => progress(`${rows.toLocaleString()} puzzles`))
  console.log(`\n${r.puzzles.toLocaleString()} puzzles with ${r.themes} themes. Indexing them by opening and position:`)
  db.close()
  puzzleIndex()
  process.exit()
} else {
  const r = await importEvals(db, flags.file ?? EVALS_URL, {
    workDir: join(dirname(LICHESS_DB_PATH), 'evals-work'),
    limit,
    partial: 'partial' in flags,
    workers,
    onProgress: (stage, done) => progress(`${stage}: ${done.toLocaleString()} positions`)
  })
  console.log(`\n${r.positions.toLocaleString()} positions (${r.withTwoLines.toLocaleString()} with two ranked moves, ${r.skipped} unusable).`)
}
db.close()
