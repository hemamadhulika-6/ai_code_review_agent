/* Advisory-only GitHub PR content script.
 * Injects an "AI Review" button and Shadow DOM results panel.
 * ALL dynamic text is rendered strictly via textContent / createElement.
 * Human Review Required — Auto-Merge Disabled.
 */

(() => {
  const BANNER = 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED'
  const BTN_ID = 'macr-ai-review-btn'
  const HOST_ID = 'macr-panel-host'
  const PR_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/.*)?$/
  const COMMIT_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/commit\/([0-9a-fA-F]{7,40})\/?$/
  const COMPARE_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/compare\/([A-Za-z0-9_.\-/]+?)\.\.\.([A-Za-z0-9_.\-/]+?)\/?$/
  const autoReviewedUrls = new Set()

  let currentReview = null
  let currentTab = 'findings'
  let backendOrigin = 'http://127.0.0.1:8000'
  let frontendOrigin = ''
  let shadowRoot = null

  function getCanonicalPrUrl() {
    if (window.location.protocol !== 'https:' || window.location.hostname !== 'github.com') {
      return null
    }
    const p = window.location.pathname
    let m = p.match(PR_RE)
    if (m) return `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}`
    m = p.match(COMMIT_RE)
    if (m) return `https://github.com/${m[1]}/${m[2]}/commit/${m[3]}`
    m = p.match(COMPARE_RE)
    if (m && !m[3].includes('..') && !m[4].includes('..')) {
      return `https://github.com/${m[1]}/${m[2]}/compare/${m[3]}...${m[4]}`
    }
    return null
  }

  function el(tag, attrs = {}, text = null) {
    const node = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v
      else node.setAttribute(k, String(v))
    }
    if (text !== null) node.textContent = text
    return node
  }

  function riskToneClass(score) {
    if (score >= 70) return 'risk-critical'
    if (score >= 40) return 'risk-high'
    if (score > 0) return 'risk-medium'
    return 'risk-low'
  }

  function updateButtonBadge(score) {
    const btn = document.getElementById(BTN_ID)
    if (!btn) return
    const existing = btn.querySelector('.macr-score-chip')
    if (existing) existing.remove()
    if (typeof score === 'number') {
      btn.appendChild(el('span', { className: 'macr-score-chip' }, `${score}/100`))
    }
  }

  function ensurePanelHost() {
    let host = document.getElementById(HOST_ID)
    if (host && shadowRoot) return shadowRoot

    host = el('div', { id: HOST_ID })
    host.style.position = 'fixed'
    host.style.top = '0'
    host.style.right = '0'
    host.style.zIndex = '2147483645'
    host.style.height = '100vh'
    document.body.appendChild(host)

    shadowRoot = host.attachShadow({ mode: 'open' })
    const style = el('style')
    style.textContent = `
      * { box-sizing: border-box; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
      .panel { width: 420px; max-width: 96vw; height: 100vh; background: #020617; color: #f1f5f9; border-left: 1px solid #334155; display: flex; flex-direction: column; box-shadow: -8px 0 32px rgba(0,0,0,0.6); }
      .banner { background: #451a03; border-bottom: 1px solid rgba(245,158,11,0.45); color: #fde68a; font-size: 11px; font-weight: 700; padding: 7px 12px; text-align: center; }
      .header { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid #1e293b; }
      .title { font-size: 14px; font-weight: 700; margin: 0; }
      .header-actions { display: flex; gap: 6px; }
      .icon-btn { border: 1px solid #334155; background: #0f172a; color: #cbd5e1; border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer; }
      .icon-btn:hover { background: #1e293b; color: #fff; }
      .tabs { display: flex; border-bottom: 1px solid #1e293b; background: #0f172a; }
      .tab { flex: 1; border: 0; background: transparent; color: #94a3b8; padding: 9px; font-size: 12px; font-weight: 600; cursor: pointer; border-bottom: 2px solid transparent; }
      .tab.active { color: #38bdf8; border-bottom-color: #38bdf8; }
      .body { flex: 1; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
      .status { border-radius: 8px; padding: 9px 10px; font-size: 12px; background: #0f172a; border: 1px solid #334155; color: #e2e8f0; }
      .status.error { border-color: rgba(244,63,94,0.5); background: rgba(76,5,25,0.45); color: #fecdd3; }
      .summary-card { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 10px; }
      .summary-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .risk-badge { font-family: ui-monospace, Consolas, monospace; font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 6px; border: 1px solid transparent; white-space: nowrap; }
      .risk-critical { background: rgba(225,29,72,0.18); color: #fda4af; border-color: rgba(244,63,94,0.45); }
      .risk-high { background: rgba(234,88,12,0.18); color: #fdba74; border-color: rgba(249,115,22,0.45); }
      .risk-medium { background: rgba(217,119,6,0.18); color: #fcd34d; border-color: rgba(245,158,11,0.45); }
      .risk-low { background: rgba(5,150,105,0.18); color: #6ee7b7; border-color: rgba(16,185,129,0.45); }
      .muted { color: #94a3b8; font-size: 11px; margin-top: 4px; }
      .finding { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 10px; }
      .finding.resolved { opacity: 0.65; }
      .f-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .sev { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 999px; background: #1e293b; color: #f8fafc; }
      .sev-Critical { background: rgba(225,29,72,0.25); color: #fda4af; }
      .sev-High { background: rgba(234,88,12,0.25); color: #fdba74; }
      .sev-Medium { background: rgba(217,119,6,0.25); color: #fcd34d; }
      .sev-Low { background: rgba(2,132,199,0.25); color: #7dd3fc; }
      .f-title { font-size: 12px; font-weight: 600; color: #f8fafc; }
      .f-meta { font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: #94a3b8; margin-top: 4px; word-break: break-all; }
      .f-exp { font-size: 12px; color: #cbd5e1; margin: 6px 0; white-space: pre-wrap; }
      .f-fix { background: #020617; border: 1px solid #1e293b; border-radius: 6px; padding: 6px; font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: #6ee7b7; white-space: pre-wrap; margin: 0; }
      .f-actions { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
      .act-btn { border: 1px solid #334155; background: #1e293b; color: #e2e8f0; border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer; }
      .act-btn:hover { background: #334155; }
      .act-resolve { border-color: rgba(16,185,129,0.45); color: #6ee7b7; background: rgba(6,78,59,0.3); }
      .primary { border: 0; background: #0284c7; color: #fff; border-radius: 6px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
      .primary:hover { background: #0ea5e9; }
      .hist-item { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 10px; cursor: pointer; text-align: left; width: 100%; color: inherit; }
      .hist-item:hover { border-color: #38bdf8; }
      .dash-link { display: inline-block; margin-top: 6px; color: #38bdf8; font-size: 11px; text-decoration: none; font-weight: 600; }
      .dash-link:hover { text-decoration: underline; }
    `
    shadowRoot.appendChild(style)
    return shadowRoot
  }

  function closePanel() {
    const host = document.getElementById(HOST_ID)
    if (host) host.remove()
    shadowRoot = null
  }

  function buildDashboardLink(reviewId) {
    const raw = frontendOrigin || (backendOrigin ? backendOrigin.replace(':8000', ':5173') : '')
    if (!raw) return null
    try {
      const parsed = new URL(raw)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
      return `${parsed.origin}/reviews/${encodeURIComponent(reviewId)}`
    } catch {
      return null
    }
  }

  async function renderPanel({ statusMessage = null, isError = false, historyItems = null } = {}) {
    const root = ensurePanelHost()
    const oldPanel = root.querySelector('.panel')
    if (oldPanel) oldPanel.remove()

    const panel = el('aside', { className: 'panel', role: 'dialog', 'aria-label': 'Advisory AI Code Review' })
    panel.appendChild(el('div', { className: 'banner' }, BANNER))

    const header = el('div', { className: 'header' })
    header.appendChild(el('h2', { className: 'title' }, 'AI Advisory Review'))
    const headerActions = el('div', { className: 'header-actions' })
    const optBtn = el('button', { type: 'button', className: 'icon-btn' }, 'Options')
    optBtn.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' })
    })
    const rerunBtn = el('button', { type: 'button', className: 'icon-btn' }, 'Run')
    rerunBtn.addEventListener('click', () => {
      void runReview()
    })
    const closeBtn = el('button', { type: 'button', className: 'icon-btn' }, 'Close')
    closeBtn.addEventListener('click', closePanel)
    headerActions.appendChild(optBtn)
    headerActions.appendChild(rerunBtn)
    headerActions.appendChild(closeBtn)
    header.appendChild(headerActions)
    panel.appendChild(header)

    const tabs = el('div', { className: 'tabs' })
    const findingsTab = el(
      'button',
      { type: 'button', className: `tab ${currentTab === 'findings' ? 'active' : ''}` },
      `Findings${currentReview ? ` (${currentReview.findings.length})` : ''}`,
    )
    findingsTab.addEventListener('click', () => {
      currentTab = 'findings'
      void renderPanel()
    })
    const historyTab = el(
      'button',
      { type: 'button', className: `tab ${currentTab === 'history' ? 'active' : ''}` },
      'History',
    )
    historyTab.addEventListener('click', () => {
      currentTab = 'history'
      void loadHistory()
    })
    tabs.appendChild(findingsTab)
    tabs.appendChild(historyTab)
    panel.appendChild(tabs)

    const body = el('div', { className: 'body' })
    if (statusMessage) {
      body.appendChild(
        el('div', { className: isError ? 'status error' : 'status' }, statusMessage),
      )
    }

    if (currentTab === 'history') {
      const items = historyItems || []
      if (!items.length && !statusMessage) {
        body.appendChild(el('div', { className: 'muted' }, 'No reviews in history yet.'))
      }
      for (const item of items) {
        const card = el('button', { type: 'button', className: 'hist-item' })
        const top = el('div', { className: 'summary-top' })
        top.appendChild(el('strong', { className: 'f-title' }, item.title || 'Review'))
        top.appendChild(
          el('span', { className: `risk-badge ${riskToneClass(item.overall_risk_score)}` }, `${item.overall_risk_score}/100`),
        )
        card.appendChild(top)
        card.appendChild(
          el('div', { className: 'muted' }, `${item.open_findings}/${item.total_findings} open • ${item.provider} • ${item.source}`),
        )
        card.addEventListener('click', () => {
          void openHistoricalReview(item.review_id)
        })
        body.appendChild(card)
      }
    } else if (currentReview) {
      updateButtonBadge(currentReview.overall_risk_score)
      const summary = el('div', { className: 'summary-card' })
      const top = el('div', { className: 'summary-top' })
      top.appendChild(el('strong', { className: 'f-title' }, currentReview.title || 'PR Review'))
      top.appendChild(
        el(
          'span',
          { className: `risk-badge ${riskToneClass(currentReview.overall_risk_score)}` },
          `Risk ${currentReview.overall_risk_score}/100`,
        ),
      )
      summary.appendChild(top)
      const openCount = currentReview.findings.filter((f) => f.status === 'open').length
      summary.appendChild(
        el('div', { className: 'muted' }, `${openCount} open / ${currentReview.findings.length} total • provider: ${currentReview.provider}`),
      )
      summary.appendChild(el('div', { className: 'muted' }, currentReview.summary || ''))
      const dashHref = buildDashboardLink(currentReview.review_id)
      if (dashHref) {
        summary.appendChild(
          el('a', { className: 'dash-link', href: dashHref, target: '_blank', rel: 'noopener noreferrer' }, 'Open Full Review in Dashboard →'),
        )
      }
      body.appendChild(summary)

      if (!currentReview.findings.length) {
        body.appendChild(el('div', { className: 'status' }, 'No findings reported. Human review is still required.'))
      }

      for (const f of currentReview.findings) {
        const card = el('div', { className: `finding ${f.status === 'open' ? '' : 'resolved'}` })
        const fHead = el('div', { className: 'f-head' })
        fHead.appendChild(el('span', { className: `sev sev-${f.severity}` }, f.severity))
        fHead.appendChild(el('span', { className: 'f-title' }, f.title))
        card.appendChild(fHead)

        card.appendChild(
          el(
            'div',
            { className: 'f-meta' },
            `${f.file_path}:${f.line_start} • ${f.agent}${f.rule_id ? ` (${f.rule_id})` : ''} • ${f.confidence}% • ${f.status.replace('_', ' ')}`,
          ),
        )
        card.appendChild(el('p', { className: 'f-exp' }, f.explanation || ''))
        if (f.suggested_fix) {
          card.appendChild(el('pre', { className: 'f-fix' }, f.suggested_fix))
        }

        const actions = el('div', { className: 'f-actions' })
        if (f.status !== 'resolved') {
          const btn = el('button', { type: 'button', className: 'act-btn act-resolve' }, 'Resolve')
          btn.addEventListener('click', () => void updateFinding(f.id, 'resolved'))
          actions.appendChild(btn)
        }
        if (f.status !== 'false_positive') {
          const btn = el('button', { type: 'button', className: 'act-btn' }, 'False Positive')
          btn.addEventListener('click', () => void updateFinding(f.id, 'false_positive'))
          actions.appendChild(btn)
        }
        if (f.status !== 'open') {
          const btn = el('button', { type: 'button', className: 'act-btn' }, 'Reopen')
          btn.addEventListener('click', () => void updateFinding(f.id, 'open'))
          actions.appendChild(btn)
        }
        card.appendChild(actions)
        body.appendChild(card)
      }
    } else if (!statusMessage) {
      body.appendChild(el('div', { className: 'muted' }, 'Click Run to fetch this PR diff and run advisory review.'))
    }

    panel.appendChild(body)
    root.appendChild(panel)
  }

  async function runReview() {
    const prUrl = getCanonicalPrUrl()
    if (!prUrl) return
    currentTab = 'findings'
    await renderPanel({ statusMessage: 'Fetching PR diff and running advisory review...' })
    const resp = await chrome.runtime.sendMessage({ type: 'REVIEW_PR', url: prUrl })
    if (!resp?.ok) {
      await renderPanel({ statusMessage: `Review failed: ${resp?.error || 'unknown error'}`, isError: true })
      return
    }
    backendOrigin = resp.backendOrigin || backendOrigin
    frontendOrigin = resp.frontendOrigin || frontendOrigin
    currentReview = resp.review
    await renderPanel()
  }

  async function updateFinding(findingId, status) {
    if (!currentReview) return
    const resp = await chrome.runtime.sendMessage({
      type: 'UPDATE_FINDING',
      reviewId: currentReview.review_id,
      findingId,
      status,
    })
    if (!resp?.ok) {
      await renderPanel({ statusMessage: `Status update failed: ${resp?.error || 'error'}`, isError: true })
      return
    }
    currentReview = resp.review
    await renderPanel()
  }

  async function loadHistory() {
    await renderPanel({ statusMessage: 'Loading review history...' })
    const resp = await chrome.runtime.sendMessage({ type: 'LIST_REVIEWS' })
    if (!resp?.ok) {
      await renderPanel({ statusMessage: `History failed: ${resp?.error || 'error'}`, isError: true })
      return
    }
    backendOrigin = resp.backendOrigin || backendOrigin
    frontendOrigin = resp.frontendOrigin || frontendOrigin
    await renderPanel({ historyItems: resp.items || [] })
  }

  async function openHistoricalReview(reviewId) {
    currentTab = 'findings'
    await renderPanel({ statusMessage: 'Loading review...' })
    const resp = await chrome.runtime.sendMessage({ type: 'GET_REVIEW', reviewId })
    if (!resp?.ok) {
      await renderPanel({ statusMessage: `Load failed: ${resp?.error || 'error'}`, isError: true })
      return
    }
    backendOrigin = resp.backendOrigin || backendOrigin
    frontendOrigin = resp.frontendOrigin || frontendOrigin
    currentReview = resp.review
    await renderPanel()
  }

  function injectButton() {
    if (!getCanonicalPrUrl()) {
      const stale = document.getElementById(BTN_ID)
      if (stale) stale.remove()
      return
    }
    if (document.getElementById(BTN_ID)) return

    const btn = el('button', { id: BTN_ID, type: 'button', className: 'macr-pr-btn' }, 'AI Review')
    btn.addEventListener('click', () => {
      void runReview()
    })

    const headerActions = document.querySelector('.gh-header-actions')
    if (headerActions) {
      headerActions.prepend(btn)
    } else {
      btn.classList.add('macr-pr-btn-floating')
      document.body.appendChild(btn)
    }
  }

  injectButton()
  async function maybeAutoReview() {
    const url = getCanonicalPrUrl()
    if (!url || autoReviewedUrls.has(url)) return
    try {
      const cfg = await chrome.runtime.sendMessage({ type: 'GET_CONFIG' })
      if (cfg?.ok && cfg.autoReview) {
        autoReviewedUrls.add(url)
        void runReview()
      }
    } catch {
      // Fail quietly if extension context unavailable.
    }
  }
  void maybeAutoReview()
  const observer = new MutationObserver(() => {
    injectButton()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  document.addEventListener('turbo:load', () => {
    injectButton()
    void maybeAutoReview()
  })
})()
