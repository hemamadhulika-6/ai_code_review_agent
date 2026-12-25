import { buildReviewUrl, parseGitHubReviewUrl } from './urlUtils.js'

const prUrlEl = document.getElementById('pr-url')
const healthInfoEl = document.getElementById('health-info')
const lastReviewCard = document.getElementById('last-review-card')
const lastReviewInfoEl = document.getElementById('last-review-info')
const reviewBtn = document.getElementById('review-btn')
const optionsBtn = document.getElementById('options-btn')
const tabReview = document.getElementById('tab-review')
const tabHistory = document.getElementById('tab-history')
const viewReview = document.getElementById('view-review')
const statusEl = document.getElementById('status')
const resultEl = document.getElementById('result')

let activeTabId = null
let activePrUrl = null
let currentReview = null

function showStatus(message, isError = false) {
  statusEl.textContent = message
  statusEl.className = isError ? 'status error' : 'status'
}

function hideStatus() {
  statusEl.className = 'status hidden'
}

function clearResult() {
  while (resultEl.firstChild) {
    resultEl.removeChild(resultEl.firstChild)
  }
  resultEl.classList.add('hidden')
}

function renderReview(review, backendOrigin, frontendOrigin) {
  currentReview = review
  clearResult()
  const card = document.createElement('div')
  card.className = 'card'

  const header = document.createElement('div')
  header.className = 'summary-row'

  const title = document.createElement('strong')
  title.textContent = review.title || 'PR Review'
  header.appendChild(title)

  const badge = document.createElement('span')
  badge.className = 'risk-badge'
  badge.textContent = `Risk ${review.overall_risk_score}/100`
  header.appendChild(badge)
  card.appendChild(header)

  const summary = document.createElement('div')
  summary.className = 'muted small'
  summary.textContent = review.summary || ''
  card.appendChild(summary)

  const findings = Array.isArray(review.findings) ? review.findings : []
  for (const f of findings.slice(0, 12)) {
    const item = document.createElement('div')
    item.className = f.status === 'open' ? 'finding' : 'finding resolved'

    const fTitle = document.createElement('div')
    fTitle.className = 'finding-title'
    fTitle.textContent = `[${f.severity}] ${f.title}`
    item.appendChild(fTitle)

    const fMeta = document.createElement('div')
    fMeta.className = 'finding-meta mono'
    fMeta.textContent = `${f.file_path}:${f.line_start} • ${f.agent} • ${f.confidence}% • ${f.status.replace('_', ' ')}`
    item.appendChild(fMeta)

    if (f.suggested_fix) {
      const fix = document.createElement('pre')
      fix.className = 'finding-fix mono'
      fix.textContent = f.suggested_fix
      item.appendChild(fix)
    }

    const actions = document.createElement('div')
    actions.className = 'f-actions'
    if (f.status !== 'resolved') {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'mini-btn resolve'
      b.textContent = 'Resolve'
      b.addEventListener('click', () => void updateStatus(f.id, 'resolved'))
      actions.appendChild(b)
    }
    if (f.status !== 'false_positive') {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'mini-btn'
      b.textContent = 'False Positive'
      b.addEventListener('click', () => void updateStatus(f.id, 'false_positive'))
      actions.appendChild(b)
    }
    if (f.status !== 'open') {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'mini-btn'
      b.textContent = 'Reopen'
      b.addEventListener('click', () => void updateStatus(f.id, 'open'))
      actions.appendChild(b)
    }
    item.appendChild(actions)
    card.appendChild(item)
  }

  const fullUrl = buildReviewUrl(backendOrigin, review.review_id, frontendOrigin)
  if (fullUrl) {
    const link = document.createElement('a')
    link.className = 'full-link'
    link.href = fullUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = 'Open Full Review in Dashboard →'
    card.appendChild(link)
  }

  resultEl.appendChild(card)
  resultEl.classList.remove('hidden')
}

function renderHistory(items) {
  clearResult()
  if (!items.length) {
    showStatus('No reviews in history yet.')
    return
  }
  hideStatus()
  for (const item of items) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'hist-item'

    const top = document.createElement('div')
    top.className = 'summary-row'
    const t = document.createElement('strong')
    t.textContent = item.title || 'Review'
    const badge = document.createElement('span')
    badge.className = 'risk-badge'
    badge.textContent = `${item.overall_risk_score}/100`
    top.appendChild(t)
    top.appendChild(badge)
    btn.appendChild(top)

    const meta = document.createElement('div')
    meta.className = 'finding-meta'
    meta.textContent = `${item.open_findings}/${item.total_findings} open • ${item.provider} • ${item.source}`
    btn.appendChild(meta)

    btn.addEventListener('click', () => void openReviewById(item.review_id))
    resultEl.appendChild(btn)
  }
  resultEl.classList.remove('hidden')
}

async function detectActivePr() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    activeTabId = tab?.id ?? null
    activePrUrl = parseGitHubReviewUrl(tab?.url || '')
    if (activePrUrl) {
      prUrlEl.textContent = activePrUrl
      reviewBtn.disabled = false
    } else {
      prUrlEl.textContent = 'Open a https://github.com PR, commit, or compare tab to review.'
      reviewBtn.disabled = true
    }
  } catch {
    prUrlEl.textContent = 'Could not read active tab URL.'
    reviewBtn.disabled = true
  }
}

async function loadHealthAndLast() {
  try {
    const [healthResp, cfgResp] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'HEALTH_CHECK' }),
      chrome.runtime.sendMessage({ type: 'GET_CONFIG' }),
    ])
    if (healthResp?.ok) {
      const d = healthResp.data
      const tools = [
        d.static_analyzers?.bandit ? 'bandit' : null,
        d.static_analyzers?.ruff ? 'ruff' : null,
      ]
        .filter(Boolean)
        .join(', ')
      healthInfoEl.textContent = `Connected • ${d.llm_provider} • analyzers: ${tools || 'none'}`
    } else {
      healthInfoEl.textContent = `Offline: ${healthResp?.error || 'unreachable'}`
    }
    const last = cfgResp?.lastReview
    if (last && last.review_id) {
      lastReviewInfoEl.textContent = `${last.title} • Risk ${last.overall_risk_score}/100 • ${last.open_findings}/${last.total_findings} open (${last.provider})`
      lastReviewCard.classList.remove('hidden')
    }
  } catch {
    healthInfoEl.textContent = 'Could not check backend health.'
  }
}

async function runReview() {
  if (!activePrUrl) return
  reviewBtn.disabled = true
  clearResult()
  showStatus('Fetching PR diff and running advisory review...')
  const resp = await chrome.runtime.sendMessage({
    type: 'REVIEW_PR',
    url: activePrUrl,
    tabId: activeTabId,
  })
  reviewBtn.disabled = !activePrUrl
  if (!resp?.ok) {
    showStatus(`Review failed: ${resp?.error || 'unknown error'}`, true)
    return
  }
  showStatus('Advisory review complete. Human review is required.')
  renderReview(resp.review, resp.backendOrigin, resp.frontendOrigin)
}

async function updateStatus(findingId, status) {
  if (!currentReview) return
  const resp = await chrome.runtime.sendMessage({
    type: 'UPDATE_FINDING',
    reviewId: currentReview.review_id,
    findingId,
    status,
    tabId: activeTabId,
  })
  if (!resp?.ok) {
    showStatus(`Update failed: ${resp?.error || 'error'}`, true)
    return
  }
  hideStatus()
  renderReview(resp.review, resp.backendOrigin, resp.frontendOrigin)
}

async function loadHistory() {
  showStatus('Loading review history...')
  clearResult()
  const resp = await chrome.runtime.sendMessage({ type: 'LIST_REVIEWS' })
  if (!resp?.ok) {
    showStatus(`History failed: ${resp?.error || 'error'}`, true)
    return
  }
  renderHistory(resp.items || [])
}

async function openReviewById(reviewId) {
  tabReview.classList.add('active')
  tabHistory.classList.remove('active')
  viewReview.classList.remove('hidden')
  showStatus('Loading review...')
  const resp = await chrome.runtime.sendMessage({
    type: 'GET_REVIEW',
    reviewId,
    tabId: activeTabId,
  })
  if (!resp?.ok) {
    showStatus(`Failed to load review: ${resp?.error || 'error'}`, true)
    return
  }
  hideStatus()
  renderReview(resp.review, resp.backendOrigin, resp.frontendOrigin)
}

tabReview.addEventListener('click', () => {
  tabReview.classList.add('active')
  tabHistory.classList.remove('active')
  viewReview.classList.remove('hidden')
  hideStatus()
  if (currentReview) {
    resultEl.classList.remove('hidden')
  } else {
    clearResult()
  }
})

tabHistory.addEventListener('click', () => {
  tabHistory.classList.add('active')
  tabReview.classList.remove('active')
  viewReview.classList.add('hidden')
  void loadHistory()
})

optionsBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' })
})

reviewBtn.addEventListener('click', () => {
  void runReview()
})

void loadHealthAndLast()
void detectActivePr()
