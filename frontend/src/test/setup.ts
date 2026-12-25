import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'

// ResizeObserver mock for Recharts in jsdom.
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

export const sampleReview = {
  review_id: 'rev-1',
  title: 'octocat/demo#1',
  repo: 'octocat/demo',
  pr_number: 1,
  commit_sha: 'abcdef1',
  source: 'github',
  source_url: 'https://github.com/octocat/demo/pull/1',
  review_scope: 'pull request diff',
  review_status: 'new',
  is_partial: false,
  static_only: false,
  created_at: '2026-12-25T10:00:00Z',
  provider: 'fake',
  overall_risk_score: 65,
  summary: '1 finding(s).',
  requires_human_approval: true,
  banner: 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED',
  findings: [
    {
      id: 'find-1',
      agent: 'security',
      rule_id: 'B301',
      file_path: 'db.py',
      line_start: 5,
      line_end: 5,
      severity: 'Critical',
      confidence: 90,
      title: 'Unsafe deserialization',
      explanation: 'Do not unpickle untrusted data.',
      suggested_fix: 'Use json.loads()',
      status: 'open',
    },
  ],
  skipped_files: [{ path: 'README.md', reason: 'docs/lock/generated' }],
  raw_agent_outputs: { security: { findings: [] } },
  markdown_report: '# Review\n\nHUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED',
  diff: 'diff --git a/db.py b/db.py\n--- a/db.py\n+++ b/db.py\n@@ -1 +1,1 @@\n+pickle.loads(b)\n',
}

export const handlers = [
  http.get('/api/v1/health', () =>
    HttpResponse.json({
      status: 'ok',
      llm_provider: 'fake',
      supported_providers: ['fake', 'gemini'],
      llm_model_configured: false,
      static_analyzers: { bandit: true, ruff: true },
      requires_human_approval: true,
      banner: 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED',
    }),
  ),
  http.get('/api/v1/stats', () =>
    HttpResponse.json({
      total_reviews: 1,
      average_risk_score: 65,
      total_findings: 1,
      open_findings: 1,
      critical_open: 1,
      findings_by_status: { open: 1, resolved: 0, false_positive: 0 },
      findings_by_severity: { Critical: 1, High: 0, Medium: 0, Low: 0 },
      open_findings_by_severity: { Critical: 1, High: 0, Medium: 0, Low: 0 },
      findings_by_agent: { security: 1 },
      reviews_by_source: { github: 1 },
      repositories: ['octocat/demo'],
      top_files: [{ file_path: 'db.py', count: 1 }],
      risk_trend: [],
      requires_human_approval: true,
      banner: 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED',
    }),
  ),
  http.get('/api/v1/reviews', () =>
    HttpResponse.json({
      items: [
        {
          ...sampleReview,
          total_findings: 1,
          open_findings: 1,
          critical_count: 1,
          high_count: 0,
          medium_count: 0,
          low_count: 0,
        },
      ],
      total: 1,
      limit: 10,
      offset: 0,
      requires_human_approval: true,
      banner: 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED',
    }),
  ),
  http.get('/api/v1/reviews/:id', () => HttpResponse.json(sampleReview)),
  http.patch('/api/v1/findings/:id/status', () =>
    HttpResponse.json({
      ...sampleReview,
      overall_risk_score: 0,
      findings: [{ ...sampleReview.findings[0], status: 'resolved' }],
    }),
  ),
]

export const server = setupServer(...handlers)

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
