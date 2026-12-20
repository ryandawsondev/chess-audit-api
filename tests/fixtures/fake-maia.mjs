// Stands in for src/engine/maia2_server.py in tests: same protocol, fixed answers.
import { createInterface } from 'node:readline'

process.stdout.write(JSON.stringify({ ready: true }) + '\n')
for await (const line of createInterface({ input: process.stdin })) {
  const r = JSON.parse(line)
  const reply = r.fen.startsWith('8/')
    ? { id: r.id, error: 'no model for this' }
    : { id: r.id, moves: { d2d4: 0.3, e2e4: 0.6, e7e5: 0.1 }, white_score: 0.55, echo: r }
  process.stdout.write(JSON.stringify(reply) + '\n')
}
