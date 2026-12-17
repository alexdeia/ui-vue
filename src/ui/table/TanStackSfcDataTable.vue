<script setup lang="ts">
import type {
  ComponentSFCEventRuntimeSource,
  ComponentSFCTableColumnPinStateItem,
  ComponentSFCTableSortStateItem,
  ContextMenuDescriptor,
  RuntimeBoundaryPatch,
  RuntimeCollectionProjectionUpdatePatch,
  TableColumnActionContext,
  TableColumnPinSide,
  TableEventMap,
  TableEventName,
  TableRowActionContext,
  TableRuntimeActionTarget,
  TableSelectedCell,
  TableSortDirection,
  TableViewportChangedEvent,
} from '@endge/core'
import type {
  Cell,
  Column,
  ColumnDef,
  ColumnOrderState,
  ColumnPinningState,
  ColumnSizingState,
  PaginationState,
  Row,
  SortingState,
  Updater,
  VisibilityState,
} from '@tanstack/vue-table'
import type { VirtualItem } from '@tanstack/vue-virtual'
import type { CSSProperties } from 'vue'
import type { TanStackTableMessageKey } from './tanstack-table-i18n'
import type { EndgeTanStackTableColumn, EndgeTanStackTableProps } from './tanstack-table.types'
import { Endge, TABLE_RUNTIME_ACTION_IDS } from '@endge/core'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  Filter,
} from '@lucide/vue'
import {
  FlexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useVueTable,
} from '@tanstack/vue-table'
import { useVirtualizer } from '@tanstack/vue-virtual'
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import EndgeFilterRenderer from '@/ui/filter/EndgeFilterRenderer.vue'
import { closeEndgeContextMenu, openEndgeContextMenu } from '@/ui/overlay/context-menu-manager'
import { SFCVueBoundaryRegistryKey } from '@/ui/render/sfc/SFCRender_BoundaryRegistry'
import { reconcileTableComputations } from '@/ui/render/sfc/SFCRender_Computations'
import { extendSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import { readSFCObjectPath } from '@/ui/render/sfc/SFCRender_Evaluator'
import { resolveSFCTableMenu } from '@/ui/render/sfc/SFCRender_TableMenu'
import {
  decorateSFCTableRowWindow,
  getSFCTableCellStyleSurfaces,
  getSFCTableRowAttrs,
  SFC_TABLE_ROW_CLASS_FIELD,
} from '@/ui/render/sfc/SFCRender_TableStyle'
import { resolveTanStackTableFallback } from './tanstack-table-i18n'
import { applyRowSnapshots } from './tanstack-table-rows'
import { TanStackTableRuntimeContextKey } from './tanstack-table-runtime-context'
import { compareTableRows } from './tanstack-table-sort'
import TanStackTableColumnManager from './TanStackTableColumnManager.vue'

defineOptions({ name: 'EndgeTanStackSfcDataTable' })

const props = withDefaults(defineProps<EndgeTanStackTableProps>(), {
  columns: () => [],
  source: () => [],
  eventBindings: () => [],
  defaultSort: () => [],
  defaultPin: () => [],
  defaultHidden: () => [],
  rowSize: 40,
  rowsRevision: 0,
  preserveScrollAnchor: false,
  paging: 'pages',
  pageSize: 25,
  pageSizes: () => [25, 50, 100],
  lazy: false,
  manualSorting: false,
  selectionMode: 'none',
  selectionTrigger: 'auto',
  cellSelectionMode: 'none',
  rowMenu: () => ({ mode: 'none', menu: null, diagnostics: [] }),
})
const SELECTION_COLUMN_ID = '__endge_selection__'
const tableColumns = shallowRef<EndgeTanStackTableColumn[]>(Array.isArray(props.columns) ? props.columns : [])
watch(
  () => props.columns,
  (next) => {
    const normalized = Array.isArray(next) ? next : []
    if (!areTableColumnsStructurallyEqual(tableColumns.value, normalized)) {
      tableColumns.value = normalized
    }
  },
  { flush: 'sync' },
)
const defaultSortItems = computed<ComponentSFCTableSortStateItem[]>(() => Array.isArray(props.defaultSort) ? props.defaultSort : [])
const defaultPinItems = computed<ComponentSFCTableColumnPinStateItem[]>(() => Array.isArray(props.defaultPin) ? props.defaultPin : [])
const defaultHiddenKeys = computed<string[]>(() => Array.isArray(props.defaultHidden) ? props.defaultHidden : [])
const pageSizeItems = computed<number[]>(() => Array.isArray(props.pageSizes) ? props.pageSizes : [25, 50, 100])
const runtimeEventBindings = computed(() => Array.isArray(props.eventBindings) ? props.eventBindings : [])
const boundaryRegistry = inject(SFCVueBoundaryRegistryKey, null)
const runtimeContext = inject(TanStackTableRuntimeContextKey, null)
const showSearch = computed(() => runtimeContext?.showSearch.value === true)
const filterRuntime = computed(() => runtimeContext?.filterRuntime.value ?? null)
const showFilters = computed(() => (
  runtimeContext?.showFilters.value === true
  && filterRuntime.value != null
))
const showRuntimeControls = computed(() => showSearch.value || showFilters.value)
const filtersVisible = computed(() => runtimeContext?.filtersVisible.value === true)
const scrollRoot = ref<HTMLElement | null>(null)
const headerRoot = ref<HTMLElement | null>(null)
let viewportFrame: number | null = null
let viewportReason: TableViewportChangedEvent['reason'] = 'mount'
let lastViewportSignature = ''
let viewportObserver: ResizeObserver | null = null
let tableDisposed = false
const baseRows = shallowRef(copyRows(props.source))
const i18nVersion = ref(0)
let unsubscribeI18n: (() => void) | null = null

const tableStateKey = computed(() => props.tableId ? `table:${props.tableId}` : null)
const sorting = ref<SortingState>(readInitialSorting())
const columnPinning = ref<ColumnPinningState>(readInitialPinning())
const columnOrder = ref<ColumnOrderState>(readTableArrayState('order', tableColumns.value.map(column => column.key)))
const columnVisibility = ref<VisibilityState>(readInitialVisibility())
const columnSizing = ref<ColumnSizingState>(readTableRecordState('size', {}))
const pagination = ref<PaginationState>(readInitialPagination())
const selectedRowIds = shallowRef<Set<string>>(new Set())
const selectionAnchorId = ref<string | null>(null)
const selectedCell = shallowRef<TableSelectedCell | null>(null)
const rowSelectionEnabled = computed(() => props.selectionMode !== 'none')
const resolvedSelectionTrigger = computed(() => props.selectionTrigger === 'auto' ? 'control' : props.selectionTrigger)
const showSelectionControl = computed(() => rowSelectionEnabled.value
  && (resolvedSelectionTrigger.value === 'control' || resolvedSelectionTrigger.value === 'both'))
const selectOnRow = computed(() => rowSelectionEnabled.value
  && (resolvedSelectionTrigger.value === 'row' || resolvedSelectionTrigger.value === 'both'))
const resolvedColumnOrder = computed<ColumnOrderState>(() => showSelectionControl.value
  ? [SELECTION_COLUMN_ID, ...columnOrder.value.filter(key => key !== SELECTION_COLUMN_ID)]
  : columnOrder.value.filter(key => key !== SELECTION_COLUMN_ID))
let columnSizeTimer: ReturnType<typeof setTimeout> | null = null
let pendingColumnSizePersist = false
const columnDefinitions = computed<ColumnDef<Record<string, unknown>>[]>(() => [
  ...(showSelectionControl.value
    ? [{
      id: SELECTION_COLUMN_ID,
      header: '',
      size: 44,
      minSize: 44,
      maxSize: 44,
      enableHiding: false,
      enablePinning: false,
      enableSorting: false,
      enableResizing: false,
    } satisfies ColumnDef<Record<string, unknown>>]
    : []),
  ...tableColumns.value.map(column => ({
    id: column.key,
    accessorFn: (row: Record<string, unknown>) => readSFCObjectPath(column.key, row),
    header: column.title,
    size: column.width ?? 150,
    minSize: column.minWidth,
    maxSize: column.maxWidth,
    enableHiding: true,
    enablePinning: props.pinMode !== 'disabled' && column.pinnable,
    enableSorting: props.sortMode !== 'disabled'
      && props.sortMode !== 'fixed'
      && column.sort?.sortable === true,
    sortingFn: (
      left: Row<Record<string, unknown>>,
      right: Row<Record<string, unknown>>,
    ) => compareTableRows(left.original, right.original, column),
    cell: ({ row }: { row: Row<Record<string, unknown>> }) => renderTableCell(column, row),
    meta: {
      title: column.title,
      endgeColumn: column,
    },
  })),
])

const table = useVueTable({
  get data() { return baseRows.value },
  get columns() { return columnDefinitions.value },
  getRowId: (row, index) => normalizeRowId(readSFCObjectPath(props.rowKey, row), index),
  getCoreRowModel: getCoreRowModel(),
  getSortedRowModel: getSortedRowModel(),
  getPaginationRowModel: getPaginationRowModel(),
  get manualSorting() { return props.manualSorting },
  enableMultiSort: props.sortMode === 'multiple',
  enableSortingRemoval: props.sortMode !== 'fixed',
  isMultiSortEvent: () => props.sortMode === 'multiple',
  columnResizeMode: 'onChange',
  state: {
    get sorting() { return sorting.value },
    get columnPinning() { return columnPinning.value },
    get columnOrder() { return resolvedColumnOrder.value },
    get columnVisibility() { return columnVisibility.value },
    get columnSizing() { return columnSizing.value },
    get pagination() { return pagination.value },
  },
  onSortingChange: updater => updateSorting(updater),
  onColumnPinningChange: updater => updatePinning(updater),
  onColumnOrderChange: updater => updateColumnOrder(updater),
  onColumnVisibilityChange: updater => updateColumnVisibility(updater),
  onColumnSizingChange: updater => updateColumnSizing(updater),
  onPaginationChange: updatePagination,
})

const flatHeaders = computed(() => {
  void resolvedColumnOrder.value
  void columnVisibility.value
  void columnPinning.value
  return table.getFlatHeaders()
})

const stableCells = new WeakMap<
  Row<Record<string, unknown>>,
  Map<string, Cell<Record<string, unknown>, unknown>>
>()

// Сохраняет Cell context при чистой перестановке колонок, чтобы не рендерить
// повторно всё SFC-содержимое строки.
function getStableVisibleCells(
  row: Row<Record<string, unknown>>,
): Cell<Record<string, unknown>, unknown>[] {
  void resolvedColumnOrder.value
  void columnVisibility.value
  void columnPinning.value

  let rowCells = stableCells.get(row)
  if (!rowCells) {
    rowCells = new Map()
    stableCells.set(row, rowCells)
  }

  return row.getVisibleCells().map((cell) => {
    const cached = rowCells.get(cell.column.id)
    if (cached?.column === cell.column) {
      return cached
    }

    rowCells.set(cell.column.id, cell)
    return cell
  })
}

const tableRows = computed(() => props.paging === 'virtual'
  ? table.getPrePaginationRowModel().rows
  : table.getRowModel().rows)
const visibleRowIds = computed(() => tableRows.value.map(row => row.id))
const allVisibleRowsSelected = computed(() => visibleRowIds.value.length > 0
  && visibleRowIds.value.every(rowId => selectedRowIds.value.has(rowId)))
const someVisibleRowsSelected = computed(() => !allVisibleRowsSelected.value
  && visibleRowIds.value.some(rowId => selectedRowIds.value.has(rowId)))
const totalRowCount = computed(() => table.getPrePaginationRowModel().rows.length)
const pageCount = computed(() => Math.max(1, table.getPageCount()))
const currentPage = computed(() => Math.min(pagination.value.pageIndex + 1, pageCount.value))
const pageSizeOptions = computed(() => [...new Set([...pageSizeItems.value, pagination.value.pageSize])]
  .filter(size => Number.isFinite(size) && size > 0)
  .sort((left, right) => left - right))
const pageOffset = computed(() => props.paging === 'pages'
  ? pagination.value.pageIndex * pagination.value.pageSize
  : 0)
const rowVirtualizer = useVirtualizer<HTMLElement, HTMLTableRowElement>(computed(() => ({
  count: tableRows.value.length,
  estimateSize: () => props.rowSize,
  getItemKey: index => tableRows.value[index]?.id ?? index,
  getScrollElement: () => scrollRoot.value,
  initialRect: { width: 0, height: Math.max(360, props.rowSize * 10) },
  overscan: 10,
})))
const virtualItems = computed(() => rowVirtualizer.value.getVirtualItems())
const virtualRows = computed<VirtualTableRow[]>(() => {
  const items = props.paging === 'pages'
    ? tableRows.value.map((row, index) => ({
        index,
        key: row.id,
        start: index * props.rowSize,
        end: (index + 1) * props.rowSize,
        size: props.rowSize,
        lane: 0,
      }))
    : virtualItems.value
  if (items.length === 0) {
    return []
  }

  const rows = items
    .map(item => tableRows.value[item.index])
    .filter((row): row is Row<Record<string, unknown>> => row != null)
  const styledRows = decorateSFCTableRowWindow(
    rows.map(row => row.original),
    tableColumns.value.length,
    props.styleContract,
    pageOffset.value + items[0]!.index,
    totalRowCount.value,
  )

  return rows.map((row, index) => ({
    virtualItem: items[index]!,
    row,
    styledRow: styledRows[index] ?? row.original,
    rowIndex: pageOffset.value + items[index]!.index,
  }))
})

function updateSearchValue(event: Event): void {
  if (!runtimeContext) {
    return
  }

  runtimeContext.searchValue.value = (event.target as HTMLInputElement).value
}

function toggleFilters(): void {
  if (!runtimeContext) {
    return
  }

  runtimeContext.filtersVisible.value = !runtimeContext.filtersVisible.value
}

const virtualRowContexts = computed(() => new Map(
  virtualRows.value.map(entry => [entry.row.id, entry] as const),
))
const virtualBodyHeight = computed(() => tableRows.value.length === 0
  ? 96
  : props.paging === 'pages'
    ? tableRows.value.length * props.rowSize
    : rowVirtualizer.value.getTotalSize())
const visibleColumnCount = computed(() => Math.max(1, table.getVisibleLeafColumns().length))
const tableWidth = computed(() => {
  void columnSizing.value
  void columnVisibility.value
  return `${table.getTotalSize()}px`
})

interface VirtualTableRow {
  virtualItem: VirtualItem
  row: Row<Record<string, unknown>>
  styledRow: Record<string, unknown>
  rowIndex: number
}

const tableActionTarget: TableRuntimeActionTarget = {
  scrollToRow,
  setColumnVisibility: async (columnKey, visible) => {
    table.getColumn(columnKey)?.toggleVisibility(visible)
  },
  setColumnPin: async (columnKey, side) => {
    table.getColumn(columnKey)?.pin(side === 'none' ? false : side)
  },
  resetColumnPin: async (columnKey) => {
    const fallback = defaultPinItems.value.find(item => item.key === columnKey)?.side ?? false
    table.getColumn(columnKey)?.pin(fallback)
  },
  resetAllPins: async () => {
    updatePinning(toTanStackPinning(defaultPinItems.value))
  },
  setColumnSort: async (columnKey, direction) => setColumnSort(columnKey, direction),
  clearColumnSort: async columnKey => setSorting(sorting.value.filter(item => item.id !== columnKey)),
  clearAllSort: async () => setSorting([]),
}

const unregisterBoundary = boundaryRegistry?.register(props.boundaryId, {
  applyPatch: applyRuntimePatch,
})

watch(
  () => [props.source, props.rowsRevision] as const,
  async ([source]) => {
    const anchor = captureScrollAnchor()
    baseRows.value = copyRows(source)
    await nextTick()
    clampPagination()
    if (scrollRoot.value && (props.paging === 'pages' || !props.preserveScrollAnchor)) {
      scrollRoot.value.scrollTop = 0
    }
    reconcileSelection()
    reconcileCellSelection()
    restoreScrollAnchor(anchor)
    scheduleViewport('data')
  },
)
watch(
  () => tableColumns.value.map(column => column.key).join('|'),
  () => {
    reconcileColumnState()
    reconcileCellSelection()
  },
)
watch(
  () => defaultHiddenKeys.value.join('|'),
  () => {
    columnVisibility.value = readInitialVisibility()
  },
)
watch(
  () => [props.selectionMode, props.selectionTrigger, props.cellSelectionMode] as const,
  ([selectionMode, , cellSelectionMode]) => {
    if (selectionMode === 'none') {
      selectedRowIds.value = new Set()
      selectionAnchorId.value = null
    }
    else if (selectionMode === 'single' && selectedRowIds.value.size > 1) {
      selectedRowIds.value = new Set([...selectedRowIds.value].slice(0, 1))
    }
    if (cellSelectionMode === 'none') {
      commitCellSelection(null)
    }
  },
)

watch(() => visibleRowIds.value.join('\u0000'), () => scheduleViewport('data'), { flush: 'post' })

watch(() => [baseRows.value, tableColumns.value] as const, ([rows, columns]) => {
  reconcileTableComputations(props.menuContext, rows, props.rowKey, columns)
}, { flush: 'sync' })

onBeforeUnmount(() => {
  tableDisposed = true
  viewportObserver?.disconnect()
  if (viewportFrame != null) {
    cancelAnimationFrame(viewportFrame)
  }
  props.menuContext?.host?.releaseComputationResources(props.menuContext.consumerScope)
  if (columnSizeTimer) {
    clearTimeout(columnSizeTimer)
    columnSizeTimer = null
  }
  if (pendingColumnSizePersist) {
    pendingColumnSizePersist = false
    persistTableState('size', columnSizing.value)
  }
  unregisterBoundary?.()
  closeEndgeContextMenu(props.boundaryId)
  unsubscribeI18n?.()
  unsubscribeI18n = null
})

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    viewportObserver = new ResizeObserver(() => scheduleViewport('resize'))
    if (scrollRoot.value) {
      viewportObserver.observe(scrollRoot.value)
    }
    if (headerRoot.value) {
      viewportObserver.observe(headerRoot.value)
    }
  }
  scheduleViewport('mount')
  unsubscribeI18n = Endge.i18n.subscribe(() => {
    i18nVersion.value += 1
  })
})

// Geometry belongs to Table. Sticky header and overscan never enter the visible range.
function visibleRange(): { first: number, last: number } | null {
  const root = scrollRoot.value
  const height
    = (root?.clientHeight ?? 0)
      - (headerRoot.value?.getBoundingClientRect().height ?? 0)
  if (!root || height <= 0 || tableRows.value.length === 0) {
    return null
  }
  const first = Math.max(
    0,
    Math.min(
      tableRows.value.length - 1,
      Math.floor(root.scrollTop / props.rowSize),
    ),
  )
  const last = Math.max(
    first,
    Math.min(
      tableRows.value.length - 1,
      Math.ceil((root.scrollTop + height) / props.rowSize) - 1,
    ),
  )
  return { first, last }
}

function scheduleViewport(reason: TableViewportChangedEvent['reason']): void {
  if (tableDisposed || typeof requestAnimationFrame === 'undefined') {
    return
  }
  // An explicit occurrence must survive a following native scroll in the same frame.
  if (
    (viewportFrame == null || reason !== 'scroll')
    && !(
      viewportFrame != null
      && viewportReason === 'mount'
      && !lastViewportSignature
    )
  ) {
    viewportReason = reason
  }
  if (viewportFrame != null) {
    return
  }
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = null
    const range = visibleRange()
    const point = (index: number) => ({
      key: tableRows.value[index]!.id,
      index: pageOffset.value + index,
    })
    const payload: TableViewportChangedEvent = {
      tableId: effectiveTableId(),
      rowsRevision: props.rowsRevision,
      firstVisible: range ? point(range.first) : null,
      lastVisible: range ? point(range.last) : null,
      rowCount: totalRowCount.value,
      reason: viewportReason,
    }
    const signature = JSON.stringify([
      payload.rowsRevision,
      payload.firstVisible,
      payload.lastVisible,
      payload.rowCount,
    ])
    if (payload.reason !== 'scroll' || signature !== lastViewportSignature) {
      lastViewportSignature = signature
      emitTableEvent('viewportChanged', payload)
    }
  })
}

function captureScrollAnchor(): {
  key: string
  index: number
  offset: number
} | null {
  if (!props.preserveScrollAnchor || props.paging !== 'virtual') {
    return null
  }
  const range = visibleRange()
  if (!range || !scrollRoot.value) {
    return null
  }
  return {
    key: tableRows.value[range.first]!.id,
    index: range.first,
    offset: scrollRoot.value.scrollTop - range.first * props.rowSize,
  }
}

function restoreScrollAnchor(
  anchor: ReturnType<typeof captureScrollAnchor>,
): void {
  if (!anchor || !scrollRoot.value || tableDisposed) {
    return
  }
  const found = tableRows.value.findIndex(row => row.id === anchor.key)
  // If the key disappeared, keep the nearest surviving ordinal and clamp at the end.
  const index
    = found >= 0
      ? found
      : Math.min(anchor.index, Math.max(0, tableRows.value.length - 1))
  scrollRoot.value.scrollTop = index * props.rowSize + anchor.offset
}

async function scrollToRow(
  rowId: string,
  align: 'start' | 'center' | 'end' | 'auto' = 'auto',
): Promise<void> {
  const rows = table.getPrePaginationRowModel().rows
  const index = rows.findIndex(row => row.id === rowId)
  if (index < 0) {
    throw new Error(`Table row is not loaded: ${rowId}`)
  }
  if (props.paging === 'pages') {
    updatePagination({
      ...pagination.value,
      pageIndex: Math.floor(index / pagination.value.pageSize),
    })
    await nextTick()
  }
  const root = scrollRoot.value
  if (!root || tableDisposed) {
    return
  }
  const localIndex
    = props.paging === 'pages' ? index % pagination.value.pageSize : index
  const height = Math.max(
    0,
    root.clientHeight - (headerRoot.value?.getBoundingClientRect().height ?? 0),
  )
  const start = localIndex * props.rowSize
  const end = start + props.rowSize - height
  const target
    = align === 'start'
      ? start
      : align === 'center'
        ? start - (height - props.rowSize) / 2
        : align === 'end'
          ? end
          : start < root.scrollTop
            ? start
            : end > root.scrollTop
              ? end
              : root.scrollTop
  root.scrollTop = Math.max(0, target)
  scheduleViewport('position')
}

function translateTableText(
  key: TanStackTableMessageKey,
  fallback: string,
  params?: Record<string, unknown>,
): string {
  void i18nVersion.value
  return Endge.i18n.t(key, {
    defaultValue: resolveTanStackTableFallback(key, Endge.i18n.locale, fallback, params),
    params,
  })
}

function renderTableCell(
  column: EndgeTanStackTableColumn,
  row: Row<Record<string, unknown>>,
) {
  const virtualRow = virtualRowContexts.value.get(row.id)
  return props.renderCell(
    column,
    virtualRow?.styledRow ?? row.original,
    virtualRow?.rowIndex ?? row.index,
    row.id,
  )
}

function RenderTableCell(cellProps: {
  cell: Cell<Record<string, unknown>, unknown>
  renderVersion: number
  renderCell: EndgeTanStackTableProps['renderCell']
  styledRow: Record<string, unknown>
  rowIndex: number
}) {
  void cellProps.renderVersion
  void cellProps.renderCell
  void cellProps.styledRow
  void cellProps.rowIndex
  const render = cellProps.cell.column.columnDef.cell
  return typeof render === 'function'
    ? render(cellProps.cell.getContext())
    : render
}

function updatePagination(updater: Updater<PaginationState>): void {
  const previous = pagination.value
  const next = resolveUpdater(updater, pagination.value)
  const pageSize = normalizePositiveInteger(next.pageSize, props.pageSize)
  const maxPageIndex = Math.max(0, Math.ceil(totalRowCount.value / pageSize) - 1)
  const clamped = {
    pageIndex: Math.min(Math.max(0, Math.floor(next.pageIndex)), maxPageIndex),
    pageSize,
  }
  if (previous.pageIndex === clamped.pageIndex && previous.pageSize === clamped.pageSize) {
    return
  }
  pagination.value = clamped
  persistTableState('pagination', pagination.value)
  if (scrollRoot.value) {
    scrollRoot.value.scrollTop = 0
  }
  scheduleViewport('data')
  emitTableEvent('pageChanged', {
    tableId: effectiveTableId(),
    pageIndex: pagination.value.pageIndex,
    pageSize: pagination.value.pageSize,
    pageCount: pageCount.value,
  })
}

function setPageSize(event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLSelectElement)) {
    return
  }
  updatePagination({ pageIndex: 0, pageSize: Number(target.value) })
}

function clampPagination(): void {
  updatePagination(pagination.value)
}

function readInitialPagination(): PaginationState {
  const fallback = { pageIndex: 0, pageSize: props.pageSize }
  const stored = readTableState<PaginationState>('pagination', fallback)
  const pageSize = normalizePositiveInteger(stored.pageSize, props.pageSize)
  return {
    pageIndex: Math.min(
      normalizeNonNegativeInteger(stored.pageIndex, 0),
      Math.max(0, Math.ceil(baseRows.value.length / pageSize) - 1),
    ),
    pageSize,
  }
}

function updateSorting(updater: Updater<SortingState>): void {
  if (props.sortMode === 'disabled' || props.sortMode === 'fixed') {
    return
  }
  const next = resolveUpdater(updater, sorting.value)
  setSorting(props.sortMode === 'single' ? next.slice(0, 1) : next)
}

function setSorting(next: SortingState): void {
  const previous = JSON.stringify(sorting.value)
  sorting.value = next
  persistTableState('sort', next.map(item => ({ key: item.id, direction: item.desc ? 'desc' : 'asc' })))
  if (previous !== JSON.stringify(next)) {
    emitTableEvent('sortChanged', {
      tableId: effectiveTableId(),
      sort: next.map(item => ({ columnKey: item.id, direction: item.desc ? 'desc' : 'asc' })),
    })
  }
}

function updatePinning(updater: Updater<ColumnPinningState>): void {
  if (props.pinMode === 'disabled') {
    return
  }
  const previous = JSON.stringify(columnPinning.value)
  columnPinning.value = resolveUpdater(updater, columnPinning.value)
  persistTableState('pin', toEndgePinning(columnPinning.value))
  if (previous !== JSON.stringify(columnPinning.value)) {
    emitTableEvent('columnPinChanged', {
      tableId: effectiveTableId(),
      left: [...(columnPinning.value.left ?? [])],
      right: [...(columnPinning.value.right ?? [])],
    })
  }
}

function updateColumnOrder(updater: Updater<ColumnOrderState>): void {
  const next = resolveUpdater(updater, resolvedColumnOrder.value)
    .filter(key => key !== SELECTION_COLUMN_ID)
  if (JSON.stringify(next) === JSON.stringify(columnOrder.value)) {
    return
  }
  columnOrder.value = next
  persistTableState('order', next)
  emitTableEvent('columnOrderChanged', { tableId: effectiveTableId(), columnKeys: [...next] })
}

function updateColumnVisibility(updater: Updater<VisibilityState>): void {
  const next = resolveUpdater(updater, columnVisibility.value)
  if (JSON.stringify(next) === JSON.stringify(columnVisibility.value)) {
    return
  }
  columnVisibility.value = next
  persistTableState('visibility', next)
  const visibility = Object.fromEntries(tableColumns.value.map(column => [column.key, next[column.key] !== false]))
  emitTableEvent('columnVisibilityChanged', {
    tableId: effectiveTableId(),
    visibility,
    hiddenColumnKeys: Object.entries(visibility).filter(([, visible]) => !visible).map(([key]) => key),
  })
}

function updateColumnSizing(updater: Updater<ColumnSizingState>): void {
  const previous = columnSizing.value
  const next = resolveUpdater(updater, previous)
  if (JSON.stringify(next) === JSON.stringify(previous)) {
    return
  }
  columnSizing.value = next
  pendingColumnSizePersist = true
  const changedColumnKey = Object.keys(next).find(key => next[key] !== previous[key]) ?? null
  if (columnSizeTimer) {
    clearTimeout(columnSizeTimer)
  }
  columnSizeTimer = setTimeout(() => {
    columnSizeTimer = null
    pendingColumnSizePersist = false
    persistTableState('size', columnSizing.value)
    emitTableEvent('columnSizeChanged', {
      tableId: effectiveTableId(),
      sizes: { ...columnSizing.value },
      changedColumnKey,
    })
  }, 80)
}

function resolveUpdater<T>(updater: Updater<T>, current: T): T {
  return typeof updater === 'function'
    ? (updater as (previous: T) => T)(current)
    : updater
}

function readInitialSorting(): SortingState {
  const fallback = props.sortMode === 'disabled' ? [] : defaultSortItems.value
  const persisted = readTableArrayState<ComponentSFCTableSortStateItem>('sort', fallback)
  const allowed = new Set(tableColumns.value.filter(column => column.sort?.sortable).map(column => column.key))
  const normalized = persisted
    .filter(isTableSortStateItem)
    .filter(item => allowed.has(item.key))
    .map(item => ({ id: item.key, desc: item.direction === 'desc' }))
  return props.sortMode === 'single' ? normalized.slice(0, 1) : normalized
}

function readInitialPinning(): ColumnPinningState {
  if (props.pinMode === 'disabled') {
    return { left: [], right: [] }
  }
  return toTanStackPinning(
    readTableArrayState<ComponentSFCTableColumnPinStateItem>('pin', defaultPinItems.value)
      .filter(isTablePinStateItem),
  )
}

function readInitialVisibility(): VisibilityState {
  const fallback = Object.fromEntries(defaultHiddenKeys.value.map(key => [key, false]))
  const stored = readTableRecordState<VisibilityState>('visibility', fallback)
  const known = new Set(tableColumns.value.map(column => column.key))

  return Object.fromEntries(
    Object.entries(stored).filter(([key, visible]) => known.has(key) && typeof visible === 'boolean'),
  )
}

function readTableState<T>(section: string, fallback: T): T {
  const key = tableStateKey.value
  if (!props.runtimeState || !key) {
    return fallback
  }
  const value = props.runtimeState.get<unknown>(key, section, fallback)
  return value == null ? fallback : value as T
}

function readTableArrayState<T>(section: string, fallback: T[]): T[] {
  const value = readTableState<unknown>(section, fallback)
  return Array.isArray(value) ? value as T[] : fallback
}

function readTableRecordState<T extends Record<string, unknown>>(section: string, fallback: T): T {
  const value = readTableState<unknown>(section, fallback)
  return isPlainObject(value) ? value as T : fallback
}

function persistTableState<T>(section: string, value: T): void {
  const key = tableStateKey.value
  if (!props.runtimeState || !key) {
    return
  }
  props.runtimeState.set(key, section, value)
}

function reconcileColumnState(): void {
  const keys = tableColumns.value.map(column => column.key)
  columnOrder.value = [
    ...columnOrder.value.filter(key => keys.includes(key)),
    ...keys.filter(key => !columnOrder.value.includes(key)),
  ]
  columnPinning.value = {
    left: (columnPinning.value.left ?? []).filter(key => keys.includes(key)),
    right: (columnPinning.value.right ?? []).filter(key => keys.includes(key)),
  }
  columnVisibility.value = Object.fromEntries(
    Object.entries(columnVisibility.value).filter(([key]) => keys.includes(key)),
  )
}

function setColumnSort(columnKey: string, direction: TableSortDirection): void {
  if (props.sortMode === 'disabled' || props.sortMode === 'fixed') {
    return
  }
  const next = { id: columnKey, desc: direction === 'desc' }
  if (props.sortMode === 'single') {
    setSorting([next])
    return
  }
  const existing = sorting.value.findIndex(item => item.id === columnKey)
  setSorting(existing < 0
    ? [...sorting.value, next]
    : sorting.value.map(item => item.id === columnKey ? next : item))
}

function openColumnMenu(
  column: Column<Record<string, unknown>>,
  event: MouseEvent,
  anchorKind: 'element' | 'point',
): void {
  const descriptor = getColumnDescriptor(column)
  const menu = resolveColumnMenu(descriptor)
  if (!menu) {
    return
  }
  const context = createColumnActionContext(column, descriptor)
  if (!menu.items.some(item => item.kind === 'item')) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const anchor = anchorKind === 'element' && event.currentTarget instanceof Element
    ? event.currentTarget.getBoundingClientRect()
    : null
  openEndgeContextMenu({
    ownerId: props.boundaryId,
    x: anchor?.left ?? event.clientX,
    y: anchor?.bottom ?? event.clientY,
    menu,
    context,
  })
}

function onColumnHeaderClick(column: Column<Record<string, unknown>>, event: MouseEvent): void {
  if (resolveColumnMenu(getColumnDescriptor(column))) {
    openColumnMenu(column, event, 'element')
    return
  }
  if (column.getCanSort() && props.sortMode !== 'fixed') {
    column.toggleSorting()
  }
}

function resolveColumnMenu(column: EndgeTanStackTableColumn): ContextMenuDescriptor | null {
  if (props.columnMenu.mode === 'disabled') {
    return null
  }
  if (props.columnMenu.mode === 'inline') {
    return props.menuContext ? resolveSFCTableMenu(props.columnMenu.menu, props.menuContext) : null
  }
  const tableColumn = table.getColumn(column.key)
  if (!tableColumn) {
    return null
  }

  const items: ContextMenuDescriptor['items'] = []
  if (tableColumn.getCanSort()) {
    items.push(
      menuItem(
        TABLE_RUNTIME_ACTION_IDS.sortSetColumnAsc,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.sortSetColumnAsc, 'Sort ascending'),
      ),
      menuItem(
        TABLE_RUNTIME_ACTION_IDS.sortSetColumnDesc,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.sortSetColumnDesc, 'Sort descending'),
      ),
    )
    if (tableColumn.getIsSorted()) {
      items.push(menuItem(
        TABLE_RUNTIME_ACTION_IDS.sortClearColumn,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.sortClearColumn, 'Clear column sort'),
      ))
    }
  }
  if (column.pinnable && tableColumn.getCanPin()) {
    if (items.length) {
      items.push({ kind: 'separator', id: `${column.key}-sort-pin-separator` })
    }
    if (tableColumn.getIsPinned() !== 'left') {
      items.push(menuItem(
        TABLE_RUNTIME_ACTION_IDS.columnPinLeft,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.columnPinLeft, 'Pin left'),
      ))
    }
    if (tableColumn.getIsPinned() !== 'right') {
      items.push(menuItem(
        TABLE_RUNTIME_ACTION_IDS.columnPinRight,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.columnPinRight, 'Pin right'),
      ))
    }
    if (tableColumn.getIsPinned()) {
      items.push(menuItem(
        TABLE_RUNTIME_ACTION_IDS.columnUnpin,
        translateTableText(TABLE_RUNTIME_ACTION_IDS.columnUnpin, 'Unpin'),
      ))
    }
  }
  if (tableColumn.getCanHide()) {
    if (items.length) {
      items.push({ kind: 'separator', id: `${column.key}-visibility-separator` })
    }
    items.push(menuItem(
      TABLE_RUNTIME_ACTION_IDS.columnHide,
      translateTableText(TABLE_RUNTIME_ACTION_IDS.columnHide, 'Hide column'),
    ))
  }
  return items.length ? { kind: 'context-menu', items } : null
}

function createColumnActionContext(
  column: Column<Record<string, unknown>>,
  descriptor: EndgeTanStackTableColumn,
): TableColumnActionContext {
  const sortIndex = sorting.value.findIndex(item => item.id === column.id)
  const defaultPin = defaultPinItems.value.find(item => item.key === column.id)?.side ?? 'none'
  return {
    surface: 'table-column-header',
    runtimeId: props.runtimeState?.runtimeId ?? props.boundaryId,
    tableRuntimeId: props.runtimeState?.runtimeId ?? props.boundaryId,
    tableId: props.tableId || props.boundaryId,
    target: tableActionTarget,
    columnKey: column.id,
    columnIndex: descriptor.index,
    hideable: column.getCanHide(),
    pinnable: descriptor.pinnable,
    pinMode: props.pinMode,
    pinState: (column.getIsPinned() || 'none') as TableColumnPinSide,
    defaultPinState: defaultPin,
    hasPinChanges: JSON.stringify(toEndgePinning(columnPinning.value)) !== JSON.stringify(defaultPinItems.value),
    sortable: descriptor.sort?.sortable === true,
    sortMode: props.sortMode,
    sortState: {
      active: sortIndex >= 0,
      direction: sortIndex >= 0 ? (sorting.value[sortIndex]?.desc ? 'desc' : 'asc') : undefined,
      index: sortIndex >= 0 ? sortIndex : undefined,
    },
    activeSortCount: sorting.value.length,
  }
}

async function applyRuntimePatch(patch: RuntimeBoundaryPatch): Promise<boolean> {
  if (patch.boundaryId !== props.boundaryId) {
    return false
  }
  if (patch.kind === 'collection-projection-batch') {
    if (!Array.isArray(patch.items) || patch.items.length === 0) {
      return false
    }
    const anchor = captureScrollAnchor()
    baseRows.value = applyRowSnapshots(baseRows.value, patch.items, props.rowKey)
    await nextTick()
    clampPagination()
    reconcileSelection()
    reconcileCellSelection()
    restoreScrollAnchor(anchor)
    scheduleViewport('data')
    return true
  }
  if (patch.kind !== 'collection-projection-update') {
    return false
  }
  const next = copyRows(baseRows.value)
  const rowIndex = resolvePatchedRowIndex(next, patch)
  if (rowIndex < 0) {
    return false
  }
  if (!isPlainObject(patch.itemSnapshot)) {
    return false
  }
  next[rowIndex] = { ...patch.itemSnapshot }
  baseRows.value = next
  await nextTick()
  reconcileCellSelection()
  scheduleViewport('data')
  return true
}

function resolvePatchedRowIndex(rows: Record<string, unknown>[], patch: RuntimeCollectionProjectionUpdatePatch): number {
  const key = isPlainObject(patch.itemSnapshot) ? readSFCObjectPath(props.rowKey, patch.itemSnapshot) : undefined
  if (key != null) {
    const index = rows.findIndex(row => Object.is(readSFCObjectPath(props.rowKey, row), key))
    if (index >= 0) {
      return index
    }
  }
  return patch.itemIndex != null && patch.itemIndex >= 0 && patch.itemIndex < rows.length ? patch.itemIndex : -1
}

function getColumnDescriptor(column: Column<Record<string, unknown>>): EndgeTanStackTableColumn {
  return (column.columnDef.meta as any).endgeColumn as EndgeTanStackTableColumn
}

function isSelectionColumn(column: Column<Record<string, unknown>>): boolean {
  return column.id === SELECTION_COLUMN_ID
}

function toggleVisibleRows(checked: boolean): void {
  if (!rowSelectionEnabled.value || props.selectionMode !== 'multiple') {
    return
  }
  const next = new Set(selectedRowIds.value)
  for (const rowId of visibleRowIds.value) {
    if (checked) {
      next.add(rowId)
    }
    else { next.delete(rowId) }
  }
  commitSelection(next)
}

function toggleRowFromControl(row: Row<Record<string, unknown>>, checked: boolean): void {
  if (!rowSelectionEnabled.value) {
    return
  }
  const next = new Set(selectedRowIds.value)
  if (props.selectionMode === 'single') {
    if (!checked) {
      return
    }
    next.clear()
  }
  if (checked) {
    next.add(row.id)
  }
  else { next.delete(row.id) }
  selectionAnchorId.value = row.id
  commitSelection(next)
}

function handleSelectionControlChange(row: Row<Record<string, unknown>>, event: Event): void {
  toggleRowFromControl(row, (event.target as HTMLInputElement).checked)
}

function handleVisibleSelectionChange(event: Event): void {
  toggleVisibleRows((event.target as HTMLInputElement).checked)
}

function getPinnedStyle(column: Column<Record<string, unknown>>): CSSProperties {
  const pinned = column.getIsPinned()
  return {
    left: pinned === 'left' ? `${column.getStart('left')}px` : undefined,
    right: pinned === 'right' ? `${column.getAfter('right')}px` : undefined,
    position: pinned ? 'sticky' : 'relative',
    width: `${column.getSize()}px`,
    minWidth: `${column.getSize()}px`,
    maxWidth: `${column.getSize()}px`,
    flex: `0 0 ${column.getSize()}px`,
    zIndex: pinned ? 3 : 1,
  }
}

function getVirtualRowStyle(virtualItem: VirtualItem): CSSProperties {
  return {
    display: 'flex',
    height: `${virtualItem.size}px`,
    position: 'absolute',
    transform: `translateY(${virtualItem.start}px)`,
    width: '100%',
  }
}

function getCellAttrs(
  row: Record<string, unknown>,
  column: EndgeTanStackTableColumn,
  states: string[],
): Record<string, unknown> {
  return getSFCTableCellStyleSurfaces(row, column.index, states)?.cell.attrs ?? {
    'part': 'cell',
    'data-endge-part': 'cell',
    ...(states.length ? { 'data-endge-state': states.join(' ') } : {}),
    'class': [],
  }
}

function getCellStates(rowId: string, columnKey: string): string[] {
  const states: string[] = []
  if (selectedRowIds.value.has(rowId)) {
    states.push('selected', 'row-selected')
    if (props.selectionMode === 'multiple') {
      states.push('multi-selected')
    }
  }
  if (isCellSelected(rowId, columnKey)) {
    states.push('selected', 'cell-selected')
  }
  return [...new Set(states)]
}

function getRowStates(rowId: string): string[] {
  if (!selectedRowIds.value.has(rowId)) {
    return []
  }
  return [
    'selected',
    'row-selected',
    ...(props.selectionMode === 'multiple' ? ['multi-selected'] : []),
  ]
}

function getRowClass(row: Record<string, unknown>): string | string[] | undefined {
  const value = row[SFC_TABLE_ROW_CLASS_FIELD]
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    return value
  }
  return undefined
}

function getRowAttrs(row: Record<string, unknown>, rowId: string): Record<string, unknown> {
  return getSFCTableRowAttrs(row, getRowStates(rowId))
}

function effectiveTableId(): string {
  return props.tableId || props.boundaryId
}

function eventSource(): ComponentSFCEventRuntimeSource {
  return {
    nodeId: props.nodeId ?? props.boundaryId,
    ref: props.tableRef ?? undefined,
    componentTag: 'Table',
    target: {
      type: 'component.table',
      identity: effectiveTableId(),
      value: tableActionTarget,
    },
  }
}

function emitTableEvent<TName extends TableEventName>(name: TName, payload: TableEventMap[TName]): void {
  const boundary = props.eventBoundary
  if (boundary && typeof boundary.routeChild === 'function') {
    void boundary.routeChild(eventSource(), name, payload, runtimeEventBindings.value)
  }
}

function resolveColumnKey(event: MouseEvent | KeyboardEvent): string | null {
  const element = event.target instanceof Element ? event.target.closest('td') : null
  const index = element ? Array.from(element.parentElement?.children ?? []).indexOf(element) : -1
  const columnId = index >= 0 ? table.getVisibleLeafColumns()[index]?.id ?? null : null
  return columnId === SELECTION_COLUMN_ID ? null : columnId
}

function activateRow(entry: VirtualTableRow, event: MouseEvent | KeyboardEvent): void {
  emitTableEvent('rowActivated', {
    tableId: effectiveTableId(),
    rowId: entry.row.id,
    rowIndex: entry.rowIndex,
    row: entry.row.original,
    columnKey: resolveColumnKey(event),
    activation: event instanceof KeyboardEvent ? 'keyboard' : 'pointer',
  })
}

function requestRowContextMenu(entry: VirtualTableRow, event: MouseEvent): void {
  event.preventDefault()
  const columnKey = resolveColumnKey(event) ?? ''
  const row = entry.row.original
  const value = columnKey ? readSFCObjectPath(columnKey, row) : undefined
  emitTableEvent('rowContextMenuRequested', {
    tableId: effectiveTableId(),
    rowId: entry.row.id,
    rowIndex: entry.rowIndex,
    row,
    columnKey: columnKey || null,
    anchor: { x: event.clientX, y: event.clientY },
  })
  const column = props.columns.find(candidate => candidate.key === columnKey)
  const menuDescriptor = column?.cellMenu ?? props.rowMenu
  if (menuDescriptor.mode !== 'inline' || !menuDescriptor.menu || !props.menuContext || !column) {
    return
  }
  const tableContext = {
    id: effectiveTableId(),
    runtimeId: props.runtimeState?.runtimeId ?? props.boundaryId,
    state: { selectedRowIds: [...selectedRowIds.value] },
  }
  const rowContext = { id: entry.row.id, index: entry.rowIndex, data: row }
  const columnContext = {
    key: column.key,
    index: column.index,
    title: column.title,
    metadata: column.metadata ?? {},
  }
  const cell = { value }
  const baseMenuContext = props.menuContext
  const menuContext = extendSFCVueRenderContext(
    baseMenuContext,
    {
      $table: tableContext,
      $row: rowContext,
      $column: columnContext,
      $cell: cell,
      row,
      rowId: entry.row.id,
      rowIndex: entry.rowIndex,
      columnKey,
      columnMeta: column.metadata ?? {},
      value,
    },
    baseMenuContext.iteration,
    `${baseMenuContext.consumerScope}/row-menu:${entry.row.id}:${columnKey}`,
  )
  const menu = resolveSFCTableMenu(menuDescriptor.menu, menuContext)
  const context: TableRowActionContext = {
    surface: 'table-row',
    runtimeId: props.runtimeState?.runtimeId ?? props.boundaryId,
    tableRuntimeId: props.runtimeState?.runtimeId ?? props.boundaryId,
    tableId: effectiveTableId(),
    table: tableContext,
    rowContext,
    column: columnContext,
    cell,
    target: tableActionTarget,
    row,
    rowId: entry.row.id,
    rowIndex: entry.rowIndex,
    columnKey,
    value,
  }
  if (!menu || !menu.items.some(item => item.kind === 'item')) {
    closeEndgeContextMenu(props.boundaryId)
    return
  }
  event.stopPropagation()
  openEndgeContextMenu({
    ownerId: props.boundaryId,
    x: event.clientX,
    y: event.clientY,
    menu,
    context,
  })
}

function onRowClick(entry: VirtualTableRow, event: MouseEvent): void {
  if (!selectOnRow.value) {
    return
  }
  const next = new Set(selectedRowIds.value)
  if (props.selectionMode === 'single') {
    next.clear()
    next.add(entry.row.id)
  }
  else if (event.shiftKey && selectionAnchorId.value) {
    const rows = tableRows.value
    const from = rows.findIndex(row => row.id === selectionAnchorId.value)
    const to = rows.findIndex(row => row.id === entry.row.id)
    if (from >= 0 && to >= 0) {
      if (!event.metaKey && !event.ctrlKey) {
        next.clear()
      }
      for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
        next.add(rows[index]!.id)
      }
    }
  }
  else if (event.metaKey || event.ctrlKey) {
    if (next.has(entry.row.id)) {
      next.delete(entry.row.id)
    }
    else { next.add(entry.row.id) }
  }
  else {
    next.clear()
    next.add(entry.row.id)
  }
  selectionAnchorId.value = entry.row.id
  commitSelection(next)
}

function selectRowFromCell(entry: VirtualTableRow, event: MouseEvent | KeyboardEvent): void {
  if (!selectOnRow.value) {
    return
  }
  const next = new Set(selectedRowIds.value)
  if (props.selectionMode === 'single') {
    next.clear()
    next.add(entry.row.id)
  }
  else if (event.shiftKey && selectionAnchorId.value) {
    const rows = tableRows.value
    const from = rows.findIndex(row => row.id === selectionAnchorId.value)
    const to = rows.findIndex(row => row.id === entry.row.id)
    if (from >= 0 && to >= 0) {
      if (!event.metaKey && !event.ctrlKey) {
        next.clear()
      }
      for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
        next.add(rows[index]!.id)
      }
    }
  }
  else if (event.metaKey || event.ctrlKey) {
    next.add(entry.row.id)
  }
  else {
    next.clear()
    next.add(entry.row.id)
  }
  selectionAnchorId.value = entry.row.id
  commitSelection(next)
}

function onRowKeydown(entry: VirtualTableRow, event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault()
    activateRow(entry, event)
  }
  else if (event.key === ' ') {
    event.preventDefault()
    onRowClick(entry, event as unknown as MouseEvent)
  }
}

function commitSelection(next: Set<string>): void {
  if (!rowSelectionEnabled.value) {
    return
  }
  const previous = selectedRowIds.value
  const addedRowIds = [...next].filter(id => !previous.has(id))
  const removedRowIds = [...previous].filter(id => !next.has(id))
  if (addedRowIds.length === 0 && removedRowIds.length === 0) {
    return
  }
  selectedRowIds.value = next
  const rowsById = new Map(table.getCoreRowModel().rows.map(row => [row.id, row.original] as const))
  const selectedRowIdsOrdered = [...next].filter(id => rowsById.has(id))
  emitTableEvent('selectionChanged', {
    tableId: effectiveTableId(),
    mode: props.selectionMode === 'multiple' ? 'multiple' : 'single',
    selectedRowIds: selectedRowIdsOrdered,
    selectedRows: selectedRowIdsOrdered.map(id => rowsById.get(id)!),
    addedRowIds,
    removedRowIds,
  })
}

function reconcileSelection(): void {
  if (!rowSelectionEnabled.value || selectedRowIds.value.size === 0) {
    return
  }
  const available = new Set(table.getCoreRowModel().rows.map(row => row.id))
  commitSelection(new Set([...selectedRowIds.value].filter(id => available.has(id))))
}

function isCellSelected(rowId: string, columnKey: string): boolean {
  return selectedCell.value?.rowId === rowId && selectedCell.value.columnKey === columnKey
}

function selectCell(entry: VirtualTableRow, cell: Cell<Record<string, unknown>, unknown>): void {
  if (props.cellSelectionMode !== 'single' || isSelectionColumn(cell.column)) {
    return
  }
  commitCellSelection({
    rowId: entry.row.id,
    rowIndex: entry.rowIndex,
    row: entry.row.original,
    columnKey: cell.column.id,
    value: readSFCObjectPath(cell.column.id, entry.row.original),
  })
}

function onCellClick(
  entry: VirtualTableRow,
  cell: Cell<Record<string, unknown>, unknown>,
  event: MouseEvent,
): void {
  if (props.cellSelectionMode !== 'single' || isSelectionColumn(cell.column)) {
    return
  }
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('button, a, input, select, textarea, [contenteditable="true"], [role="button"], [role="menuitem"]')) {
    return
  }
  event.stopPropagation()
  selectCell(entry, cell)
  selectRowFromCell(entry, event)
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.focus()
  }
}

function onCellKeydown(
  entry: VirtualTableRow,
  cell: Cell<Record<string, unknown>, unknown>,
  event: KeyboardEvent,
): void {
  if (props.cellSelectionMode !== 'single' || (event.key !== ' ' && event.key !== 'Enter')) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  selectCell(entry, cell)
  selectRowFromCell(entry, event)
}

function onTableKeydown(event: KeyboardEvent): void {
  if (!shouldClearSelectionOnEscape(event)) {
    return
  }
  if (selectedRowIds.value.size === 0 && selectedCell.value === null) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  selectionAnchorId.value = null
  commitSelection(new Set())
  commitCellSelection(null)
}

function commitCellSelection(next: TableSelectedCell | null): void {
  const previous = selectedCell.value
  if (previous?.rowId === next?.rowId && previous?.columnKey === next?.columnKey) {
    return
  }
  selectedCell.value = next
  emitTableEvent('cellSelectionChanged', {
    tableId: effectiveTableId(),
    selectedCell: next,
    previousCell: previous,
  })
}

function reconcileCellSelection(): void {
  const current = selectedCell.value
  if (!current || props.cellSelectionMode === 'none') {
    return
  }
  const row = table.getCoreRowModel().rows.find(candidate => candidate.id === current.rowId)
  if (!row || !tableColumns.value.some(column => column.key === current.columnKey)) {
    commitCellSelection(null)
    return
  }
  selectedCell.value = {
    ...current,
    rowIndex: row.index,
    row: row.original,
    value: readSFCObjectPath(current.columnKey, row.original),
  }
}

function getSortIndex(columnId: string): number | null {
  const index = sorting.value.findIndex(item => item.id === columnId)
  return index < 0 ? null : index + 1
}

function areTableColumnsStructurallyEqual(
  left: readonly EndgeTanStackTableColumn[],
  right: readonly EndgeTanStackTableColumn[],
): boolean {
  if (left === right) {
    return true
  }
  if (left.length !== right.length) {
    return false
  }
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!
    const b = right[index]!
    if (
      a.index !== b.index
      || a.key !== b.key
      || a.title !== b.title
      || a.width !== b.width
      || a.minWidth !== b.minWidth
      || a.maxWidth !== b.maxWidth
      || a.pinnable !== b.pinnable
      || a.alignment.horizontal !== b.alignment.horizontal
      || a.alignment.vertical !== b.alignment.vertical
      || a.cellNode !== b.cellNode
      || a.cellMenu !== b.cellMenu
      || a.cellNodes.length !== b.cellNodes.length
      || a.cellNodes.some((node, nodeIndex) => node !== b.cellNodes[nodeIndex])
      || !areColumnSortsEqual(a.sort, b.sort)
      || !areShallowRecordsEqual(a.metadata, b.metadata)
      || !areHeaderAttrsEqual(a.styleSurfaces.headerCell.attrs, b.styleSurfaces.headerCell.attrs)
      || !areHeaderAttrsEqual(a.styleSurfaces.headerContent.attrs, b.styleSurfaces.headerContent.attrs)
    ) {
      return false
    }
  }
  return true
}

function areColumnSortsEqual(
  left: EndgeTanStackTableColumn['sort'],
  right: EndgeTanStackTableColumn['sort'],
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return false
  }
  return left.sortable === right.sortable
    && left.comparator === right.comparator
    && left.paths.length === right.paths.length
    && left.paths.every((path, index) => path === right.paths[index])
}

function areShallowRecordsEqual(
  left: Readonly<Record<string, unknown>> | undefined,
  right: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right) {
    return Object.keys(left ?? {}).length === 0 && Object.keys(right ?? {}).length === 0
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) {
    return false
  }
  return leftKeys.every(key => Object.is(left[key], right[key]))
}

function areHeaderAttrsEqual(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean {
  if (left === right) {
    return true
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) {
    return false
  }
  for (const key of leftKeys) {
    const a = left[key]
    const b = right[key]
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length || a.some((item, index) => item !== b[index])) {
        return false
      }
    }
    else if (!Object.is(a, b)) {
      return false
    }
  }
  return true
}

function toTanStackPinning(value: ComponentSFCTableColumnPinStateItem[]): ColumnPinningState {
  return {
    left: value.filter(item => item.side === 'left').map(item => item.key),
    right: value.filter(item => item.side === 'right').map(item => item.key),
  }
}

function isTableSortStateItem(value: unknown): value is ComponentSFCTableSortStateItem {
  if (!isPlainObject(value)) {
    return false
  }
  return typeof value.key === 'string'
    && (value.direction === 'asc' || value.direction === 'desc')
}

function isTablePinStateItem(value: unknown): value is ComponentSFCTableColumnPinStateItem {
  if (!isPlainObject(value)) {
    return false
  }
  return typeof value.key === 'string'
    && (value.side === 'left' || value.side === 'right')
}

function toEndgePinning(value: ColumnPinningState): ComponentSFCTableColumnPinStateItem[] {
  return [
    ...(value.left ?? []).map(key => ({ key, side: 'left' as const })),
    ...(value.right ?? []).map(key => ({ key, side: 'right' as const })),
  ]
}

function copyRows(rows: unknown): Record<string, unknown>[] {
  return Array.isArray(rows) ? rows.filter(isPlainObject) : []
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeRowId(value: unknown, index: number): string {
  const normalized = String(value ?? '').trim()
  return normalized || String(index)
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  const normalized = Math.floor(Number(value))
  return Number.isFinite(normalized) && normalized > 0 ? normalized : fallback
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  const normalized = Math.floor(Number(value))
  return Number.isFinite(normalized) && normalized >= 0 ? normalized : fallback
}

function shouldClearSelectionOnEscape(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
    return false
  }
  return !event.composedPath().some(node => node instanceof Element && node.matches(
    'button, a, input, select, textarea, [contenteditable="true"], [role="button"], [role="combobox"], [role="dialog"], [role="listbox"], [role="menu"], [role="menuitem"], [role="textbox"]',
  ))
}

function menuItem(id: string, label: string) {
  return { kind: 'item' as const, id, label, action: id, icon: id }
}
</script>

<template>
  <div
    class="endge-tanstack-table"
    :data-paging="paging"
    :data-lazy="lazy ? 'true' : undefined"
    :style="{ '--endge-table-row-size': `${rowSize}px` }"
    @keydown="onTableKeydown"
  >
    <div class="endge-tanstack-table__toolbar">
      <div v-if="showRuntimeControls" class="endge-tanstack-table__runtime-controls">
        <input
          v-if="showSearch"
          class="endge-sfc-input endge-tanstack-table__search"
          type="search"
          :value="runtimeContext?.searchValue.value ?? ''"
          :placeholder="translateTableText('table.search.placeholder', 'Search…')"
          :aria-label="translateTableText('table.search.ariaLabel', 'Search table')"
          @input="updateSearchValue"
        >

        <button
          v-if="showFilters"
          type="button"
          class="endge-tanstack-button endge-tanstack-button--outline endge-tanstack-table__filter-toggle"
          :data-active="filtersVisible ? 'true' : undefined"
          :aria-expanded="filtersVisible"
          :aria-label="filtersVisible
            ? translateTableText('table.filters.hide', 'Hide filters')
            : translateTableText('table.filters.show', 'Show filters')"
          :title="filtersVisible
            ? translateTableText('table.filters.hide', 'Hide filters')
            : translateTableText('table.filters.show', 'Show filters')"
          @click="toggleFilters"
        >
          <Filter :size="15" />
        </button>
      </div>

      <div
        class="endge-tanstack-table__toolbar-meta"
        :class="{ 'endge-tanstack-table__toolbar-meta--after-controls': showRuntimeControls }"
      >
        <div class="endge-tanstack-table__summary">
          <span>{{ totalRowCount }}</span>
          <span class="endge-tanstack-table__summary-label">
            {{ translateTableText('table.summary.rows', 'rows') }}
          </span>
        </div>
        <TanStackTableColumnManager
          v-if="tableColumns.length > 1"
          :table="table"
          :translate="translateTableText"
        />
      </div>
    </div>

    <div
      v-if="filterRuntime"
      v-show="filtersVisible"
      class="endge-tanstack-table__runtime-filters"
    >
      <EndgeFilterRenderer :runtime="filterRuntime" />
    </div>

    <div
      ref="scrollRoot"
      v-bind="styleContract.grid.attrs"
      class="endge-tanstack-table__viewport"
      @scroll.passive="scheduleViewport('scroll')"
    >
      <table
        data-slot="table"
        data-virtualized="true"
        :data-row-count="totalRowCount"
        :data-page-row-count="tableRows.length"
        class="endge-tanstack-table__table"
        :style="{ width: tableWidth }"
      >
        <thead ref="headerRoot" v-bind="styleContract.header.attrs" class="endge-tanstack-table__header">
          <tr>
            <th
              v-for="header in flatHeaders"
              :key="header.id"
              v-bind="isSelectionColumn(header.column) ? {} : getColumnDescriptor(header.column).styleSurfaces.headerCell.attrs"
              class="endge-tanstack-table__head"
              :class="{
                'endge-tanstack-table__head--pinned': header.column.getIsPinned(),
                'endge-tanstack-table__selection-head': isSelectionColumn(header.column),
              }"
              :style="getPinnedStyle(header.column)"
              @contextmenu="isSelectionColumn(header.column) ? undefined : openColumnMenu(header.column, $event, 'point')"
            >
              <input
                v-if="isSelectionColumn(header.column) && selectionMode === 'multiple'"
                class="endge-tanstack-checkbox endge-tanstack-table__selection-input"
                type="checkbox"
                :checked="allVisibleRowsSelected"
                :indeterminate="someVisibleRowsSelected"
                :aria-label="translateTableText('table.selection.visibleRows', 'Select visible rows')"
                @click.stop
                @change="handleVisibleSelectionChange"
              >
              <button
                v-else-if="!isSelectionColumn(header.column)"
                type="button"
                class="endge-tanstack-table__sort"
                :class="{ 'endge-tanstack-table__sort--enabled': header.column.getIsSorted() }"
                :disabled="!header.column.getCanSort() && !resolveColumnMenu(getColumnDescriptor(header.column))"
                @click="onColumnHeaderClick(header.column, $event)"
              >
                <span v-bind="getColumnDescriptor(header.column).styleSurfaces.headerContent.attrs" class="endge-tanstack-table__head-title">
                  <FlexRender :render="header.column.columnDef.header" :props="header.getContext()" />
                </span>
                <span v-if="header.column.getCanSort()" class="endge-tanstack-table__sort-icon">
                  <ArrowUp v-if="header.column.getIsSorted() === 'asc'" :size="14" />
                  <ArrowDown v-else-if="header.column.getIsSorted() === 'desc'" :size="14" />
                  <ChevronsUpDown v-else :size="14" />
                  <span v-if="getSortIndex(header.column.id) != null && sorting.length > 1" class="endge-tanstack-table__sort-index">
                    {{ getSortIndex(header.column.id) }}
                  </span>
                </span>
              </button>
              <div
                v-if="header.column.getCanResize()"
                class="endge-tanstack-table__resizer"
                :class="{ 'endge-tanstack-table__resizer--active': header.column.getIsResizing() }"
                @mousedown="header.getResizeHandler()($event)"
                @touchstart="header.getResizeHandler()($event)"
                @dblclick="header.column.resetSize()"
              />
            </th>
          </tr>
        </thead>

        <tbody
          v-bind="styleContract.body.attrs"
          class="endge-tanstack-table__body"
          :style="{ height: `${virtualBodyHeight}px` }"
        >
          <tr
            v-for="virtualRow in virtualRows"
            :key="String(virtualRow.virtualItem.key)"
            v-bind="getRowAttrs(virtualRow.styledRow, virtualRow.row.id)"
            :data-index="virtualRow.rowIndex"
            :data-row-key="virtualRow.row.id"
            class="endge-tanstack-table__row"
            :class="[getRowClass(virtualRow.styledRow), {
              'endge-tanstack-table__row--selected': selectedRowIds.has(virtualRow.row.id),
              'endge-tanstack-table__row--multi-selected': selectionMode === 'multiple' && selectedRowIds.has(virtualRow.row.id),
            }]"
            :style="getVirtualRowStyle(virtualRow.virtualItem)"
            :tabindex="rowSelectionEnabled ? 0 : -1"
            :aria-selected="rowSelectionEnabled ? selectedRowIds.has(virtualRow.row.id) : undefined"
            @click="onRowClick(virtualRow, $event)"
            @dblclick="activateRow(virtualRow, $event)"
            @contextmenu="requestRowContextMenu(virtualRow, $event)"
            @keydown="onRowKeydown(virtualRow, $event)"
          >
            <td
              v-for="cell in getStableVisibleCells(virtualRow.row)"
              :key="cell.id"
              v-bind="isSelectionColumn(cell.column) ? {} : getCellAttrs(virtualRow.styledRow, getColumnDescriptor(cell.column), getCellStates(virtualRow.row.id, cell.column.id))"
              class="endge-tanstack-table__cell"
              :class="{
                'endge-tanstack-table__cell--pinned': cell.column.getIsPinned(),
                'endge-tanstack-table__selection-cell': isSelectionColumn(cell.column),
                'endge-tanstack-table__cell--selected': isCellSelected(virtualRow.row.id, cell.column.id),
              }"
              :style="getPinnedStyle(cell.column)"
              :tabindex="cellSelectionMode === 'single' && !isSelectionColumn(cell.column) ? 0 : undefined"
              :aria-selected="cellSelectionMode === 'single' && !isSelectionColumn(cell.column) ? isCellSelected(virtualRow.row.id, cell.column.id) : undefined"
              @click="onCellClick(virtualRow, cell, $event)"
              @keydown="onCellKeydown(virtualRow, cell, $event)"
            >
              <input
                v-if="isSelectionColumn(cell.column)"
                class="endge-tanstack-checkbox endge-tanstack-table__selection-input"
                :class="{ 'endge-tanstack-table__selection-input--single': selectionMode === 'single' }"
                :type="selectionMode === 'single' ? 'radio' : 'checkbox'"
                :name="selectionMode === 'single' ? `endge-table-selection-${tableId || boundaryId}` : undefined"
                :checked="selectedRowIds.has(virtualRow.row.id)"
                :aria-label="translateTableText('table.selection.row', 'Select row')"
                @click.stop
                @change="handleSelectionControlChange(virtualRow.row, $event)"
              >
              <RenderTableCell
                v-else
                :cell="cell"
                :render-version="renderVersion"
                :render-cell="renderCell"
                :styled-row="virtualRow.styledRow"
                :row-index="virtualRow.rowIndex"
              />
            </td>
          </tr>
          <tr v-if="tableRows.length === 0">
            <td :colspan="visibleColumnCount" class="endge-tanstack-table__empty">
              {{ translateTableText('table.empty', 'No data') }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer
      v-if="paging === 'pages'"
      class="endge-tanstack-table__pagination"
      :aria-label="translateTableText('table.pagination.ariaLabel', 'Table pagination')"
    >
      <div class="endge-tanstack-table__pagination-controls">
        <label class="endge-tanstack-table__page-size">
          <span>{{ translateTableText('table.pagination.rowsPerPage', 'Rows per page') }}</span>
          <span class="endge-tanstack-table__page-size-select">
            <select
              :value="pagination.pageSize"
              :aria-label="translateTableText('table.pagination.rowsPerPage', 'Rows per page')"
              @change="setPageSize"
            >
              <option v-for="size in pageSizeOptions" :key="size" :value="size">
                {{ size }}
              </option>
            </select>
          </span>
        </label>

        <span class="endge-tanstack-table__page-label">
          {{ translateTableText('table.pagination.pageOf', 'Page {current} of {total}', {
            current: currentPage,
            total: pageCount,
          }) }}
        </span>

        <div class="endge-tanstack-table__page-buttons">
          <button
            type="button"
            :aria-label="translateTableText('table.pagination.firstPage', 'First page')"
            :disabled="!table.getCanPreviousPage()"
            @click="table.setPageIndex(0)"
          >
            <ChevronsLeft :size="16" />
          </button>
          <button
            type="button"
            :aria-label="translateTableText('table.pagination.previousPage', 'Previous page')"
            :disabled="!table.getCanPreviousPage()"
            @click="table.previousPage()"
          >
            <ChevronLeft :size="16" />
          </button>
          <button
            type="button"
            :aria-label="translateTableText('table.pagination.nextPage', 'Next page')"
            :disabled="!table.getCanNextPage()"
            @click="table.nextPage()"
          >
            <ChevronRight :size="16" />
          </button>
          <button
            type="button"
            :aria-label="translateTableText('table.pagination.lastPage', 'Last page')"
            :disabled="!table.getCanNextPage()"
            @click="table.setPageIndex(pageCount - 1)"
          >
            <ChevronsRight :size="16" />
          </button>
        </div>
      </div>
    </footer>
  </div>
</template>
