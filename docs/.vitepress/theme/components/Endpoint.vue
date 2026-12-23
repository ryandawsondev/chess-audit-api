<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId } from 'vue'
import { getEndpoint, type Param } from '../../data/endpoints'
import { useApiKey, useServer } from '../server'

const props = defineProps<{ id: string }>()

// Long games and big lists can be large; rendering all of it would freeze the tab.
const MAX_CHARS = 20_000

const uid = useId()
const endpoint = getEndpoint(props.id)
const server = useServer()
const apiKey = useApiKey()
const all = [...endpoint.params, ...endpoint.query]
const values = reactive<Record<string, string>>(Object.fromEntries(all.map((p) => [p.name, p.example ?? ''])))
const requestBody = ref(endpoint.body?.example ?? '')
const streams = endpoint.format === 'Event stream'

const status = ref('')
const body = ref('')
const failed = ref(false)
const loading = ref(false)
const copied = ref('')
let controller: AbortController | undefined
let copyTimer: ReturnType<typeof setTimeout> | undefined

const pathParts = endpoint.path.split(/(\{[^}]+\})/).filter(Boolean)
const changes = endpoint.method !== 'GET'

function normalise(p: Param): string {
  const value = (values[p.name] ?? '').trim()
  if (p.transform === 'upper') return value.toUpperCase()
  if (p.transform === 'lower') return value.toLowerCase()
  return value
}

const url = computed(() => {
  const path = endpoint.params.reduce((s, p) => s.replace(`{${p.name}}`, () => encodeURIComponent(normalise(p))), endpoint.path)
  const query = new URLSearchParams(endpoint.query.filter((p) => normalise(p) !== '').map((p) => [p.name, normalise(p)]))
  return `${server.value}${path}${query.size ? `?${query}` : ''}`
})

const curl = computed(() => {
  const parts = ['curl']
  if (changes) parts.push(`-X ${endpoint.method}`)
  if (streams) parts.push('-N')
  if (apiKey.value) parts.push('-H "Authorization: Bearer $CHESS_API_KEY"')
  if (endpoint.body) parts.push('-H "Content-Type: text/plain" --data-binary @' + (props.id === 'analysis/start-games' ? 'games.txt' : 'positions.txt'))
  parts.push(`"${url.value}"`)
  return parts.join(' ')
})

async function send() {
  controller?.abort()
  const current = (controller = new AbortController())
  loading.value = true
  failed.value = false
  status.value = 'Sending…'
  body.value = ''
  const started = performance.now()
  try {
    const response = await fetch(url.value, {
      method: endpoint.method,
      signal: current.signal,
      headers: { ...(apiKey.value ? { Authorization: `Bearer ${apiKey.value}` } : {}), ...(endpoint.body ? { 'Content-Type': 'text/plain' } : {}) },
      body: endpoint.body ? requestBody.value : undefined
    })
    let text = ''
    if (streams && response.ok && response.body) {
      // Show each event as it comes, until the job finishes.
      status.value = `HTTP ${response.status}, following…`
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        text += value
        body.value = text.slice(-MAX_CHARS)
      }
    } else text = await response.text()
    const ms = Math.round(performance.now() - started)
    failed.value = !response.ok
    status.value = `HTTP ${response.status} in ${ms} ms, ${text.length.toLocaleString('en-GB')} characters`
    const pretty = streams ? text : prettify(text)
    body.value = pretty.length > MAX_CHARS ? `${pretty.slice(0, MAX_CHARS)}\n\n… cut off here. Open the URL to see everything.` : pretty
  } catch {
    if (current.signal.aborted) return
    failed.value = true
    status.value = `No response from ${server.value}. Start the API with npm start, or check the server address.`
  } finally {
    if (controller === current) loading.value = false
  }
}

function prettify(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

async function copy(kind: 'URL' | 'curl', text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = `${kind} copied`
  } catch {
    copied.value = 'Copying was blocked by the browser'
  }
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copied.value = ''), 2000)
}

const mounted = ref(false)
onMounted(() => (mounted.value = true))
onBeforeUnmount(() => {
  controller?.abort()
  clearTimeout(copyTimer)
})
</script>

<template>
  <div class="endpoint">
    <div class="path">
      <span class="method" :class="{ changes }">{{ endpoint.method }}</span>
      <code><template v-for="(part, i) in pathParts" :key="i"><span :class="{ param: part.startsWith('{') }">{{ part }}</span></template></code>
    </div>

    <dl>
      <div>
        <dt>Format</dt>
        <dd>{{ endpoint.format }}</dd>
      </div>
      <div>
        <dt>Changes data</dt>
        <dd>{{ changes ? (endpoint.method === 'POST' ? 'Yes: starts a job' : 'Yes') : 'No' }}</dd>
      </div>
    </dl>

    <form @submit.prevent="send">
      <div v-if="all.length" class="fields">
        <div v-for="p in all" :key="p.name" class="field">
          <label :for="`${uid}-${p.name}`"><code>{{ p.name }}</code><span v-if="endpoint.query.includes(p) && !p.required" class="optional">optional</span></label>
          <select v-if="p.oneOf" :id="`${uid}-${p.name}`" v-model="values[p.name]" :aria-describedby="`${uid}-${p.name}-hint`">
            <option v-if="!endpoint.params.includes(p)" value="">{{ p.default ? `Default (${p.default})` : 'Any' }}</option>
            <option v-for="o in p.oneOf" :key="o" :value="o">{{ o }}</option>
          </select>
          <input
            v-else
            :id="`${uid}-${p.name}`"
            v-model="values[p.name]"
            :pattern="p.pattern"
            :placeholder="p.default ? `Default: ${p.default}` : undefined"
            :title="p.description"
            :aria-describedby="`${uid}-${p.name}-hint`"
            :required="endpoint.params.includes(p) || p.required"
            :inputmode="p.range ? 'numeric' : undefined"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
          <small :id="`${uid}-${p.name}-hint`">{{ p.description }}<template v-if="p.range"> ({{ p.range[0] }}–{{ p.range[1] }})</template><template v-if="p.someOf">: {{ p.someOf.join(', ') }}</template></small>
        </div>
      </div>
      <div v-if="endpoint.body" class="field body">
        <label :for="`${uid}-body`">Body</label>
        <textarea :id="`${uid}-body`" v-model="requestBody" rows="4" required spellcheck="false" :aria-describedby="`${uid}-body-hint`"></textarea>
        <small :id="`${uid}-body-hint`">{{ endpoint.body.description }}</small>
      </div>
      <div class="connection">
        <div class="field">
          <label :for="`${uid}-server`">Server</label>
          <input :id="`${uid}-server`" v-model.lazy="server" type="url" required autocomplete="off" spellcheck="false" />
        </div>
        <div class="field">
          <label :for="`${uid}-key`">API key<span class="optional">if the server needs one</span></label>
          <input :id="`${uid}-key`" v-model.lazy="apiKey" type="password" autocomplete="off" spellcheck="false" />
        </div>
      </div>
      <div class="actions">
        <button type="submit" class="primary" :disabled="loading || !mounted">{{ changes ? `Send ${endpoint.method}` : 'Send request' }}</button>
        <button type="button" @click="copy('URL', url)">Copy URL</button>
        <button type="button" @click="copy('curl', curl)">Copy curl</button>
        <a v-if="!changes && !apiKey" :href="url" target="_blank" rel="noreferrer">Open in new tab</a>
        <span class="copied" role="status">{{ copied }}</span>
      </div>
    </form>

    <p class="status" :class="{ failed }" role="status">{{ status }}</p>
    <pre v-if="body" tabindex="0" aria-label="Response body"><code>{{ body }}</code></pre>
  </div>
</template>

<style scoped>
.endpoint {
  margin: 24px 0 32px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
}
.path {
  display: flex;
  gap: 12px;
  align-items: baseline;
  padding: 14px 16px;
  background: var(--vp-c-bg-soft);
}
.method {
  font: 500 13px var(--vp-font-family-mono);
  color: var(--vp-c-text-2);
}
.method.changes {
  color: var(--vp-c-warning-1);
}
.path code {
  padding: 0;
  background: none;
  color: var(--vp-c-text-1);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.param {
  color: var(--vp-c-brand-1);
  font-weight: 500;
}
dl {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 32px;
  margin: 0;
  padding: 14px 16px;
  font-size: 14px;
}
dt {
  color: var(--vp-c-text-2);
  font-weight: 400;
}
dd {
  margin: 0;
}
form {
  padding: 14px 16px;
  border-top: 1px solid var(--vp-c-divider);
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
  gap: 12px 16px;
  margin-bottom: 14px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field label {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 13px;
}
.field label code {
  padding: 0;
  background: none;
  font-size: 13px;
}
.optional {
  color: var(--vp-c-text-3);
  font-size: 12px;
}
.field input,
.field select,
.field textarea {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: var(--vp-c-bg);
  font: 14px var(--vp-font-family-mono);
}
.field select {
  appearance: auto;
}
.field input:user-invalid {
  border-color: var(--vp-c-danger-1);
}
.field small {
  color: var(--vp-c-text-2);
  font-size: 13px;
  line-height: 1.4;
}
.body {
  margin-bottom: 14px;
}
.field textarea {
  resize: vertical;
  font-size: 13px;
}
.connection {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 20rem));
  gap: 12px 16px;
  margin-bottom: 14px;
}
.connection label {
  color: var(--vp-c-text-2);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  font-size: 14px;
}
button {
  padding: 5px 12px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  font-weight: 500;
}
button:hover {
  border-color: var(--vp-c-brand-1);
}
button.primary {
  border-color: var(--vp-c-brand-3);
  background: var(--vp-c-brand-3);
  color: #fff;
}
button.primary:hover {
  background: var(--vp-c-brand-2);
}
button:disabled {
  opacity: 0.6;
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
pre:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 1px;
}
.copied {
  color: var(--vp-c-text-2);
}
.status {
  margin: 0;
  padding: 0 16px 14px;
  font-size: 14px;
  color: var(--vp-c-text-2);
}
.status:empty {
  display: none;
}
.status.failed {
  color: var(--vp-c-danger-1);
}
pre {
  max-height: 420px;
  margin: 0;
  padding: 14px 16px;
  overflow: auto;
  border-top: 1px solid var(--vp-c-divider);
  background: var(--vp-code-block-bg);
}
pre code {
  padding: 0;
  background: none;
  color: var(--vp-c-text-1);
  font-size: 13px;
  line-height: 1.55;
}
</style>
