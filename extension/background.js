import { normalizeBackendUrl, parseGitHubReviewUrl } from './urlUtils.js'

const STORAGE_KEYS = {
  backendUrl: 'macr_backend_url',
  frontendUrl: 'macr_frontend_url',
  apiKey: 'macr_api_key',
  autoReview: 'macr_auto_review',
  lastReview: 'macr_last_review',
}

async function getConfig() {
  const saved = await chrome.storage.local.get(Object.values(STORAGE_KEYS))
  const backendOrigin = normalizeBackendUrl(saved[STORAGE_KEYS.backendUrl] || 'http://127.0.0.1:8000')
  const frontendOrigin = saved[STORAGE_KEYS.frontendUrl]
    ? normalizeBackendUrl(saved[STORAGE_KEYS.frontendUrl])
    : ''
  const apiKey = typeof saved[STORAGE_KEYS.apiKey] === 'string' ? saved[STORAGE_KEYS.apiKey].trim() : ''
  const autoReview = Boolean(saved[STORAGE_KEYS.autoReview]) // Off by default
  const lastReview = saved[STORAGE_KEYS.lastReview] || null
  return { backendOrigin, frontendOrigin, apiKey, autoReview, lastReview }
}

function badgeColor(score) {
  if (score >= 70) return '#e11d48'
  if (score >= 40) return '#ea580c'
  if (score > 0) return '#d97706'
  return '#059669'
}

async function setRiskBadge(tabId, score) {
  if (typeof tabId !== 'number') return
  const numeric = Math.max(0, Math.min(100, Math.round(Number(score) || 0)))
  await chrome.action.setBadgeText({ tabId, text: String(numeric) })
  await chrome.action.setBadgeBackgroundColor({ tabId, color: badgeColor(numeric) })
}

async function saveLastReview(review) {
  if (!review) return
  const openCount = Array.isArray(review.findings)
    ? review.findings.filter((f) => f.status === 'open').length
    : 0
  await chrome.storage.local.set({
    [STORAGE_KEYS.lastReview]: {
      review_id: review.review_id,
      title: review.title || 'Review',
      overall_risk_score: review.overall_risk_score,
      open_findings: openCount,
      total_findings: Array.isArray(review.findings) ? review.findings.length : 0,
      provider: review.provider || 'fake',
      review_status: review.review_status || 'new',
      created_at: review.created_at || '',
    },
  })
}

async function backendFetch(path, init = {}) {
  const { backendOrigin, apiKey } = await getConfig()
  if (!backendOrigin) {
    throw new Error('Backend URL is not configured or invalid. Open extension Options.')
  }
  const headers = { ...(init.headers || {}) }
  if (apiKey) {
    headers['X-API-Key'] = apiKey
  }
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  const resp = await fetch(`${backendOrigin}${path}`, { ...init, headers })
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`
    try {
      const payload = await resp.json()
      if (payload?.detail) {
        detail = typeof payload.detail === 'string' ? payload.detail : JSON.stringify(payload.detail)
      }
    } catch {
      // Keep status fallback.
    }
    throw new Error(detail)
  }
  return { data: await resp.json(), backendOrigin }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = message?.tabId ?? sender?.tab?.id

  ;(async () => {
    try {
      if (message?.type === 'GET_CONFIG') {
        const cfg = await getConfig()
        sendResponse({
          ok: true,
          backendOrigin: cfg.backendOrigin,
          frontendOrigin: cfg.frontendOrigin,
          hasKey: Boolean(cfg.apiKey),
          autoReview: cfg.autoReview,
          lastReview: cfg.lastReview,
        })
        return
      }

      if (message?.type === 'HEALTH_CHECK') {
        const { data, backendOrigin } = await backendFetch('/api/v1/health')
        sendResponse({ ok: true, data, backendOrigin })
        return
      }

      if (message?.type === 'REVIEW_PR' || message?.type === 'REVIEW_URL') {
        const targetUrl = parseGitHubReviewUrl(message.url || sender?.tab?.url || '')
        if (!targetUrl) {
          throw new Error('Active page is not a valid https://github.com PR, commit, or compare URL.')
        }
        const { data, backendOrigin } = await backendFetch('/api/v1/review/github-url', {
          method: 'POST',
          body: JSON.stringify({
            url: targetUrl,
            force_re_review: Boolean(message.forceReReview),
          }),
        })
        await setRiskBadge(tabId, data.overall_risk_score)
        await saveLastReview(data)
        const cfg = await getConfig()
        sendResponse({ ok: true, review: data, backendOrigin, frontendOrigin: cfg.frontendOrigin })
        return
      }

      if (message?.type === 'UPDATE_FINDING') {
        const { findingId, status } = message
        if (!findingId || !['open', 'resolved', 'false_positive'].includes(status)) {
          throw new Error('Invalid finding status update request.')
        }
        const { data, backendOrigin } = await backendFetch(
          `/api/v1/findings/${encodeURIComponent(findingId)}/status`,
          {
            method: 'PATCH',
            body: JSON.stringify({ status }),
          },
        )
        await setRiskBadge(tabId, data.overall_risk_score)
        await saveLastReview(data)
        const cfg = await getConfig()
        sendResponse({ ok: true, review: data, backendOrigin, frontendOrigin: cfg.frontendOrigin })
        return
      }

      if (message?.type === 'LIST_REVIEWS') {
        const { data, backendOrigin } = await backendFetch('/api/v1/reviews?limit=20')
        const cfg = await getConfig()
        sendResponse({ ok: true, items: data.items || [], backendOrigin, frontendOrigin: cfg.frontendOrigin })
        return
      }

      if (message?.type === 'GET_REVIEW') {
        if (!message.reviewId) throw new Error('Missing reviewId')
        const { data, backendOrigin } = await backendFetch(
          `/api/v1/reviews/${encodeURIComponent(message.reviewId)}`,
        )
        await setRiskBadge(tabId, data.overall_risk_score)
        await saveLastReview(data)
        const cfg = await getConfig()
        sendResponse({ ok: true, review: data, backendOrigin, frontendOrigin: cfg.frontendOrigin })
        return
      }

      if (message?.type === 'OPEN_OPTIONS') {
        await chrome.runtime.openOptionsPage()
        sendResponse({ ok: true })
        return
      }

      sendResponse({ ok: false, error: 'Unknown message type' })
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Request failed',
      })
    }
  })()

  return true
})
