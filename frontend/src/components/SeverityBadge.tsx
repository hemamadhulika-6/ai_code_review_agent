import type { Severity } from '../types'

const STYLES: Record<Severity, string> = {
  Critical: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  High: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
  Medium: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  Low: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${STYLES[severity]}`}
    >
      {severity}
    </span>
  )
}

export function RiskPill({ score }: { score: number }) {
  const tone =
    score >= 70
      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
      : score >= 40
        ? 'border-orange-500/40 bg-orange-500/15 text-orange-300'
        : score > 0
          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${tone}`}
    >
      {score}/100
    </span>
  )
}
