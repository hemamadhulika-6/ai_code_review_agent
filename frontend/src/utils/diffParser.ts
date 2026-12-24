export type DiffLineKind = 'add' | 'remove' | 'context' | 'hunk' | 'meta'

export interface ParsedDiffLine {
  kind: DiffLineKind
  oldLine: number | null
  newLine: number | null
  content: string
}

export interface ParsedDiffFile {
  path: string
  lines: ParsedDiffLine[]
}

/**
 * Pure client-side unified diff parser for display only.
 * All text is kept raw and rendered strictly as React plain text nodes.
 */
export function parseUnifiedDiffForDisplay(diffText: string): ParsedDiffFile[] {
  if (!diffText.trim()) return []
  const rawLines = diffText.replace(/\r\n/g, '\n').split('\n')
  const files: ParsedDiffFile[] = []
  let current: ParsedDiffFile | null = null
  let oldLine = 0
  let newLine = 0

  for (const line of rawLines) {
    if (line.startsWith('diff --git ')) {
      const parts = line.split(' ')
      const rawPath = parts[3] || parts[2] || 'file'
      current = { path: rawPath.replace(/^b\//, ''), lines: [] }
      files.push(current)
      continue
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim()
      const clean = target === '/dev/null' ? '(deleted)' : target.replace(/^b\//, '')
      if (!current) {
        current = { path: clean, lines: [] }
        files.push(current)
      } else if (clean !== '(deleted)') {
        current.path = clean
      }
      current.lines.push({ kind: 'meta', oldLine: null, newLine: null, content: line })
      continue
    }
    if (line.startsWith('--- ') || line.startsWith('index ') || line.startsWith('new file mode ') || line.startsWith('deleted file mode ')) {
      if (!current) {
        current = { path: 'diff', lines: [] }
        files.push(current)
      }
      current.lines.push({ kind: 'meta', oldLine: null, newLine: null, content: line })
      continue
    }
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunkMatch) {
      if (!current) {
        current = { path: 'diff', lines: [] }
        files.push(current)
      }
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[2])
      current.lines.push({ kind: 'hunk', oldLine: null, newLine: null, content: line })
      continue
    }
    if (!current) {
      current = { path: 'diff', lines: [] }
      files.push(current)
    }
    if (line.startsWith('+')) {
      current.lines.push({ kind: 'add', oldLine: null, newLine, content: line })
      newLine += 1
    } else if (line.startsWith('-')) {
      current.lines.push({ kind: 'remove', oldLine, newLine: null, content: line })
      oldLine += 1
    } else {
      current.lines.push({ kind: 'context', oldLine: oldLine || null, newLine: newLine || null, content: line })
      if (oldLine) oldLine += 1
      if (newLine) newLine += 1
    }
  }
  return files
}
