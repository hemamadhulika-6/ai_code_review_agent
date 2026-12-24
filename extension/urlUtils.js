export const BANNER = 'Human Review Required — Auto-Merge Disabled'

const PR_URL_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/.*)?$/

/**
 * Accepts only https://github.com/<owner>/<repo>/pull/<number> URLs.
 * Returns normalized canonical PR URL or null.
 */
export function parseGitHubPrUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.hostname.toLowerCase() !== 'github.com') return null
  if (parsed.username || parsed.password) return null
  if (parsed.port && parsed.port !== '443') return null
  const match = parsed.pathname.match(PR_URL_RE)
  if (!match) return null
  const [, owner, repo, num] = match
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null
  return `https://github.com/${owner}/${repo}/pull/${num}`
}

/**
 * Restrict backend URL to http(s) origin without trailing slash.
 */
export function normalizeBackendUrl(rawUrl) {
  const candidate = (rawUrl || 'http://127.0.0.1:8000').trim()
  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  return parsed.origin
}

/**
 * Safely normalize a frontend review link.
 */
export function buildReviewUrl(backendOrigin, reviewId, frontendOrigin) {
  if (!reviewId || typeof reviewId !== 'string') return null
  const base = normalizeBackendUrl(frontendOrigin || backendOrigin.replace(':8000', ':5173'))
  if (!base) return null
  return `${base}/reviews/${encodeURIComponent(reviewId)}`
}
