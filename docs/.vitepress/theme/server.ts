import { ref, watch, type Ref } from 'vue'
import { DEFAULT_BASE_URL } from '../data/endpoints'

const KEY = 'chess-audit-api-server'
let shared: Ref<string> | undefined

/** The API address the request panels use. Changing it on one page changes it on all of them. */
export function useServer(): Ref<string> {
  if (shared) return shared
  const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)
  const server = ref(saved ?? DEFAULT_BASE_URL)
  watch(server, (value) => {
    const clean = value.trim().replace(/\/+$/, '')
    if (clean !== value) server.value = clean
    else localStorage.setItem(KEY, clean)
  })
  shared = server
  return server
}

const KEY_KEY = 'chess-audit-api-key'
let sharedKey: Ref<string> | undefined

/** The API key the panels send, if any. Kept for this browser session only. */
export function useApiKey(): Ref<string> {
  if (sharedKey) return sharedKey
  const key = ref(typeof window === 'undefined' ? '' : (window.sessionStorage.getItem(KEY_KEY) ?? ''))
  watch(key, (value) => {
    const clean = value.trim()
    if (clean !== value) key.value = clean
    else if (clean) sessionStorage.setItem(KEY_KEY, clean)
    else sessionStorage.removeItem(KEY_KEY)
  })
  sharedKey = key
  return key
}
