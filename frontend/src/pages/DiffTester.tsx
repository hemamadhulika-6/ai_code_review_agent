import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileDiff, Sparkles, Upload } from 'lucide-react'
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

export function DiffTester() {
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [diff, setDiff] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!diff.trim()) {
      setError('Paste a unified git diff first.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const review = await api.submitDiff(diff, title.trim() || 'Manual diff review')
      navigate(`/reviews/${review.review_id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to review diff')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleFileUpload(file?: File | null) {
    if (!file) return
    setSubmitting(true)
    setError(null)
    try {
      const review = await api.uploadDiff(file)
      navigate(`/reviews/${review.review_id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload diff file')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Diff Tester</h1>
        <p className="mt-1 text-sm text-slate-400">
          Paste a unified diff or upload a <code className="font-mono text-slate-300">.diff</code> /{' '}
          <code className="font-mono text-slate-300">.patch</code> file for advisory multi-agent review.
        </p>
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
          <label htmlFor="review-title" className="block text-xs font-medium text-slate-300">
            Review Title (optional)
          </label>
          <input
            id="review-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Auth query refactor"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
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
            <span>Upload .diff / .patch file</span>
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
