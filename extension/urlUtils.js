export const BANNER = 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED'

const PR_URL_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/.*)?$/
const COMMIT_URL_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/commit\/([0-9a-fA-F]{7,40})\/?$/
const COMPARE_URL_RE =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/compare\/([A-Za-z0-9_.\-/]+?)\.\.\.([A-Za-z0-9_.\-/]+?)\/?$/

function safeOwnerRepo(owner, repo) {
  return owner !== '.' && owner !== '..' && repo !== '.' && repo !== '..'
}

/**
 * Accepts only https://github.com pull request, commit, or compare URLs.
 * Returns normalized canonical URL or null.
 */
export function parseGitHubReviewUrl(rawUrl) {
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

  const path = parsed.pathname
  let m = path.match(PR_URL_RE)
  if (m && safeOwnerRepo(m[1], m[2])) {
    return `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}`
  }
  m = path.match(COMMIT_URL_RE)
  if (m && safeOwnerRepo(m[1], m[2])) {
    return `https://github.com/${m[1]}/${m[2]}/commit/${m[3]}`
  }
  m = path.match(COMPARE_URL_RE)
  if (
    m &&
    safeOwnerRepo(m[1], m[2]) &&
    !m[3].includes('..') &&
    !m[4].includes('..')
  ) {
    return `https://github.com/${m[1]}/${m[2]}/compare/${m[3]}...${m[4]}`
  }
  return null
}

export function parseGitHubPrUrl(rawUrl) {
  const url = parseGitHubReviewUrl(rawUrl)
  if (url && /\/pull\/\d+$/.test(url)) return url
  return null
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
