/**
 * The Lichess evaluation database (CC0, https://database.lichess.org/#evals): about 419M
 * positions analysed by Stockfish in users' browsers, typically far deeper than our 50k nodes
 * (median depth ~27, ~12M nodes).
 *
 * File format, one JSON object per line: {fen (4 fields), evals: [{knodes, depth, pvs: [{cp|mate,
 * line}]}]}. Checked on a 2.6M-position sample (2026-12-18):
 *   - scores are from White's point of view (every checked forced-mate line agreed), so they are
 *     flipped here to the side to move's view, like our own evaluations;
 *   - moves are UCI_Chess960, castling written king-takes-rook (e1h1), converted here to e1g1.
 *
 * Stored compactly in evals (~55 bytes a position): the key is the first 8 bytes of the
 * SHA-1 of the fen_key (a collision among 419M positions has odds of about 1 in 200), the
 * deepest eval (score, best line), and the deepest eval with 2+ lines (best and second score),
 * which is what "only move" needs.
 *
 * Read through src/engine/evaluations.ts.
 */
import { createReadStream, createWriteStream, mkdirSync, readFileSync, rmSync, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { prepared, transaction, type Db } from '../db.ts'
import { positionKey } from '../engine/replay.ts'
import { EVALS_TABLE } from './db.ts'
import { lichessUserAgent } from './http.ts'
import { decompressZstd } from './zstd.ts'
import type { WorkerReply } from './evalWorker.ts'

export const EVALS_URL = 'https://database.lichess.org/lichess_db_eval.jsonl.zst'
/** Moves of the best line kept (enough to show the idea, like our 12-move lines). */
const PV_MOVES = 8

export const evalKey = positionKey

// ---------- Moves ----------

const FILES = 'abcdefgh'
const sq = (s: string) => FILES.indexOf(s[0]) + 8 * (Number(s[1]) - 1)
const name = (i: number) => FILES[i % 8] + String(Math.floor(i / 8) + 1)
const PROMO = ['', 'n', 'b', 'r', 'q']

/** A UCI move in 16 bits: from (6), to (6), promotion (3). */
export function packMove(uci: string): number {
  return sq(uci.slice(0, 2)) | (sq(uci.slice(2, 4)) << 6) | (Math.max(0, PROMO.indexOf(uci[4] ?? '')) << 12)
}
export function unpackMove(m: number): string {
  return name(m & 63) + name((m >> 6) & 63) + PROMO[(m >> 12) & 7]
}

/** The board of a FEN as 64 piece letters (a1 = 0), '' for empty. */
function boardOf(fen: string): string[] {
  const board: string[] = Array(64).fill('')
  fen.split(' ')[0].split('/').forEach((rank, r) => {
    let file = 0
    for (const c of rank) {
      if (c >= '1' && c <= '8') file += Number(c)
      else board[(7 - r) * 8 + file++] = c
    }
  })
  return board
}

const isWhite = (p: string) => p !== '' && p === p.toUpperCase()

/**
 * Convert a Chess960-style line to standard UCI, following the moves on a simple board: a king
 * moving onto its own rook is castling (e1h1 → e1g1, e1a1 → e1c1). Stops at a move that doesn't fit.
 */
export function standardLine(fen: string, line: string[]): string[] {
  const b = boardOf(fen)
  const out: string[] = []
  for (const uci of line) {
    if (!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(uci)) break
    const from = sq(uci.slice(0, 2)), to = sq(uci.slice(2, 4))
    const piece = b[from]
    if (!piece) break
    const king = piece.toLowerCase() === 'k'
    const castlingOntoRook = king && b[to] !== '' && b[to].toLowerCase() === 'r' && isWhite(b[to]) === isWhite(piece)
    const castlingTwoSquares = king && Math.abs(to - from) === 2 && Math.floor(to / 8) === Math.floor(from / 8)
    if (castlingOntoRook || castlingTwoSquares) {
      const rank = Math.floor(from / 8) * 8
      const kingside = to % 8 > from % 8
      const rookFrom = castlingOntoRook ? to : rank + (kingside ? 7 : 0)
      const kingTo = rank + (kingside ? 6 : 2)
      const rookTo = rank + (kingside ? 5 : 3)
      const rook = b[rookFrom]
      b[from] = ''; b[rookFrom] = ''
      b[kingTo] = piece; b[rookTo] = rook
      out.push(name(from) + name(kingTo))
      continue
    }
    // En passant: a pawn moving diagonally onto an empty square takes the pawn beside it.
    if (piece.toLowerCase() === 'p' && from % 8 !== to % 8 && b[to] === '') b[Math.floor(from / 8) * 8 + (to % 8)] = ''
    b[to] = uci[4] ? (isWhite(piece) ? uci[4].toUpperCase() : uci[4]) : piece
    b[from] = ''
    out.push(uci)
  }
  return out
}

// ---------- Parsing ----------

interface RawPv { cp?: number; mate?: number; line: string }
interface RawEval { knodes: number; depth: number; pvs: RawPv[] }

export interface Score { cp: number | null; mate: number | null }

export interface LichessEval {
  depth: number
  knodes: number
  /** Side to move's view. */
  score: Score
  /** Best line, standard UCI, up to 8 moves. */
  pv: string[]
  /** The deepest eval that ranked 2+ moves, if any: its best and second-best moves and scores. */
  two: { depth: number; knodes: number; best: Score & { uci: string }; second: Score & { uci: string } } | null
}

/** One line of the file, as stored. Null for lines without a usable eval. */
export function parseEvalLine(line: string): { fenKey: string; eval: LichessEval } | null {
  let row: { fen: string; evals: RawEval[] }
  try { row = JSON.parse(line) } catch { return null }
  const evals = (row.evals ?? []).filter((e) => e.pvs?.length && e.pvs[0].line)
  if (!row.fen || evals.length === 0) return null
  const sign = row.fen.split(' ')[1] === 'b' ? -1 : 1
  const score = (p: RawPv): Score => ({
    cp: p.cp === undefined ? null : sign * p.cp,
    mate: p.mate === undefined ? null : sign * p.mate
  })
  const deeper = (a: RawEval, b: RawEval) => (b.depth > a.depth || (b.depth === a.depth && b.knodes > a.knodes) ? b : a)
  const deepest = evals.reduce(deeper)
  const twos = evals.filter((e) => e.pvs.length >= 2 && e.pvs[1].line)
  const two = twos.length ? twos.reduce(deeper) : null
  const pv = standardLine(row.fen, deepest.pvs[0].line.split(' ').slice(0, PV_MOVES))
  if (pv.length === 0) return null
  let twoOut: LichessEval['two'] = null
  if (two) {
    const best = standardLine(row.fen, [two.pvs[0].line.split(' ')[0]])[0]
    const second = standardLine(row.fen, [two.pvs[1].line.split(' ')[0]])[0]
    if (best && second) twoOut = { depth: two.depth, knodes: two.knodes, best: { ...score(two.pvs[0]), uci: best }, second: { ...score(two.pvs[1]), uci: second } }
  }
  return { fenKey: row.fen, eval: { depth: deepest.depth, knodes: deepest.knodes, score: score(deepest.pvs[0]), pv, two: twoOut } }
}

// ---------- Binary records (for the bucket sort) ----------

export const RECORD = 64
const NONE = -2147483648 // "null" in i32 fields

export function encodeEval(key: bigint, e: LichessEval, buf: Buffer, at: number): void {
  const i32 = (o: number, v: number | null) => buf.writeInt32LE(v === null ? NONE : v, at + o)
  buf.writeBigInt64LE(key, at)
  buf.writeUInt8(Math.min(255, e.depth), at + 8)
  buf.writeUInt8(e.two ? Math.min(254, e.two.depth) : 255, at + 9)
  buf.writeUInt8(e.pv.length, at + 10)
  buf.writeUInt32LE(Math.min(0xffffffff, e.knodes), at + 12)
  i32(16, e.score.cp); i32(20, e.score.mate)
  buf.writeUInt32LE(e.two ? Math.min(0xffffffff, e.two.knodes) : 0, at + 24)
  i32(28, e.two?.best.cp ?? null); i32(32, e.two?.best.mate ?? null)
  i32(36, e.two?.second.cp ?? null); i32(40, e.two?.second.mate ?? null)
  buf.writeUInt16LE(e.two ? packMove(e.two.best.uci) : 0, at + 44)
  buf.writeUInt16LE(e.two ? packMove(e.two.second.uci) : 0, at + 46)
  e.pv.forEach((m, i) => buf.writeUInt16LE(packMove(m), at + 48 + 2 * i))
}

/** Bucket by the key's top byte, ordered as signed integers, so buckets come out in key order. */
export const bucketOf = (buf: Buffer, at: number) => buf.readUInt8(at + 7) ^ 0x80

export interface EvalImportOptions {
  /** Folder for the temporary bucket files (about 64 bytes a position). */
  workDir: string
  /** Stop after this many positions (for a trial run). */
  limit?: number
  /** Tolerate a truncated last frame (a partial download used as a sample). */
  partial?: boolean
  /** Parsing threads. Default: the logical cores less 2, at most 12. */
  workers?: number
  onProgress?: (stage: string, done: number) => void
}

/**
 * Replace evals with the given file (path or URL). Two passes so the 419M rows go into
 * the table in key order (random-order inserts into a table this size are far slower):
 * 1. stream the file, parsing on worker threads, writing fixed-size records into 256 bucket files by key;
 * 2. sort each bucket in memory and append it to the table.
 */
export async function importEvals(db: Db, source: string, options: EvalImportOptions): Promise<{ positions: number; withTwoLines: number; skipped: number }> {
  rmSync(options.workDir, { recursive: true, force: true })
  mkdirSync(options.workDir, { recursive: true })
  const bucketPath = (b: number) => join(options.workDir, `bucket-${String(b).padStart(3, '0')}.bin`)

  // ---- Pass 1: parse and bucket ----
  let input: Readable
  if (/^https?:/.test(source)) {
    const res = await fetch(source, { headers: { 'User-Agent': lichessUserAgent() } })
    if (!res.ok || !res.body) throw new Error(`${source}: HTTP ${res.status}`)
    input = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
  } else {
    input = createReadStream(source)
  }
  const streams: WriteStream[] = Array.from({ length: 256 }, (_, b) => createWriteStream(bucketPath(b)))
  let positions = 0, withTwoLines = 0, skipped = 0

  // The main thread decompresses and cuts the text at line ends; workers parse and encode.
  const count = options.workers ?? Math.max(1, Math.min(12, availableParallelism() - 2))
  const workers = Array.from({ length: count }, () => new Worker(new URL('./evalWorker.ts', import.meta.url)))
  const idle = [...workers]
  const waiting: (() => void)[] = []
  const pending = new Set<Promise<void>>()
  let nextId = 0
  const failure: { error: unknown } = { error: null }
  /** Remember what went wrong, and wake whatever waits for a worker that may never come back. */
  const fail = (error: unknown) => {
    failure.error ??= error
    for (const wake of waiting.splice(0)) wake()
  }
  for (const s of streams) s.on('error', fail)
  const send = async (text: Buffer) => {
    while (!idle.length && !failure.error) await new Promise<void>((resolve) => waiting.push(resolve))
    if (failure.error) throw failure.error
    const worker = idle.pop()!
    const id = nextId++
    const done = new Promise<void>((resolve) => {
      const onError = (error: unknown) => { fail(error); resolve() }
      worker.once('error', onError)
      worker.once('message', async (reply: WorkerReply) => {
        worker.off('error', onError)
        try {
          for (let b = 0; b < 256; b++) {
            const chunk = reply.buckets[b]
            if (chunk && !streams[b].write(Buffer.from(chunk))) await once(streams[b], 'drain')
          }
          positions += reply.positions
          withTwoLines += reply.withTwoLines
          skipped += reply.skipped
          options.onProgress?.('reading', positions)
        } catch (error) {
          fail(error)
        }
        idle.push(worker)
        waiting.shift()?.()
        resolve()
      })
    })
    pending.add(done)
    done.then(() => pending.delete(done))
    const copy = new Uint8Array(text) // a copy the worker can own
    worker.postMessage({ id, text: copy.buffer }, [copy.buffer])
  }

  try {
    let carry = Buffer.alloc(0)
    for await (const chunk of decompressZstd(input)) {
      if (failure.error) throw failure.error
      const text = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const end = text.lastIndexOf(0x0a) + 1 // cut after the last whole line
      carry = Buffer.from(text.subarray(end))
      if (end > 0) await send(text.subarray(0, end))
      if (options.limit && positions >= options.limit) break
    }
    if (carry.length) await send(carry)
  } catch (error) {
    if (!(options.partial && /Truncated/.test(String(error)))) {
      await Promise.all(pending)
      await Promise.all(workers.map((w) => w.terminate()))
      throw error
    }
  }
  await Promise.all(pending)
  await Promise.all(workers.map((w) => w.terminate()))
  if (failure.error) throw failure.error
  await Promise.all(streams.map((s) => new Promise((resolve) => s.end(resolve))))
  if (failure.error) throw failure.error

  // ---- Pass 2: sort each bucket, append in key order ----
  // Not imported until the end: a failure from here on leaves only part of the table.
  db.exec("DELETE FROM meta WHERE key = 'evals'")
  db.exec('DROP TABLE IF EXISTS evals')
  db.exec(EVALS_TABLE)
  db.exec('PRAGMA cache_size = -512000; PRAGMA synchronous = OFF;')
  const ins = db.prepare('INSERT OR IGNORE INTO evals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  ins.setReadBigInts(true) // the rowid returned by run() is a 64-bit key
  let written = 0
  for (let b = 0; b < 256; b++) {
    const buf = readFileSync(bucketPath(b))
    const n = buf.length / RECORD
    const keys = new BigInt64Array(n)
    for (let i = 0; i < n; i++) keys[i] = buf.readBigInt64LE(i * RECORD)
    const order = Uint32Array.from({ length: n }, (_, i) => i).sort((x, y) => (keys[x] < keys[y] ? -1 : keys[x] > keys[y] ? 1 : 0))
    const val = (at: number) => { const v = buf.readInt32LE(at); return v === NONE ? null : v }
    transaction(db, () => {
      for (const i of order) {
        const at = i * RECORD
        const gapDepth = buf.readUInt8(at + 9)
        const has2 = gapDepth !== 255
        ins.run(
          keys[i], buf.readUInt8(at + 8), buf.readUInt32LE(at + 12), val(at + 16), val(at + 20),
          buf.subarray(at + 48, at + 48 + 2 * buf.readUInt8(at + 10)),
          has2 ? gapDepth : null, has2 ? buf.readUInt32LE(at + 24) : null,
          has2 ? val(at + 28) : null, has2 ? val(at + 32) : null, has2 ? buf.readUInt16LE(at + 44) : null,
          has2 ? val(at + 36) : null, has2 ? val(at + 40) : null, has2 ? buf.readUInt16LE(at + 46) : null
        )
      }
    })
    rmSync(bucketPath(b))
    written += n
    options.onProgress?.('writing', written)
  }
  db.exec('PRAGMA synchronous = FULL;')
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('evals', ?)").run(JSON.stringify({
    source: /^https?:/.test(source) ? source : EVALS_URL, positions, withTwoLines, skipped, partial: !!options.partial || !!options.limit, importedAt: Date.now()
  }))
  rmSync(options.workDir, { recursive: true, force: true })
  return { positions, withTwoLines, skipped }
}


// ---------- Lookups ----------

/** Every column but the 64-bit key, which doesn't fit a JavaScript number. */
const SELECT_EVAL = 'SELECT depth, knodes, cp, mate, pv, two_depth, two_knodes, cp1, mate1, best1, cp2, mate2, second FROM evals WHERE key = ?'

export function lookupEval(db: Db, fenKey: string): LichessEval | null {
  return lookupEvalByKey(db, evalKey(fenKey))
}

export function lookupEvalByKey(db: Db, key: bigint): LichessEval | null {
  return readRow(prepared(db, SELECT_EVAL).get(key))
}

function readRow(r: Record<string, unknown> | undefined): LichessEval | null {
  if (!r) return null
  const pvBuf = Buffer.from(r.pv as Uint8Array)
  const pv = Array.from({ length: pvBuf.length / 2 }, (_, i) => unpackMove(pvBuf.readUInt16LE(2 * i)))
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return {
    depth: Number(r.depth),
    knodes: Number(r.knodes),
    score: { cp: num(r.cp), mate: num(r.mate) },
    pv,
    two: r.two_depth === null ? null : {
      depth: Number(r.two_depth),
      knodes: Number(r.two_knodes),
      best: { cp: num(r.cp1), mate: num(r.mate1), uci: unpackMove(Number(r.best1)) },
      second: { cp: num(r.cp2), mate: num(r.mate2), uci: unpackMove(Number(r.second)) }
    }
  }
}
