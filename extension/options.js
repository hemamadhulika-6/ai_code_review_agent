import { normalizeBackendUrl } from './urlUtils.js'

const STORAGE_KEYS = {
  backendUrl: 'macr_backend_url',
  frontendUrl: 'macr_frontend_url',
  apiKey: 'macr_api_key',
  autoReview: 'macr_auto_review',
}

const form = document.getElementById('options-form')
const backendInput = document.getElementById('backend-url')
const frontendInput = document.getElementById('frontend-url')
const apiKeyInput = document.getElementById('api-key')
const autoReviewInput = document.getElementById('auto-review')
const testBtn = document.getElementById('test-btn')
const clearKeyBtn = document.getElementById('clear-key-btn')
const statusEl = document.getElementById('status')

function showStatus(message, kind = 'info') {
  statusEl.textContent = message
  statusEl.className = kind === 'ok' ? 'status ok' : kind === 'error' ? 'status error' : 'status'
}

async function ensureHostPermission(origin) {
  if (origin === 'http://127.0.0.1:8000' || origin === 'http://localhost:8000') {
    return true
  }
  const pattern = `${origin}/*`
  try {
    const already = await chrome.permissions.contains({ origins: [pattern] })
    if (already) return true
    return await chrome.permissions.request({ origins: [pattern] })
  } catch {
    return false
  }
}

async function load() {
  const saved = await chrome.storage.local.get(Object.values(STORAGE_KEYS))
  backendInput.value = saved[STORAGE_KEYS.backendUrl] || 'http://127.0.0.1:8000'
  frontendInput.value = saved[STORAGE_KEYS.frontendUrl] || 'http://127.0.0.1:5173'
  apiKeyInput.value = saved[STORAGE_KEYS.apiKey] || ''
  autoReviewInput.checked = Boolean(saved[STORAGE_KEYS.autoReview])
}

async function save(e) {
  e.preventDefault()
  const backendOrigin = normalizeBackendUrl(backendInput.value)
  if (!backendOrigin) {
    showStatus('Backend URL must be a valid http:// or https:// origin without credentials.', 'error')
    return
  }
  const frontendRaw = frontendInput.value.trim()
  const frontendOrigin = frontendRaw ? normalizeBackendUrl(frontendRaw) : ''
  if (frontendRaw && !frontendOrigin) {
    showStatus('Frontend URL must be a valid http:// or https:// origin.', 'error')
    return
  }

  const granted = await ensureHostPermission(backendOrigin)
  await chrome.storage.local.set({
    [STORAGE_KEYS.backendUrl]: backendOrigin,
    [STORAGE_KEYS.frontendUrl]: frontendOrigin || '',
    [STORAGE_KEYS.apiKey]: apiKeyInput.value.trim(),
    [STORAGE_KEYS.autoReview]: Boolean(autoReviewInput.checked),
  })
  backendInput.value = backendOrigin
  frontendInput.value = frontendOrigin || ''

  if (!granted) {
    showStatus(
      `Settings saved, but browser permission for ${backendOrigin}/* was not granted. Grant permission before reviewing PRs.`,
      'error',
    )
    return
  }
  showStatus(`Settings saved for ${backendOrigin}.`, 'ok')
}

async function testConnection() {
  showStatus('Checking backend /health...')
  const resp = await chrome.runtime.sendMessage({ type: 'HEALTH_CHECK' })
  if (!resp?.ok) {
    showStatus(`Connection failed: ${resp?.error || 'unknown error'}`, 'error')
    return
  }
  const d = resp.data
  const analyzers = [
    d.static_analyzers?.bandit ? 'bandit' : null,
    d.static_analyzers?.ruff ? 'ruff' : null,
  ]
    .filter(Boolean)
    .join(', ')
  showStatus(
    `Connected to ${resp.backendOrigin}\nProvider: ${d.llm_provider}\nAnalyzers: ${analyzers || 'none'}\nBanner: ${d.banner}`,
    'ok',
  )
}

form.addEventListener('submit', (e) => {
  void save(e)
})
testBtn.addEventListener('click', () => {
  void testConnection()
})
clearKeyBtn.addEventListener('click', async () => {
  apiKeyInput.value = ''
  await chrome.storage.local.set({ [STORAGE_KEYS.apiKey]: '' })
  showStatus('API key cleared from local extension storage.', 'ok')
})

void load()
