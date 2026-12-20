/** Writes docs/public/openapi.json from the endpoint catalogue and the response types. Run after changing either. */
import { writeFileSync } from 'node:fs'
import { buildOpenApi } from '../src/api/openapi.ts'
import { VERSION } from '../src/config.ts'

writeFileSync('docs/public/openapi.json', JSON.stringify(buildOpenApi(VERSION), null, 2) + '\n')
console.log('Wrote docs/public/openapi.json')
