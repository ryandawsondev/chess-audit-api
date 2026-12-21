/** What every handler shares: the context, the request, and the ways to reply. */
import type { PubApiClient } from '../chesscom/client.ts'
import type { Db } from '../db.ts'
import type { Evaluator } from '../engine/evaluator.ts'
import type { Maia } from '../engine/maia.ts'

export interface AppContext {
  db: Db
  /** Hosts a job's callback may go to. Default: this computer. */
  callbackHosts?: readonly string[]
  /** For what is read from Chess.com as it is asked for. Null when the server can't reach it. */
  chesscom?: PubApiClient | null
  lichess: Db | null
  /** Null when Stockfish isn't installed. */
  evaluator: Evaluator | null
  /** Null when Maia-2 isn't set up. */
  maia?: Maia | null
  version: string
  chesscomContact: boolean
  lichessToken?: boolean
  keysRequired?: boolean
  /** The OpenAPI document, from docs/public/openapi.json. */
  openapi?: Record<string, unknown> | null
  /** Replaced in tests. */
  fetchImpl?: typeof fetch
}

export interface Request {
  /** Address the client used, for links. */
  base: string
  /** Path and query parameters that were given or have a default. */
  args: Record<string, string>
  /** The request body, for endpoints that take one. */
  body?: string
}

export class HttpError extends Error {
  readonly status: number
  readonly headers: Record<string, string>
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.headers = headers
  }
}

/** A reply that isn't a plain 200. */
export class Reply {
  readonly status: number
  readonly body: unknown
  readonly headers: Record<string, string>
  constructor(status: number, body: unknown, headers: Record<string, string> = {}) {
    this.status = status
    this.body = body
    this.headers = headers
  }
}

export const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'] as const

/** A long body sent as it is made, such as one JSON document per line. */
export class ByteStream {
  readonly headers: Record<string, string>
  readonly chunks: () => AsyncIterable<string>
  constructor(headers: Record<string, string>, chunks: () => AsyncIterable<string>) {
    this.headers = headers
    this.chunks = chunks
  }
}

/** Server-sent events. `run` sends events until it returns or the client goes away. */
export class EventStream {
  readonly run: (send: (event: string, data: unknown) => void, closed: () => boolean) => Promise<void>
  constructor(run: EventStream['run']) {
    this.run = run
  }
}

/** Nullable columns become optional fields: the server leaves undefined out of the JSON. */
export const opt = <T>(v: unknown): T | undefined => (v === null || v === undefined ? undefined : (v as T))
export const seconds = (ms: unknown): number | undefined => (typeof ms === 'number' ? Math.floor(ms / 1000) : undefined)
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export type Handler = (ctx: AppContext, req: Request) => object | Promise<object>
export type Row = Record<string, unknown>
