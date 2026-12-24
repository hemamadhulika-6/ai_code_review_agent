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

export const api = {
  health: () => request<HealthResponse>('/health'),
  stats: () => request<StatsResponse>('/api/v1/stats'),
  listReviews: (params?: { source?: string; search?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams()
    if (params?.source) qs.set('source', params.source)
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
  submitDiff: (diff: string, title: string) =>
    request<Review>('/api/v1/review/diff', {
      method: 'POST',
      body: JSON.stringify({ diff, title }),
    }),
  uploadDiff: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<Review>('/api/v1/review/upload', {
      method: 'POST',
      body: form,
    })
  },
  submitGitHubUrl: (url: string) =>
    request<Review>('/api/v1/review/github', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  updateFindingStatus: (reviewId: string, findingId: string, status: FindingStatus) =>
    request<Review>(
      `/api/v1/reviews/${encodeURIComponent(reviewId)}/findings/${encodeURIComponent(findingId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      },
    ),
}
