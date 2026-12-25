import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertOctagon,
  FileDiff,
  GitPullRequest,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { api } from '../api'
import { RiskPill } from '../components/SeverityBadge'

const PAGE_SIZE = 10
const SEV_COLORS: Record<string, string> = {
  Critical: '#f43f5e',
  High: '#f97316',
  Medium: '#f59e0b',
  Low: '#38bdf8',
}

export function Dashboard() {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const [repo, setRepo] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)

  const statsQuery = useQuery({
    queryKey: ['stats'],
    queryFn: api.stats,
  })

  const reviewsQuery = useQuery({
    queryKey: ['reviews', { search, source, repo, limit }],
    queryFn: () =>
      api.listReviews({
        search: search || undefined,
        source: source || undefined,
        repo: repo || undefined,
        limit,
        offset: 0,
      }),
  })

  const stats = statsQuery.data
  const reviews = reviewsQuery.data?.items ?? []
  const total = reviewsQuery.data?.total ?? 0
  const hasMore = reviews.length < total
  const error =
    (statsQuery.error instanceof Error ? statsQuery.error.message : null) ||
    (reviewsQuery.error instanceof Error ? reviewsQuery.error.message : null)

  const donutData = (['Critical', 'High', 'Medium', 'Low'] as const)
    .map((sev) => ({
      name: sev,
      value: stats?.open_findings_by_severity?.[sev] ?? 0,
    }))
    .filter((d) => d.value > 0)

  const maxAgent = Math.max(1, ...Object.values(stats?.findings_by_agent ?? { none: 1 }))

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
            Manual Submit
          </Link>
          <Link
            to="/github"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <GitPullRequest className="h-4 w-4" />
            GitHub Submit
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
          label="Open Findings"
          value={stats ? String(stats.open_findings) : '—'}
          icon={AlertOctagon}
        />
        <KpiCard
          label="Average Risk Score"
          value={stats ? `${stats.average_risk_score}/100` : '—'}
          icon={ShieldAlert}
        />
        <KpiCard
          label="Critical Open"
          value={stats ? String(stats.critical_open ?? stats.open_findings_by_severity?.Critical ?? 0) : '—'}
          accent="text-rose-300"
          icon={AlertOctagon}
        />
      </div>

      {/* Breakdown panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Open Findings Severity Donut</h2>
          <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row">
            <div className="h-44 w-44 shrink-0">
              {donutData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={45}
                      outerRadius={70}
                      paddingAngle={3}
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.name} fill={SEV_COLORS[entry.name]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full w-full items-center justify-center rounded-full border-4 border-dashed border-slate-800 text-xs text-slate-500">
                  No open
                </div>
              )}
            </div>
            <div className="w-full space-y-2.5">
              {(['Critical', 'High', 'Medium', 'Low'] as const).map((sev) => (
                <div key={sev} className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 text-slate-300">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SEV_COLORS[sev] }}
                    />
                    {sev}
                  </span>
                  <span className="font-mono text-slate-300">
                    {stats?.open_findings_by_severity?.[sev] ?? 0}
                  </span>
                </div>
              ))}
            </div>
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

      {/* Review History table */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
          <h2 className="text-sm font-semibold text-slate-200">Review History ({total})</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              setSearch(searchInput)
              setLimit(PAGE_SIZE)
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search title, repo, or URL..."
                className="rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter by repository"
              value={repo}
              onChange={(e) => {
                setRepo(e.target.value)
                setLimit(PAGE_SIZE)
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">All repositories</option>
              {(stats?.repositories ?? []).map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setLimit(PAGE_SIZE)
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
          {reviewsQuery.isLoading ? (
            <div className="p-8 text-center text-sm text-slate-400">Loading reviews...</div>
          ) : reviews.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-slate-300">No reviews yet.</p>
              <p className="mt-1 text-xs text-slate-500">
                Paste a git diff in Manual Submit or enter a GitHub URL to get started.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Repository</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Risk</th>
                  <th className="px-4 py-3">Open / Total</th>
                  <th className="px-4 py-3">Provider</th>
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
                      {r.is_partial && (
                        <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          partial
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">
                      {r.repo || '—'}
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
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {hasMore && (
          <div className="border-t border-slate-800 p-4 text-center">
            <button
              type="button"
              onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Load More ({total - reviews.length} remaining)
            </button>
          </div>
        )}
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
