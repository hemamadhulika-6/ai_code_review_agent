import type {
  FindingStatus,
  HealthResponse,
  Review,
  ReviewListResponse,
  StatsResponse,
} from './types'

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const KEY_STORAGE = 'macr_review_api_key'

export function getApiKey(): string {
  try {
    return sessionStorage.getItem(KEY_STORAGE) || ''
  } catch {
    return ''
  }
}

export function setApiKey(value: string): void {
  try {
    if (value.trim()) {
      sessionStorage.setItem(KEY_STORAGE, value.trim())
    } else {
      sessionStorage.removeItem(KEY_STORAGE)
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function isSafeGitHubUrl(url?: string | null): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com'
  } catch {
    return false
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const key = getApiKey()
  if (key) {
    headers.set('X-API-Key', key)
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers })
  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`
    try {
      const data = await resp.json()
      if (data?.detail) {
        detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
      }
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail)
  }
  return resp.json() as Promise<T>
}

export interface DiffMetadata {
  title?: string
  repo?: string
  pr_number?: number
  commit_sha?: string
}

export const api = {
  health: () => request<HealthResponse>('/api/v1/health'),
  stats: () => request<StatsResponse>('/api/v1/stats'),
  listReviews: (params?: {
    source?: string
    repo?: string
    search?: string
    limit?: number
    offset?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.source) qs.set('source', params.source)
    if (params?.repo) qs.set('repo', params.repo)
    if (params?.search) qs.set('search', params.search)
    if (params?.limit) qs.set('limit', String(params.limit))
    if (params?.offset) qs.set('offset', String(params.offset))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<ReviewListResponse>(`/api/v1/reviews${suffix}`)
  },
  getReview: (id: string) => request<Review>(`/api/v1/reviews/${encodeURIComponent(id)}`),
  deleteReview: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/reviews/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  submitDiff: (diff: string, meta: DiffMetadata = {}, signal?: AbortSignal) =>
    request<Review>('/api/v1/review/diff', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        diff,
        title: meta.title || 'Manual diff review',
        ...(meta.repo ? { repo: meta.repo } : {}),
        ...(meta.pr_number ? { pr_number: meta.pr_number } : {}),
        ...(meta.commit_sha ? { commit_sha: meta.commit_sha } : {}),
      }),
    }),
  uploadDiff: (file: File, meta: DiffMetadata = {}, signal?: AbortSignal) => {
    const form = new FormData()
    form.append('file', file)
    if (meta.title) form.append('title', meta.title)
    if (meta.repo) form.append('repo', meta.repo)
    if (meta.pr_number) form.append('pr_number', String(meta.pr_number))
    if (meta.commit_sha) form.append('commit_sha', meta.commit_sha)
    return request<Review>('/api/v1/review/upload', {
      method: 'POST',
      signal,
      body: form,
    })
  },
  submitGitHubUrl: (url: string, forceReReview = false, signal?: AbortSignal) =>
    request<Review>('/api/v1/review/github-url', {
      method: 'POST',
      signal,
      body: JSON.stringify({ url, force_re_review: forceReReview }),
    }),
  updateFindingStatus: (_reviewId: string, findingId: string, status: FindingStatus) =>
    request<Review>(`/api/v1/findings/${encodeURIComponent(findingId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
}
