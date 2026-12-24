import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { GitPullRequest, Shield } from 'lucide-react'
import { api } from '../api'

export function GitHubPage() {
  const navigate = useNavigate()
  const [url, setUrl] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim()) {
      setError('Enter a GitHub pull request, commit, or compare URL.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const review = await api.submitGitHubUrl(url.trim())
      navigate(`/reviews/${review.review_id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub review failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Review GitHub URL</h1>
        <p className="mt-1 text-sm text-slate-400">
          Fetch a public diff from a GitHub pull request, commit, or compare URL and run an advisory review.
        </p>
      </div>

      <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 p-4 text-xs leading-relaxed text-sky-200">
        <div className="flex items-center gap-2 font-semibold text-sky-300">
          <Shield className="h-4 w-4" />
          Strict URL Allowlist Enabled
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sky-200/90">
          <li>Only <code className="font-mono">https://github.com</code> pull, commit, or compare URLs are accepted.</li>
          <li>The backend contacts only <code className="font-mono">https://api.github.com/repos/...</code>.</li>
          <li>HTTP redirects are refused, and response size is capped at 1 MB.</li>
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
            <span className="font-mono">/compare/&lt;base&gt;...&lt;head&gt;</span>
          </p>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <GitPullRequest className="h-4 w-4" />
          {submitting ? 'Fetching & Reviewing...' : 'Review GitHub Diff'}
        </button>
      </form>
    </div>
  )
}
