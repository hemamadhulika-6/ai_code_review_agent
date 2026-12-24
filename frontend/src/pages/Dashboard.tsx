import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertOctagon,
  FileDiff,
  GitPullRequest,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { api } from '../api'
import { RiskPill } from '../components/SeverityBadge'
import type { ReviewSummary, StatsResponse } from '../types'

export function Dashboard() {
  const [stats, setStats] = useState<StatsResponse | null>(null)
  const [reviews, setReviews] = useState<ReviewSummary[]>([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function load(q = search, s = source) {
    setLoading(true)
    setError(null)
    try {
      const [statsRes, listRes] = await Promise.all([
        api.stats(),
        api.listReviews({ search: q || undefined, source: s || undefined, limit: 50 }),
      ])
      setStats(statsRes)
      setReviews(listRes.items)
      setTotal(listRes.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load('', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openHighCrit =
    (stats?.open_findings_by_severity?.Critical ?? 0) +
    (stats?.open_findings_by_severity?.High ?? 0)

  const maxAgent = Math.max(
    1,
    ...Object.values(stats?.findings_by_agent ?? { none: 1 }),
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Review Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Consolidated findings from security, performance, quality agents, Bandit, and Ruff.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/test"
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-sky-500"
          >
            <FileDiff className="h-4 w-4" />
            Test Diff
          </Link>
          <Link
            to="/github"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <GitPullRequest className="h-4 w-4" />
            Review GitHub URL
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Reviews"
          value={stats ? String(stats.total_reviews) : '—'}
          icon={Activity}
        />
        <KpiCard
          label="Average Risk Score"
          value={stats ? `${stats.average_risk_score}/100` : '—'}
          icon={ShieldAlert}
        />
        <KpiCard
          label="Open Findings"
          value={stats ? String(stats.open_findings) : '—'}
          icon={AlertOctagon}
        />
        <KpiCard
          label="Critical / High Open"
          value={stats ? String(openHighCrit) : '—'}
          accent="text-rose-300"
          icon={AlertOctagon}
        />
      </div>

      {/* Breakdown panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Open Findings by Severity</h2>
          <div className="mt-4 space-y-3">
            {(['Critical', 'High', 'Medium', 'Low'] as const).map((sev) => {
              const count = stats?.open_findings_by_severity?.[sev] ?? 0
              const denom = Math.max(1, stats?.open_findings ?? 1)
              const pct = Math.round((count / denom) * 100)
              const barColor =
                sev === 'Critical'
                  ? 'bg-rose-500'
                  : sev === 'High'
                    ? 'bg-orange-500'
                    : sev === 'Medium'
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
              return (
                <div key={sev}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="text-slate-300">{sev}</span>
                    <span className="font-mono text-slate-400">{count}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${count > 0 ? Math.max(pct, 4) : 0}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Findings by Agent & Analyzer</h2>
          <div className="mt-4 space-y-3">
            {stats && Object.keys(stats.findings_by_agent).length > 0 ? (
              Object.entries(stats.findings_by_agent)
                .sort((a, b) => b[1] - a[1])
                .map(([agent, count]) => (
                  <div key={agent}>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-mono text-slate-300">{agent}</span>
                      <span className="font-mono text-slate-400">{count}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-500"
                        style={{ width: `${Math.round((count / maxAgent) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))
            ) : (
              <p className="text-xs text-slate-500">No findings recorded yet.</p>
            )}
          </div>
        </section>
      </div>

      {/* Recent Reviews table */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
          <h2 className="text-sm font-semibold text-slate-200">
            Recent Reviews ({total})
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void load(search, source)
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title or URL..."
                className="rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                void load(search, e.target.value)
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">All sources</option>
              <option value="diff">diff</option>
              <option value="upload">upload</option>
              <option value="github">github</option>
              <option value="hook">hook</option>
              <option value="action">action</option>
              <option value="extension">extension</option>
            </select>
            <button
              type="submit"
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Filter
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-400">Loading reviews...</div>
          ) : reviews.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-slate-300">No reviews yet.</p>
              <p className="mt-1 text-xs text-slate-500">
                Paste a git diff in Diff Tester or submit a GitHub PR URL to get started.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Risk</th>
                  <th className="px-4 py-3">Open / Total</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {reviews.map((r) => (
                  <tr key={r.review_id} className="transition hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <Link
                        to={`/reviews/${r.review_id}`}
                        className="font-medium text-sky-300 hover:underline"
                      >
                        {r.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {r.source}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <RiskPill score={r.overall_risk_score} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300">
                      {r.open_findings} / {r.total_findings}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">{r.provider}</td>
                    <td className="px-4 py-3 text-xs text-slate-400">
                      {r.created_at ? new Date(r.created_at).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  )
}

function KpiCard({
  label,
  value,
  icon: Icon,
  accent = 'text-white',
}: {
  label: string
  value: string
  icon: typeof Activity
  accent?: string
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{label}</span>
        <Icon className="h-4 w-4 text-slate-500" />
      </div>
      <div className={`mt-2 text-2xl font-bold tracking-tight ${accent}`}>{value}</div>
    </div>
  )
}
