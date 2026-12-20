/**
 * Worker thread for importEvals: parses a block of whole lines of the eval file and returns the
 * encoded records grouped by bucket. Parsing JSON is most of the import's time, so it runs on
 * several cores.
 */
import { parentPort } from 'node:worker_threads'
import { encodeEval, evalKey, parseEvalLine, RECORD, bucketOf } from './evals.ts'

export interface WorkerReply {
  id: number
  /** Records per bucket (256 entries), each a whole number of RECORD-byte records. */
  buckets: (ArrayBuffer | null)[]
  positions: number
  withTwoLines: number
  skipped: number
}

parentPort!.on('message', ({ id, text }: { id: number; text: ArrayBuffer }) => {
  const lines = Buffer.from(text).toString('utf8').split('\n')
  const out: Buffer[][] = Array.from({ length: 256 }, () => [])
  const scratch = Buffer.alloc(RECORD)
  let positions = 0, withTwoLines = 0, skipped = 0
  for (const line of lines) {
    if (!line) continue
    const parsed = parseEvalLine(line)
    if (!parsed) { skipped++; continue }
    encodeEval(evalKey(parsed.fenKey), parsed.eval, scratch, 0)
    out[bucketOf(scratch, 0)].push(Buffer.from(scratch))
    positions++
    if (parsed.eval.two) withTwoLines++
  }
  const buckets = out.map((list) => {
    if (!list.length) return null
    const joined = Buffer.concat(list)
    return joined.buffer.slice(joined.byteOffset, joined.byteOffset + joined.length) as ArrayBuffer
  })
  const reply: WorkerReply = { id, buckets, positions, withTwoLines, skipped }
  parentPort!.postMessage(reply, buckets.filter((b): b is ArrayBuffer => b !== null))
})
