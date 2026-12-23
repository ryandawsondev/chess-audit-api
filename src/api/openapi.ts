/**
 * The OpenAPI 3.1 description, built from the endpoint catalogue and the response types file.
 * `npm run openapi` writes it to docs/public/openapi.json, which the server serves. A test checks
 * the file is up to date. Needs TypeScript, a development dependency, so the server never runs this.
 */
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { endpoints, groups, type Endpoint, type Param } from './endpoints.ts'

type Schema = Record<string, unknown>

function docOf(node: ts.Node): string | undefined {
  const docs = (node as { jsDoc?: ts.JSDoc[] }).jsDoc
  const text = docs?.map((d) => ts.getTextOfJSDocComment(d.comment)).filter(Boolean).join('\n')
  return text ? text.replace(/\s*\n\s*/g, ' ').trim() : undefined
}

const withDoc = (schema: Schema, node: ts.Node): Schema => {
  const description = docOf(node)
  return description ? { ...schema, description } : schema
}

/** JSON Schemas for the types in a TypeScript file, from its syntax alone. */
export function schemasFrom(source: string): Record<string, Schema> {
  const file = ts.createSourceFile('types.ts', source, ts.ScriptTarget.Latest, true)
  const names = new Set<string>()
  file.forEachChild((n) => { if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) names.add(n.name.text) })

  const members = (list: readonly ts.TypeElement[]): Schema => {
    const properties: Record<string, Schema> = {}
    const required: string[] = []
    for (const m of list) {
      if (!ts.isPropertySignature(m) || !m.type) continue
      const name = ts.isStringLiteral(m.name) ? m.name.text : m.name.getText(file)
      properties[name] = withDoc(convert(m.type), m)
      if (!m.questionToken) required.push(name)
    }
    // Left open: a closed object would reject the fields of the interfaces that extend it.
    return { type: 'object', properties, ...(required.length ? { required } : {}) }
  }

  function convert(t: ts.TypeNode): Schema {
    switch (t.kind) {
      case ts.SyntaxKind.StringKeyword: return { type: 'string' }
      case ts.SyntaxKind.NumberKeyword: return { type: 'number' }
      case ts.SyntaxKind.BooleanKeyword: return { type: 'boolean' }
      case ts.SyntaxKind.UnknownKeyword: return {}
    }
    if (ts.isParenthesizedTypeNode(t)) return convert(t.type)
    if (ts.isLiteralTypeNode(t)) {
      if (t.literal.kind === ts.SyntaxKind.NullKeyword) return { type: 'null' }
      if (ts.isStringLiteral(t.literal)) return { const: t.literal.text }
      if (ts.isNumericLiteral(t.literal)) return { const: Number(t.literal.text) }
    }
    if (ts.isUnionTypeNode(t)) {
      const parts = t.types.map(convert)
      return parts.every((p) => 'const' in p) ? { enum: parts.map((p) => p.const) } : { anyOf: parts }
    }
    if (ts.isIntersectionTypeNode(t)) return { allOf: t.types.map(convert) }
    if (ts.isArrayTypeNode(t)) return { type: 'array', items: convert(t.elementType) }
    if (ts.isTupleTypeNode(t)) {
      const items = t.elements.map((e) => (ts.isNamedTupleMember(e) ? { ...convert(e.type), title: e.name.text } : convert(e)))
      return { type: 'array', prefixItems: items, minItems: items.length, maxItems: items.length }
    }
    if (ts.isTypeLiteralNode(t)) return members(t.members)
    if (ts.isTypeReferenceNode(t)) {
      const name = t.typeName.getText(file)
      const args = t.typeArguments ?? []
      if (name === 'Record') return { type: 'object', additionalProperties: convert(args[1]) }
      if (name === 'Partial') return convert(args[0])
      if (names.has(name)) return { $ref: `#/components/schemas/${name}` }
    }
    throw new Error(`Can't describe the type ${t.getText(file)}`)
  }

  const schemas: Record<string, Schema> = {}
  file.forEachChild((n) => {
    if (ts.isInterfaceDeclaration(n)) {
      const own = members(n.members)
      const bases = n.heritageClauses?.flatMap((h) => h.types.map((b) => ({ $ref: `#/components/schemas/${b.expression.getText(file)}` }))) ?? []
      schemas[n.name.text] = withDoc(bases.length ? { allOf: [...bases, own] } : own, n)
    } else if (ts.isTypeAliasDeclaration(n)) {
      schemas[n.name.text] = withDoc(convert(n.type), n)
    }
  })
  return JSON.parse(JSON.stringify(schemas))
}

function paramSchema(p: Param): Schema {
  if (p.range) return { type: 'integer', minimum: p.range[0], maximum: p.range[1], ...(p.default ? { default: Number(p.default) } : {}) }
  return {
    type: 'string',
    ...(p.oneOf ? { enum: [...p.oneOf] } : {}),
    ...(p.someOf ? { pattern: `^(${p.someOf.join('|')})(,(${p.someOf.join('|')}))*$` } : {}),
    ...(p.pattern ? { pattern: `^(?:${p.pattern})$` } : {}),
    ...(p.default ? { default: p.default } : {})
  }
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

function content(e: Endpoint): Schema {
  if (e.format === 'PGN') return { 'application/x-chess-pgn': { schema: { type: 'string' } } }
  if (e.format === 'PGN, CSV or NDJSON') return { 'application/x-chess-pgn': { schema: { type: 'string' } }, 'text/csv': { schema: { type: 'string' } }, 'application/x-ndjson': { schema: { type: 'string', description: 'One GameSummary as JSON on each line.' } } }
  if (e.format === 'Event stream') return { 'text/event-stream': { schema: { type: 'string', description: `Events named \`job\`, each with a ${e.response} as JSON, and \`ping\` to keep the connection open. The stream ends when the job finishes.` } } }
  if (e.format === 'NDJSON') return { 'application/x-ndjson': { schema: { type: 'string', description: `One ${e.response} as JSON on each line.` } } }
  return { 'application/json': { schema: ref(e.response) } }
}

export function buildOpenApi(version: string, typesSource = readFileSync(new URL('../../docs/public/chess-audit-api-types.ts', import.meta.url), 'utf8')): Schema {
  const paths: Record<string, Record<string, Schema>> = {}
  for (const e of endpoints) {
    const ok = e.method === 'POST' ? '202' : '200'
    paths[e.path] ??= {}
    paths[e.path][e.method.toLowerCase()] = {
      operationId: e.id.replace('/', '_').replace(/-/g, '_'),
      summary: e.title,
      description: `${e.summary}.`,
      tags: [groups.find((g) => g.id === e.group)!.title],
      parameters: [
        ...e.params.map((p) => ({ name: p.name, in: 'path', required: true, description: p.description, schema: paramSchema(p) })),
        ...e.query.map((p) => ({ name: p.name, in: 'query', required: p.required === true, description: p.description, schema: paramSchema(p) }))
      ],
      ...(e.body ? { requestBody: { required: true, description: e.body.description, content: { 'text/plain': { schema: { type: 'string', maxLength: e.body.maxBytes }, example: e.body.example } } } } : {}),
      responses: {
        [ok]: { description: e.method === 'POST' ? 'The job, new or already under way. Its address is in Location.' : 'OK', content: content(e) },
        ...(e.method === 'GET' ? { 304: { description: 'Not modified since the ETag sent in If-None-Match.' } } : {}),
        default: { description: 'An error.', content: { 'application/json': { schema: ref('ApiError') } } }
      }
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'chess-audit-api',
      version,
      description: 'Chess.com and Lichess games, engine analysis and Lichess data. Evaluations are given as the engines produced them, with no judgement of the moves.',
      license: { name: 'Data: see /sources in the docs' }
    },
    servers: [{ url: 'http://127.0.0.1:3200' }],
    tags: groups.map((g) => ({ name: g.title })),
    security: [{}, { bearerAuth: [] }],
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'Needed when the server sets REQUIRE_API_KEY. Make keys with `npm run keys`.' } },
      schemas: schemasFrom(typesSource)
    }
  }
}
