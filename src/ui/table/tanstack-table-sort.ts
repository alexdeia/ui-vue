import type { EndgeTanStackTableColumn } from './tanstack-table.types'

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: false, sensitivity: 'base' })
const NUMBER_FALLBACK_COLLATOR = new Intl.Collator(undefined, { numeric: true })

const SORT_PATH_CACHE = new Map<string, string[]>()
const MAX_SORT_PATH_CACHE = 256

export function compareTableRows(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  column: EndgeTanStackTableColumn,
): number {
  if (!column.sort) {
    return 0
  }
  for (const path of column.sort.paths) {
    const result = compareTableValues(
      readTableSortPath(left, path),
      readTableSortPath(right, path),
      column.sort.comparator,
    )
    if (result !== 0) {
      return result
    }
  }
  return 0
}

export function compareTableValues(left: unknown, right: unknown, comparator: string): number {
  const leftEmpty = left == null || left === ''
  const rightEmpty = right == null || right === ''
  if (leftEmpty || rightEmpty) {
    return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1
  }
  if (comparator === 'number') {
    return compareNumber(left, right)
  }
  if (comparator === 'date') {
    return compareNumber(Date.parse(String(left)), Date.parse(String(right)))
  }
  if (comparator === 'time') {
    return compareNumber(parseTime(left), parseTime(right))
  }
  if (comparator === 'boolean') {
    return Number(Boolean(left)) - Number(Boolean(right))
  }
  return (comparator === 'text' ? TEXT_COLLATOR : NATURAL_COLLATOR)
    .compare(String(left), String(right))
}

export function readTableSortPath(row: Record<string, unknown>, path: string): unknown {
  if (!path.includes('.')) {
    return row[path]
  }
  let segments = SORT_PATH_CACHE.get(path)
  if (!segments) {
    segments = path.split('.').filter(Boolean)
    if (SORT_PATH_CACHE.size >= MAX_SORT_PATH_CACHE) {
      SORT_PATH_CACHE.delete(SORT_PATH_CACHE.keys().next().value!)
    }
    SORT_PATH_CACHE.set(path, segments)
  }
  let current: unknown = row
  for (let index = 0; index < segments.length; index++) {
    if (!current || typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[segments[index]!]
  }
  return current
}

function compareNumber(left: unknown, right: unknown): number {
  const a = Number(left)
  const b = Number(right)
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return NUMBER_FALLBACK_COLLATOR.compare(String(left), String(right))
  }
  return a - b
}

function parseTime(value: unknown): number {
  const match = String(value ?? '').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0) : Number.NaN
}
