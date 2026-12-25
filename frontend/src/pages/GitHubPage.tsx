import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, GitPullRequest, Shield } from 'lucide-react'
import { api } from '../api'
import { RiskPill } from '../components/SeverityBadge'
import type { Review } from '../types'

export function GitHubPage() {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const [forceReReview, setForceReReview] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Review | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim()) {
      setError('Enter a GitHub PR, commit, compare, repository, or branch URL.')
      return
    }
    setSubmitting(true)
    setError(null)
    setResult(null)
    try {
      const review = await api.submitGitHubUrl(url.trim(), forceReReview)
      setResult(review)
      await queryClient.invalidateQueries({ queryKey: ['reviews'] })
      await queryClient.invalidateQueries({ queryKey: ['stats'] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub review failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">GitHub Submit</h1>
        <p className="mt-1 text-sm text-slate-400">
          Review a public GitHub pull request, commit, compare, repository, or branch/tree URL.
        </p>
      </div>

      <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 p-4 text-xs leading-relaxed text-sky-200">
        <div className="flex items-center gap-2 font-semibold text-sky-300">
          <Shield className="h-4 w-4" />
          Strict URL Allowlist & Scope Notice
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sky-200/90">
          <li>
            Only <code className="font-mono">https://github.com</code> URLs are accepted, and only{' '}
            <code className="font-mono">https://api.github.com/repos/...</code> is contacted.
          </li>
          <li>HTTP redirects are refused, and response size is capped at 1 MB.</li>
          <li>
            <strong>Repository and branch/tree URLs review only the latest commit.</strong>
          </li>
        </ul>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <div>
          <label htmlFor="gh-url" className="block text-xs font-medium text-slate-300">
            GitHub URL
          </label>
          <input
            id="gh-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/owner/repo/pull/123"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <p className="mt-2 text-xs text-slate-500">
            Supported: <span className="font-mono">/pull/&lt;n&gt;</span>,{' '}
            <span className="font-mono">/commit/&lt;sha&gt;</span>,{' '}
            <span className="font-mono">/compare/&lt;base&gt;...&lt;head&gt;</span>,{' '}
            <span className="font-mono">/&lt;owner&gt;/&lt;repo&gt;</span>,{' '}
            <span className="font-mono">/tree/&lt;branch&gt;</span>
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={forceReReview}
            onChange={(e) => setForceReReview(e.target.checked)}
            className="rounded border-slate-600 bg-slate-950"
          />
          <span>Force re-review even if the diff is unchanged</span>
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <GitPullRequest className="h-4 w-4" />
          {submitting ? 'Fetching & Reviewing...' : 'Review GitHub Diff'}
        </button>
      </form>

      {result && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">{result.title}</h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded bg-sky-500/20 px-2 py-0.5 font-mono font-semibold text-sky-300">
                  status: {result.review_status || 'new'}
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  scope: {result.review_scope || 'full diff'}
                </span>
                <RiskPill score={result.overall_risk_score} />
              </div>
              <p className="mt-2 text-xs text-slate-300">{result.summary}</p>
            </div>
            <Link
              to={`/reviews/${result.review_id}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Open Review Details
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
