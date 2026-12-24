import { useMemo } from 'react'
import type { Finding } from '../types'
import { parseUnifiedDiffForDisplay } from '../utils/diffParser'
import { SeverityBadge } from './SeverityBadge'

interface DiffViewerProps {
  diff: string
  findings: Finding[]
}

export function DiffViewer({ diff, findings }: DiffViewerProps) {
  const files = useMemo(() => parseUnifiedDiffForDisplay(diff), [diff])

  const findingsByKey = useMemo(() => {
    const map = new Map<string, Finding[]>()
    for (const f of findings) {
      const key = `${f.file_path}:${f.line_start}`
      const arr = map.get(key) || []
      arr.push(f)
      map.set(key, arr)
    }
    return map
  }, [findings])

  if (!files.length) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
        No unified diff content stored for this review.
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {files.map((file, fileIdx) => (
        <div
          key={`${file.path}-${fileIdx}`}
          className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
        >
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-2.5">
            <span className="font-mono text-xs font-medium text-slate-200">{file.path}</span>
            <span className="text-xs text-slate-400">
              {findings.filter((f) => f.file_path === file.path).length} finding(s)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs leading-5">
              <tbody>
                {file.lines.map((line, idx) => {
                  const rowKey = `${file.path}:${line.newLine}`
                  const lineFindings =
                    line.newLine !== null && (line.kind === 'add' || line.kind === 'context')
                      ? findingsByKey.get(rowKey) || []
                      : []

                  const rowClass =
                    line.kind === 'add'
                      ? 'bg-emerald-950/50 text-emerald-100'
                      : line.kind === 'remove'
                        ? 'bg-rose-950/45 text-rose-200'
                        : line.kind === 'hunk'
                          ? 'bg-sky-950/40 text-sky-300'
                          : line.kind === 'meta'
                            ? 'bg-slate-900/80 text-slate-400'
                            : 'text-slate-300'

                  return (
                    <DiffRow
                      key={`${fileIdx}-${idx}`}
                      rowClass={rowClass}
                      oldLine={line.oldLine}
                      newLine={line.newLine}
                      content={line.content}
                      findings={lineFindings}
                    />
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  )
}

function DiffRow({
  rowClass,
  oldLine,
  newLine,
  content,
  findings,
}: {
  rowClass: string
  oldLine: number | null
  newLine: number | null
  content: string
  findings: Finding[]
}) {
  return (
    <>
      <tr className={rowClass}>
        <td className="w-12 select-none border-r border-slate-800/70 px-2 py-0.5 text-right text-slate-500">
          {oldLine ?? ''}
        </td>
        <td className="w-12 select-none border-r border-slate-800/70 px-2 py-0.5 text-right text-slate-500">
          {newLine ?? ''}
        </td>
        <td className="whitespace-pre px-3 py-0.5">{content}</td>
      </tr>
      {findings.length > 0 && (
        <tr>
          <td colSpan={3} className="border-y border-slate-800 bg-slate-900/95 px-4 py-3 font-sans">
            <div className="space-y-2">
              {findings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-lg border border-slate-700/80 bg-slate-950/80 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityBadge severity={f.severity} />
                    <span className="font-semibold text-slate-100">{f.title}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                      {f.agent}
                    </span>
                    <span className="text-slate-400">{f.confidence}%</span>
                    {f.status !== 'open' && (
                      <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[11px] text-slate-200">
                        {f.status.replace('_', ' ')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-slate-300">{f.explanation}</p>
                  <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-900 p-2 font-mono text-[11px] text-emerald-300">
                    {f.suggested_fix}
                  </pre>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
