import { readSFCObjectPath } from '@/ui/render/sfc/SFCRender_Evaluator'

// Применяет immutable snapshots строк без привязки к конкретному table engine.
export function applyRowSnapshots(
  rows: Record<string, unknown>[],
  patches: Array<{ itemIndex: number | null, itemKey: unknown, itemSnapshot: unknown }>,
  rowKey: string,
): Record<string, unknown>[] {
  const result = [...rows]
  for (const patch of patches) {
    const targetIndex = patch.itemKey == null
      ? patch.itemIndex
      : result.findIndex(row => Object.is(readSFCObjectPath(rowKey, row), patch.itemKey))
    if (!isPlainObject(patch.itemSnapshot)) {
      if (targetIndex != null && targetIndex >= 0) {
        result.splice(targetIndex, 1)
      }
      continue
    }

    const normalized = { ...patch.itemSnapshot }
    if (targetIndex != null && targetIndex >= 0) {
      result[targetIndex] = normalized
      continue
    }
    const insertionIndex = patch.itemIndex == null
      ? result.length
      : Math.max(0, Math.min(patch.itemIndex, result.length))
    result.splice(insertionIndex, 0, normalized)
  }
  return result
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}
