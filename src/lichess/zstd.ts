/**
 * Decompressing Lichess's .zst downloads. They are written by pzstd: many independent zstd frames,
 * each preceded by a 12-byte "skippable" frame holding the compressed size of the frame after it.
 * Node's streaming decompressor stops at the first skippable frame ("Unknown frame descriptor"),
 * so frames are split out here and decompressed one at a time. Plain single-frame files fall
 * back to the streaming decompressor.
 */
import { pipeline, Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { promisify } from 'node:util'
import { createZstdDecompress, zstdDecompress } from 'node:zlib'

const decompressFrame = promisify(zstdDecompress)
const ZSTD_MAGIC = 0xfd2fb528
const isSkippable = (magic: number) => (magic & 0xfffffff0) >>> 0 === 0x184d2a50

/** Decompressed chunks of a pzstd (or plain zstd) byte stream. */
export async function* decompressZstd(input: AsyncIterable<Buffer | Uint8Array>): AsyncGenerator<Buffer> {
  const source = input[Symbol.asyncIterator]()
  let buf = Buffer.alloc(0)
  let ended = false
  /** Read until at least n bytes are buffered (or the input ends). */
  const fill = async (n: number) => {
    while (buf.length < n && !ended) {
      const next = await source.next()
      if (next.done) ended = true
      else buf = buf.length ? Buffer.concat([buf, Buffer.from(next.value)]) : Buffer.from(next.value)
    }
    return buf.length >= n
  }
  let nextFrameSize: number | null = null

  while (await fill(4)) {
    const magic = buf.readUInt32LE(0)
    if (isSkippable(magic)) {
      if (!(await fill(8))) throw new Error('Truncated zstd skippable frame')
      const size = buf.readUInt32LE(4)
      if (!(await fill(8 + size))) throw new Error('Truncated zstd skippable frame')
      // pzstd's 4-byte payload is the size of the next compressed frame.
      nextFrameSize = size === 4 ? buf.readUInt32LE(8) : null
      buf = buf.subarray(8 + size)
      continue
    }
    if (magic === ZSTD_MAGIC && nextFrameSize !== null) {
      const size = nextFrameSize
      nextFrameSize = null
      if (!(await fill(size))) throw new Error('Truncated zstd frame')
      const frame = buf.subarray(0, size)
      buf = buf.subarray(size)
      yield await decompressFrame(frame)
      continue
    }
    // A frame of unknown length: stream the rest through the ordinary decompressor.
    const rest = buf
    const tail = (async function* () {
      yield rest
      for (let next = await source.next(); !next.done; next = await source.next()) yield Buffer.from(next.value)
    })()
    // pipeline, unlike pipe, passes on a download that fails. The loop throws the error, so nothing else to do.
    for await (const chunk of pipeline(Readable.from(tail), createZstdDecompress(), () => {})) yield chunk as Buffer
    return
  }
}

/** Lines of text from a .zst byte stream. */
export async function* zstdLines(input: AsyncIterable<Buffer | Uint8Array>): AsyncGenerator<string> {
  let carry = ''
  const decoder = new StringDecoder('utf8') // a character can be split across chunks
  for await (const chunk of decompressZstd(input)) {
    const text = carry + decoder.write(chunk)
    const lines = text.split('\n')
    carry = lines.pop() ?? ''
    for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line
  }
  carry += decoder.end()
  if (carry) yield carry
}
