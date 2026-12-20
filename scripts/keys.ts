/**
 * API keys, for when REQUIRE_API_KEY=true. Keys are only shown once, when made.
 *
 *   npm run keys -- create <name> [--read-only]
 *   npm run keys -- list
 *   npm run keys -- revoke <id>
 */
import { createKey, listKeys, revokeKey } from '../src/api/auth.ts'
import { DB_PATH } from '../src/config.ts'
import { openDb } from '../src/db.ts'

const [command = 'list', ...rest] = process.argv.slice(2)
const words = rest.filter((a) => !a.startsWith('--'))
const db = openDb(DB_PATH)
const day = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '-')

if (command === 'create') {
  const name = words.join(' ').trim()
  if (!name) {
    console.error('Give the key a name, such as who it is for: npm run keys -- create "dashboard"')
    process.exit(1)
  }
  const { key, record } = createKey(db, name, !rest.includes('--read-only'))
  console.log(`Key ${record.id} for "${name}"${record.canWrite ? '' : ', read only'}:\n\n  ${key}\n\nIt isn't stored, so keep it now. Send it as "Authorization: Bearer <key>".`)
} else if (command === 'list') {
  const keys = listKeys(db)
  if (!keys.length) console.log('No keys yet. Make one with: npm run keys -- create <name>')
  for (const k of keys) {
    console.log(`${String(k.id).padStart(3)}  ${k.prefix}…  ${k.canWrite ? 'read and write' : 'read only    '}  made ${day(k.createdAt)}  last used ${day(k.lastUsedAt)}${k.revokedAt ? `  REVOKED ${day(k.revokedAt)}` : ''}  ${k.name}`)
  }
} else if (command === 'revoke') {
  const id = Number(words[0])
  if (!revokeKey(db, id)) {
    console.error(`There is no live key ${words[0]}.`)
    process.exit(1)
  }
  console.log(`Key ${id} revoked. It stops working at once.`)
} else {
  console.error(`Unknown command "${command}". Use create, list or revoke.`)
  process.exit(1)
}
db.close()
