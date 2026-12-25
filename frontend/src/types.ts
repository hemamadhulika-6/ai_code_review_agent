export const BANNER = 'HUMAN REVIEW REQUIRED — AUTO-MERGE DISABLED'

export type Severity = 'Critical' | 'High' | 'Medium' | 'Low'
export type FindingStatus = 'open' | 'resolved' | 'false_positive'
export type ReviewSource = 'diff' | 'upload' | 'github' | 'hook' | 'action' | 'extension'
export type ReviewResultStatus = 'new' | 'unchanged' | 'updated'

export interface Finding {
  id: string
  agent: string
  rule_id?: string | null
  file_path: string
  line_start: number
  line_end?: number | null
  severity: Severity
  confidence: number
  title: string
  explanation: string
  suggested_fix: string
  status: FindingStatus
}

export interface SkippedFile {
  path: string
  reason: string
}

export interface Review {
  review_id: string
  title: string
  repo?: string | null
  pr_number?: number | null
  commit_sha?: string | null
  source: ReviewSource
  source_url?: string | null
  review_scope?: string
  review_status?: ReviewResultStatus
  is_partial?: boolean
  static_only?: boolean
  created_at: string
  provider: string
  overall_risk_score: number
  summary: string
  requires_human_approval: true
  banner: string
  findings: Finding[]
  skipped_files: SkippedFile[]
  raw_agent_outputs: Record<string, unknown>
  markdown_report: string
  diff: string
}

export interface ReviewSummary {
  review_id: string
  title: string
  repo?: string | null
  pr_number?: number | null
  commit_sha?: string | null
  source: ReviewSource
  source_url?: string | null
  review_scope?: string
  review_status?: ReviewResultStatus
  is_partial?: boolean
  static_only?: boolean
  created_at: string
  provider: string
  overall_risk_score: number
  summary: string
  requires_human_approval: true
  banner: string
  total_findings: number
  open_findings: number
  critical_count: number
  high_count: number
  medium_count: number
  low_count: number
}

export interface ReviewListResponse {
  items: ReviewSummary[]
  total: number
  limit: number
  offset: number
  requires_human_approval: true
  banner: string
}

export interface StatsResponse {
  total_reviews: number
  average_risk_score: number
  total_findings: number
  open_findings: number
  critical_open: number
  findings_by_status: Record<string, number>
  findings_by_severity: Record<string, number>
  open_findings_by_severity: Record<string, number>
  findings_by_agent: Record<string, number>
  reviews_by_source: Record<string, number>
  repositories: string[]
  top_files: { file_path: string; count: number }[]
  risk_trend: {
    review_id: string
    title: string
    created_at: string
    overall_risk_score: number
    open_findings: number
  }[]
  requires_human_approval: true
  banner: string
}

export interface HealthResponse {
  status: string
  llm_provider: string
  supported_providers: string[]
  llm_model_configured: boolean
  static_analyzers: Record<string, boolean>
  requires_human_approval: true
  banner: string
}
