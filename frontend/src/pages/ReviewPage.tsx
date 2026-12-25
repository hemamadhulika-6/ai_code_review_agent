import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  RotateCcw,
  Search,
  Slash,
  Trash2,
} from 'lucide-react'
import { api, isSafeGitHubUrl } from '../api'
import { DiffViewer } from '../components/DiffViewer'
import { SeverityBadge } from '../components/SeverityBadge'
import type { Finding, FindingStatus } from '../types'

type Tab = 'findings' | 'agents' | 'diff' | 'markdown' | 'raw'

export function ReviewPage() {
  const { reviewId = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<Tab>('findings')
  const [severityFilter, setSeverityFilter] = useState('')
  const [agentFilter, setAgentFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const reviewQuery = useQuery({
    queryKey: ['review', reviewId],
    queryFn: () => api.getReview(reviewId),
    enabled: Boolean(reviewId),
  })

  const statusMutation = useMutation({
    mutationFn: ({ findingId, status }: { findingId: string; status: FindingStatus }) =>
      api.updateFindingStatus(reviewId, findingId, status),
    onSuccess: (updated) => {
      queryClient.setQueryData(['review', reviewId], updated)
      void queryClient.invalidateQueries({ queryKey: ['reviews'] })
      void queryClient.invalidateQueries({ queryKey: ['stats'] })
      setActionError(null)
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to update finding status')
    },
  })

  const review = reviewQuery.data

  const agents = useMemo(() => {
    if (!review) return []
    return Array.from(new Set(review.findings.map((f) => f.agent))).sort()
  }, [review])

  const filteredFindings = useMemo(() => {
    if (!review) return []
    const needle = search.trim().toLowerCase()
    return review.findings.filter((f) => {
      if (severityFilter && f.severity !== severityFilter) return false
      if (agentFilter && f.agent !== agentFilter) return false
      if (statusFilter && f.status !== statusFilter) return false
      if (
        needle &&
        !`${f.title} ${f.file_path} ${f.explanation} ${f.rule_id || ''}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false
      }
      return true
    })
  }, [review, severityFilter, agentFilter, statusFilter, search])

  const groupedByAgent = useMemo(() => {
    const groups: Record<string, Finding[]> = {}
    for (const f of filteredFindings) {
      groups[f.agent] = groups[f.agent] || []
      groups[f.agent].push(f)
    }
    return groups
  }, [filteredFindings])

  async function handleDelete() {
    if (!review) return
    if (!window.confirm('Delete this review from local history?')) return
    try {
      await api.deleteReview(review.review_id)
      await queryClient.invalidateQueries({ queryKey: ['reviews'] })
      await queryClient.invalidateQueries({ queryKey: ['stats'] })
      navigate('/')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete review')
    }
  }

  async function handleCopyMarkdown() {
    if (!review) return
    try {
      await navigator.clipboard.writeText(review.markdown_report)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setActionError('Clipboard copy failed in this browser context.')
    }
  }

  if (reviewQuery.error && !review) {
    return (
      <div className="space-y-4">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-sky-300 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Back to Dashboard
        </Link>
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-5 text-sm text-rose-200">
          {reviewQuery.error instanceof Error ? reviewQuery.error.message : 'Failed to load review'}
        </div>
      </div>
    )
  }

  if (!review) {
    return <div className="p-8 text-sm text-slate-400">Loading review...</div>
  }

  const openCount = review.findings.filter((f) => f.status === 'open').length
  const gaugeColor =
    review.overall_risk_score >= 70
      ? '#f43f5e'
      : review.overall_risk_score >= 40
        ? '#f97316'
        : review.overall_risk_score > 0
          ? '#f59e0b'
          : '#10b981'

  const renderFindingCard = (f: Finding) => (
    <article
      key={f.id}
      className={`rounded-xl border p-4 transition ${
        f.status === 'open'
          ? 'border-slate-800 bg-slate-900/60'
          : 'border-slate-800/60 bg-slate-900/30 opacity-75'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            <h3 className="text-sm font-semibold text-white">{f.title}</h3>
            {f.rule_id && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                {f.rule_id}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-mono text-slate-300">
              {f.file_path}:{f.line_start}
              {f.line_end && f.line_end > f.line_start ? `-${f.line_end}` : ''}
            </span>
            <span>•</span>
            <span>agent: {f.agent}</span>
            <span>•</span>
            <span>confidence: {f.confidence}%</span>
            <span>•</span>
            <span className="font-medium text-slate-300">
              status: {f.status.replace('_', ' ')}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {f.status !== 'resolved' && (
            <button
              type="button"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate({ findingId: f.id, status: 'resolved' })}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Resolve
            </button>
          )}
          {f.status !== 'false_positive' && (
            <button
              type="button"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate({ findingId: f.id, status: 'false_positive' })}
              className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <Slash className="h-3.5 w-3.5" />
              False Positive
            </button>
          )}
          {f.status !== 'open' && (
            <button
              type="button"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate({ findingId: f.id, status: 'open' })}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reopen
            </button>
          )}
        </div>
      </div>

      <p className="mt-3 whitespace-pre-wrap text-sm text-slate-300">{f.explanation}</p>
      <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
        {f.suggested_fix}
      </pre>
    </article>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          {/* Risk Gauge */}
          <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
            <svg viewBox="0 0 100 60" className="h-14 w-24">
              <path
                d="M 10 50 A 40 40 0 0 1 90 50"
                fill="none"
                stroke="#1e293b"
                strokeWidth="10"
                strokeLinecap="round"
              />
              <path
                d="M 10 50 A 40 40 0 0 1 90 50"
                fill="none"
                stroke={gaugeColor}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={`${Math.round((review.overall_risk_score / 100) * 126)} 126`}
              />
              <text
                x="50"
                y="49"
                textAnchor="middle"
                fill="#f8fafc"
                fontSize="20"
                fontWeight="700"
              >
                {review.overall_risk_score}
              </text>
            </svg>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Risk / 100
            </span>
          </div>

          <div>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-sky-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
            </Link>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">{review.title}</h1>
            <p className="mt-1 text-sm text-slate-400">{review.summary}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-300">
                {openCount} open / {review.findings.length} total
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-300">
                source: {review.source}
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-300">
                provider: {review.provider}
              </span>
              {review.review_scope && (
                <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  scope: {review.review_scope}
                </span>
              )}
              {review.is_partial && (
                <span className="rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">
                  partial review
                </span>
              )}
              {review.static_only && (
                <span className="rounded bg-sky-500/20 px-2 py-0.5 font-semibold text-sky-300">
                  static-only (capped at 30)
                </span>
              )}
              {isSafeGitHubUrl(review.source_url) && (
                <a
                  href={review.source_url!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                >
                  GitHub <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDelete}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete Review
        </button>
      </div>

      {actionError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200">
          {actionError}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-800">
        {(
          [
            ['findings', `Consolidated (${review.findings.length})`],
            ['agents', 'Per-Agent'],
            ['diff', 'Diff Viewer'],
            ['markdown', 'Markdown Report'],
            ['raw', `Skipped (${review.skipped_files.length}) & Raw`],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
              tab === id
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(tab === 'findings' || tab === 'agents') && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search findings..."
                className="rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">All severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <select
              aria-label="Filter by agent"
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">All agents</option>
              {agents.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">All statuses</option>
              <option value="open">open</option>
              <option value="resolved">resolved</option>
              <option value="false_positive">false_positive</option>
            </select>
          </div>

          {filteredFindings.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-6 text-center text-sm text-emerald-200">
              {review.findings.length === 0 ? (
                <>
                  <p className="font-semibold text-emerald-300">
                    Review completed — 0 issues found ({review.provider})
                  </p>
                  <p className="mt-1.5 text-xs text-slate-300">
                    Security, performance, and quality agents finished reviewing this diff with no
                    reported findings. Note: Bandit and Ruff only analyze Python (.py) files. Human
                    review is still required before merging.
                  </p>
                </>
              ) : (
                <p className="text-slate-300">No findings match the current filter.</p>
              )}
            </div>
          ) : tab === 'findings' ? (
            <div className="space-y-3">{filteredFindings.map(renderFindingCard)}</div>
          ) : (
            <div className="space-y-6">
              {Object.entries(groupedByAgent)
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([agentName, items]) => (
                  <section key={agentName} className="space-y-3">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-sky-300">
                      {agentName} ({items.length})
                    </h2>
                    {items.map(renderFindingCard)}
                  </section>
                ))}
            </div>
          )}
        </div>
      )}

      {tab === 'diff' && <DiffViewer diff={review.diff} findings={review.findings} />}

      {tab === 'markdown' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? 'Copied!' : 'Copy Markdown'}
            </button>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-200">
            {review.markdown_report}
          </pre>
        </div>
      )}

      {tab === 'raw' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="text-sm font-semibold text-slate-200">
              Skipped Files ({review.skipped_files.length})
            </h2>
            {review.skipped_files.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No files were skipped.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-xs">
                {review.skipped_files.map((s, idx) => (
                  <li key={`${s.path}-${idx}`} className="flex justify-between font-mono text-slate-300">
                    <span>{s.path}</span>
                    <span className="text-slate-400">{s.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="text-sm font-semibold text-slate-200">Raw Agent & Analyzer Outputs</h2>
            <pre className="mt-2 max-h-[500px] overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300">
              {JSON.stringify(review.raw_agent_outputs, null, 2)}
            </pre>
          </section>
        </div>
      )}
    </div>
  )
}
