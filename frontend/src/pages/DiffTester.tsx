import { useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { FileDiff, Sparkles, Upload, XCircle } from 'lucide-react'
import { api } from '../api'

const SAMPLE_VULN_DIFF = `diff --git a/db.py b/db.py
index 5ee36c6..c3c0186 100644
--- a/db.py
+++ b/db.py
@@ -1 +1,5 @@
 import pickle
+API_KEY = "demo-not-real"
+def load(cur, uid, blob):
+    cur.execute(f"select * from u where id={uid}")
+    return pickle.loads(blob)
`

const STAGES = [
  'Parsing diff & skipping noise',
  'Running Security, Performance, Quality, Bandit & Ruff',
  'Consolidating & calculating risk score',
]

export function DiffTester() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<number | null>(null)

  const [title, setTitle] = useState('')
  const [repo, setRepo] = useState('')
  const [prNumber, setPrNumber] = useState('')
  const [commitSha, setCommitSha] = useState('')
  const [diff, setDiff] = useState('')
  const [stageIdx, setStageIdx] = useState(-1)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function beginProgress() {
    setStageIdx(0)
    timerRef.current = window.setInterval(() => {
      setStageIdx((prev) => (prev < STAGES.length - 1 ? prev + 1 : prev))
    }, 900)
  }

  function endProgress() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    setStageIdx(-1)
    setSubmitting(false)
    abortRef.current = null
  }

  function handleCancel() {
    abortRef.current?.abort()
    endProgress()
    setError('Review cancelled.')
  }

  function buildMeta() {
    const pr = prNumber.trim() ? Number(prNumber.trim()) : undefined
    return {
      title: title.trim() || 'Manual diff review',
      repo: repo.trim() || undefined,
      pr_number: pr && Number.isFinite(pr) && pr > 0 ? pr : undefined,
      commit_sha: commitSha.trim() || undefined,
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!diff.trim()) {
      setError('Paste a unified git diff first.')
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setSubmitting(true)
    setError(null)
    beginProgress()
    try {
      const review = await api.submitDiff(diff, buildMeta(), ctrl.signal)
      await queryClient.invalidateQueries({ queryKey: ['reviews'] })
      await queryClient.invalidateQueries({ queryKey: ['stats'] })
      navigate(`/reviews/${review.review_id}`)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Failed to review diff')
    } finally {
      endProgress()
    }
  }

  async function handleFileUpload(file?: File | null) {
    if (!file) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setSubmitting(true)
    setError(null)
    beginProgress()
    try {
      const review = await api.uploadDiff(file, buildMeta(), ctrl.signal)
      await queryClient.invalidateQueries({ queryKey: ['reviews'] })
      await queryClient.invalidateQueries({ queryKey: ['stats'] })
      navigate(`/reviews/${review.review_id}`)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Failed to upload diff file')
    } finally {
      endProgress()
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Manual Submit</h1>
        <p className="mt-1 text-sm text-slate-400">
          Paste a unified diff or upload a <code className="font-mono text-slate-300">.diff</code>,{' '}
          <code className="font-mono text-slate-300">.patch</code>, or{' '}
          <code className="font-mono text-slate-300">.txt</code> file with optional metadata.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {submitting && stageIdx >= 0 && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-sky-300">
              Stage {stageIdx + 1} of {STAGES.length}: {STAGES[stageIdx]}
            </span>
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-400 transition-all"
              style={{ width: `${Math.round(((stageIdx + 1) / STAGES.length) * 100)}%` }}
            />
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="review-title" className="block text-xs font-medium text-slate-300">
              Review Title
            </label>
            <input
              id="review-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Auth query refactor"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="review-repo" className="block text-xs font-medium text-slate-300">
              Repository (optional)
            </label>
            <input
              id="review-repo"
              type="text"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="e.g., owner/repo"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="review-pr" className="block text-xs font-medium text-slate-300">
              PR Number (optional)
            </label>
            <input
              id="review-pr"
              type="number"
              min="1"
              value={prNumber}
              onChange={(e) => setPrNumber(e.target.value)}
              placeholder="e.g., 42"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="review-sha" className="block text-xs font-medium text-slate-300">
              Commit SHA (optional)
            </label>
            <input
              id="review-sha"
              type="text"
              value={commitSha}
              onChange={(e) => setCommitSha(e.target.value)}
              placeholder="e.g., abc1234"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="diff-text" className="block text-xs font-medium text-slate-300">
              Unified Git Diff
            </label>
            <button
              type="button"
              onClick={() => {
                setTitle('Sample vulnerable DB diff')
                setRepo('demo/vulnerable-app')
                setDiff(SAMPLE_VULN_DIFF)
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:underline"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Load sample vulnerable diff
            </button>
          </div>
          <textarea
            id="diff-text"
            value={diff}
            onChange={(e) => setDiff(e.target.value)}
            rows={14}
            placeholder="diff --git a/app.py b/app.py&#10;--- a/app.py&#10;+++ b/app.py&#10;@@ -1,2 +1,3 @@"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800">
            <Upload className="h-4 w-4" />
            <span>Upload .diff / .patch / .txt</span>
            <input
              type="file"
              accept=".diff,.patch,.txt"
              className="hidden"
              onChange={(e) => void handleFileUpload(e.target.files?.[0])}
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 disabled:opacity-50"
          >
            <FileDiff className="h-4 w-4" />
            {submitting ? 'Analyzing...' : 'Run Advisory Review'}
          </button>
        </div>
      </form>
    </div>
  )
}
