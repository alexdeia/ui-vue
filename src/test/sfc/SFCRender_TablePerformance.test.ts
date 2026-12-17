// @vitest-environment jsdom
import type { ComponentSFCTableSortComparator, RuntimeCollectionProjectionBatchPatch, TableEventMap } from '@endge/core'
import type { SFCVueRuntimeStateController } from '@/services/render/sfc/sfc-vue-render.type'
import type { EndgeTanStackTableColumn } from '@/ui/table/tanstack-table.types'
import { compileComponentSFC, Endge, ENDGE_SFC_RENDER_ADAPTER_PROTOCOL, ENDGE_SFC_RENDER_ADAPTER_PROTOCOL_VERSION, ENDGE_SFC_RENDER_ADAPTER_REQUIRED_KEYS } from '@endge/core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { NativeVueSFCAdapter } from '@/services/render/sfc/native-vue-sfc-adapter'
import { createSFCVueBoundaryRegistry, SFCVueBoundaryRegistryKey } from '@/ui/render/sfc/SFCRender_BoundaryRegistry'
import { createSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import { renderSFCNode } from '@/ui/render/sfc/SFCRender_Node'
import { normalizeSFCTableRows } from '@/ui/render/sfc/SFCRender_Table'
import { createSFCTableColumnStyleSurfaces, createSFCTableStyleContract } from '@/ui/render/sfc/SFCRender_TableStyle'
import TanStackSfcDataTable from '@/ui/table/TanStackSfcDataTable.vue'

beforeAll(() => {
  if (!Endge.uiRegistry.adapters.has(NativeVueSFCAdapter.id)) {
    Endge.uiRegistry.adapters.register(NativeVueSFCAdapter)
  }
  Endge.uiRegistry.adapters.activate({
    id: NativeVueSFCAdapter.id,
    protocol: ENDGE_SFC_RENDER_ADAPTER_PROTOCOL,
    protocolVersion: ENDGE_SFC_RENDER_ADAPTER_PROTOCOL_VERSION,
    renderer: 'vue',
    requiredRendererKeys: ENDGE_SFC_RENDER_ADAPTER_REQUIRED_KEYS,
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeColumns(
  defs: Array<{
    key: string
    title?: string
    sortable?: boolean
    comparator?: ComponentSFCTableSortComparator
    paths?: string[]
  }>,
  styleContract = createSFCTableStyleContract(createSFCVueRenderContext({})),
): EndgeTanStackTableColumn[] {
  const surfaces = createSFCTableColumnStyleSurfaces(styleContract, defs.length)
  return defs.map((def, index) => ({
    index,
    key: def.key,
    title: def.title ?? def.key,
    width: 120,
    minWidth: 64,
    maxWidth: 600,
    pinnable: false,
    alignment: { horizontal: 'left', vertical: 'middle' },
    sort: def.sortable === false
      ? null
      : {
          sortable: true,
          comparator: def.comparator ?? 'natural',
          paths: def.paths ?? [def.key],
        },
    cellNode: null,
    cellNodes: [],
    styleSurfaces: surfaces[index]!,
  }))
}

function createMemoryRuntimeState(): {
  controller: SFCVueRuntimeStateController
  setSpy: ReturnType<typeof vi.fn>
  store: Map<string, unknown>
} {
  const store = new Map<string, unknown>()
  const setSpy = vi.fn((entityKey: string, section: string, value: unknown) => {
    store.set(`${entityKey}:${section}`, value)
  })
  const controller: SFCVueRuntimeStateController = {
    runtimeId: 'table-perf-test',
    storageKey: 'table-perf-test',
    get: <T>(entityKey: string, section: string, fallback: T) => {
      const key = `${entityKey}:${section}`
      return store.has(key) ? store.get(key) as T : fallback
    },
    set: setSpy as SFCVueRuntimeStateController['set'],
    remove: (entityKey: string, section?: string) => {
      if (section) {
        store.delete(`${entityKey}:${section}`)
      }
      else {
        for (const key of [...store.keys()]) {
          if (key.startsWith(`${entityKey}:`)) {
            store.delete(key)
          }
        }
      }
    },
    clear: () => store.clear(),
  }
  return { controller, setSpy, store }
}

describe('производительность и ручная сортировка TanStackSfcDataTable', () => {
  it('normalizeSFCTableRows сохраняет ссылку массива plain-объектов и нормализует примитивы', () => {
    const plainRows = [{ id: 1, code: 'SU-100' }, { id: 2, code: 'SU-200' }]
    expect(normalizeSFCTableRows(plainRows)).toBe(plainRows)

    const mixedRows = ['raw', { id: 2 }]
    expect(normalizeSFCTableRows(mixedRows)).toEqual([
      { id: 0, value: 'raw' },
      { id: 2 },
    ])
  })

  it('не сбрасывает scrollTop, не пишет pagination в runtimeState и перерисовывает ячейки при renderVersion++ без смены source', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: String(index + 1),
      code: `SU-${String(30 - index).padStart(2, '0')}`,
    }))
    const renderVersion = ref(1)
    const externalPrefix = ref('A')
    const { controller, setSpy } = createMemoryRuntimeState()
    const styleContract = createSFCTableStyleContract(createSFCVueRenderContext({}))

    const app = createApp({
      render: () => {
        const prefix = externalPrefix.value
        const freshColumns = makeColumns([{ key: 'code', title: 'Code', sortable: true }], styleContract)
        return h(TanStackSfcDataTable, {
          boundaryId: 'tbl-rv',
          tableId: 'tbl-rv',
          runtimeState: controller,
          columns: freshColumns,
          source: rows,
          rowsRevision: 1,
          styleContract,
          rowKey: 'id',
          sortMode: 'multiple',
          pinMode: 'disabled',
          columnMenu: { mode: 'disabled', menu: null, diagnostics: [] },
          defaultSort: [{ key: 'code', direction: 'asc' }],
          defaultPin: [],
          defaultHidden: [],
          rowSize: 32,
          paging: 'pages',
          pageSize: 25,
          renderVersion: renderVersion.value,
          renderCell: (_column, row) => h('span', { class: 'cell-out' }, `${prefix}:${String(row.code)}`),
        })
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    try {
      app.mount(container)
      await nextTick()
      await nextTick()

      const viewport = container.querySelector<HTMLElement>('.endge-tanstack-table__viewport')!
      viewport.scrollTop = 120
      setSpy.mockClear()

      const collatorSpy = vi.spyOn(Intl, 'Collator')

      externalPrefix.value = 'B'
      renderVersion.value += 1
      await nextTick()
      await nextTick()

      expect(viewport.scrollTop).toBe(120)
      expect(setSpy.mock.calls.filter(([, section]) => section === 'pagination')).toHaveLength(0)
      expect(collatorSpy).not.toHaveBeenCalled()
      expect(container.querySelector('.cell-out')?.textContent).toBe('B:SU-01')
    }
    finally {
      app.unmount()
      container.remove()
    }
  })

  it('не создаёт Intl.Collator на каждое сравнение при клиентской сортировке', async () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      id: String(index),
      code: `FL-${(index * 17) % 40}`,
      nested: { label: `Item ${(index * 13) % 40}` },
      amount: index % 5 === 0 ? `N-${index}` : (40 - index),
    }))
    const styleContract = createSFCTableStyleContract(createSFCVueRenderContext({}))
    const columns = makeColumns([
      { key: 'code', title: 'Code', sortable: true, comparator: 'natural' },
      { key: 'nested', title: 'Nested', sortable: true, comparator: 'text', paths: ['nested.label'] },
      { key: 'amount', title: 'Amount', sortable: true, comparator: 'number' },
    ], styleContract)

    const collatorSpy = vi.spyOn(Intl, 'Collator')

    const app = createApp({
      render: () => h(TanStackSfcDataTable, {
        boundaryId: 'tbl-sort',
        tableId: 'tbl-sort',
        runtimeState: null,
        columns,
        source: rows,
        styleContract,
        rowKey: 'id',
        sortMode: 'single',
        pinMode: 'disabled',
        columnMenu: { mode: 'disabled', menu: null, diagnostics: [] },
        defaultSort: [{ key: 'code', direction: 'asc' }],
        defaultPin: [],
        defaultHidden: [],
        rowSize: 32,
        paging: 'pages',
        pageSize: 50,
        renderVersion: 1,
        renderCell: (column, row) => String(column.key === 'nested' ? (row.nested as any).label : row[column.key]),
      }),
    })

    const container = document.createElement('div')
    document.body.append(container)
    try {
      app.mount(container)
      await nextTick()

      const renderedCodes = [...container.querySelectorAll('tbody tr td:first-child')]
        .map(cell => cell.textContent?.trim())
      expect(renderedCodes.slice(0, 5)).toEqual(['FL-0', 'FL-1', 'FL-2', 'FL-3', 'FL-4'])

      // Переключаем сортировку на текстовую (nested.label) и числовую (amount).
      const sortButtons = container.querySelectorAll<HTMLButtonElement>('.endge-tanstack-table__sort')
      sortButtons[1]!.click()
      await nextTick()
      sortButtons[2]!.click()
      await nextTick()

      expect(collatorSpy).not.toHaveBeenCalled()
    }
    finally {
      app.unmount()
      container.remove()
    }
  })

  it('поддерживает manualSorting: сохраняет серверный порядок строк, индикаторы заголовков и событие sortChanged', async () => {
    const compiled = compileComponentSFC(`
      <script setup lang="ts">
      defineProps<{ rows: Array<{ id: string, code: string }> }>()
      </script>
      <template>
        <Table :rows="rows" row-key="id" manual-sorting default-sort="code:asc">
          <Column key="code" title="Code" sortable />
        </Table>
      </template>
    `)
    expect(compiled.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    const tableVNode = renderSFCNode(h, compiled.ir!.template.roots[0]!, createSFCVueRenderContext({
      rows: [{ id: '1', code: 'Z-9' }],
    }))
    const tanStackVNode = (tableVNode as any).children?.[0]
    expect(tanStackVNode?.props?.manualSorting).toBe(true)

    const rows = [
      { id: '1', code: 'Z-9' },
      { id: '2', code: 'A-1' },
      { id: '3', code: 'M-5' },
    ]
    const sortEvents: Array<TableEventMap['sortChanged']> = []
    const eventBoundary = {
      routeChild: (_source: unknown, name: string, payload: unknown) => {
        if (name === 'sortChanged') {
          sortEvents.push(payload as TableEventMap['sortChanged'])
        }
      },
    } as any
    const styleContract = createSFCTableStyleContract(createSFCVueRenderContext({}))
    const columns = makeColumns([{ key: 'code', title: 'Code', sortable: true }], styleContract)

    const app = createApp({
      render: () => h(TanStackSfcDataTable, {
        boundaryId: 'tbl-manual',
        tableId: 'tbl-manual',
        eventBoundary,
        runtimeState: null,
        columns,
        source: rows,
        styleContract,
        rowKey: 'id',
        sortMode: 'single',
        manualSorting: true,
        pinMode: 'disabled',
        columnMenu: { mode: 'disabled', menu: null, diagnostics: [] },
        defaultSort: [{ key: 'code', direction: 'asc' }],
        defaultPin: [],
        defaultHidden: [],
        rowSize: 32,
        paging: 'pages',
        pageSize: 25,
        renderVersion: 1,
        renderCell: (_column, row) => String(row.code),
      }),
    })

    const container = document.createElement('div')
    document.body.append(container)
    try {
      app.mount(container)
      await nextTick()

      // Серверный порядок не должен меняться клиентским компаратором.
      const codes = [...container.querySelectorAll('tbody tr td')].map(cell => cell.textContent?.trim())
      expect(codes).toEqual(['Z-9', 'A-1', 'M-5'])

      // Индикатор сортировки в заголовке активен, кнопка не задизейблена.
      const sortButton = container.querySelector<HTMLButtonElement>('.endge-tanstack-table__sort')!
      expect(sortButton.disabled).toBe(false)
      expect(sortButton.classList.contains('endge-tanstack-table__sort--enabled')).toBe(true)
      expect(container.querySelector('.endge-tanstack-table__sort-icon svg')).not.toBeNull()

      // Клик по заголовку меняет состояние сортировки и публикует sortChanged, не пересортировывая строки.
      sortButton.click()
      await nextTick()
      expect(sortEvents).toEqual([
        {
          tableId: 'tbl-manual',
          sort: [{ columnKey: 'code', direction: 'desc' }],
        },
      ])
      const codesAfterClick = [...container.querySelectorAll('tbody tr td')].map(cell => cell.textContent?.trim())
      expect(codesAfterClick).toEqual(['Z-9', 'A-1', 'M-5'])
    }
    finally {
      app.unmount()
      container.remove()
    }
  })

  it('применяет collection-projection-batch в applyRuntimePatch без сброса scrollTop', async () => {
    const registry = createSFCVueBoundaryRegistry()
    const rows = shallowRef([
      { id: '1', code: 'A-1' },
      { id: '2', code: 'B-2' },
      { id: '3', code: 'C-3' },
    ])
    const styleContract = createSFCTableStyleContract(createSFCVueRenderContext({}))
    const columns = makeColumns([{ key: 'code', title: 'Code', sortable: false }], styleContract)

    const app = createApp({
      setup() {
        return () => h(TanStackSfcDataTable, {
          boundaryId: 'tbl-batch',
          tableId: 'tbl-batch',
          runtimeState: null,
          columns,
          source: rows.value,
          styleContract,
          rowKey: 'id',
          sortMode: 'disabled',
          pinMode: 'disabled',
          columnMenu: { mode: 'disabled', menu: null, diagnostics: [] },
          defaultSort: [],
          defaultPin: [],
          defaultHidden: [],
          rowSize: 32,
          paging: 'pages',
          pageSize: 25,
          renderVersion: 1,
          renderCell: (_column, row) => String(row.code),
        })
      },
    })
    app.provide(SFCVueBoundaryRegistryKey, registry)

    const container = document.createElement('div')
    document.body.append(container)
    try {
      app.mount(container)
      await nextTick()

      const viewport = container.querySelector<HTMLElement>('.endge-tanstack-table__viewport')!
      viewport.scrollTop = 80

      const batchPatch: RuntimeCollectionProjectionBatchPatch = {
        kind: 'collection-projection-batch',
        boundaryId: 'tbl-batch',
        boundaryType: 'table',
        sourcePath: 'rows',
        items: [
          { itemIndex: 0, itemKey: '1', itemSnapshot: { id: '1', code: 'A-1-UPD' }, changedPaths: [['code']] },
          { itemIndex: null, itemKey: '2', itemSnapshot: null, changedPaths: [] },
          { itemIndex: 1, itemKey: '4', itemSnapshot: { id: '4', code: 'D-4' }, changedPaths: [] },
        ],
        affectedProjections: [],
        events: [],
        node: {} as any,
      }

      const applied = await registry.applyPatch(batchPatch)
      await nextTick()

      expect(applied).toBe(true)
      expect(viewport.scrollTop).toBe(80)
      const rendered = [...container.querySelectorAll('tbody tr td')].map(cell => cell.textContent?.trim())
      expect(rendered).toEqual(['A-1-UPD', 'D-4', 'C-3'])
    }
    finally {
      app.unmount()
      container.remove()
    }
  })

  it('дебаунсит persistTableState("size") при ресайзе колонки и сбрасывает отложенную запись при unmount', async () => {
    vi.useFakeTimers()
    const { controller, setSpy } = createMemoryRuntimeState()
    const styleContract = createSFCTableStyleContract(createSFCVueRenderContext({}))
    const columns = makeColumns([{ key: 'code', title: 'Code', sortable: false }], styleContract)

    const app = createApp({
      render: () => h(TanStackSfcDataTable, {
        boundaryId: 'tbl-resize',
        tableId: 'tbl-resize',
        runtimeState: controller,
        columns,
        source: [{ id: '1', code: 'A-1' }],
        styleContract,
        rowKey: 'id',
        sortMode: 'disabled',
        pinMode: 'disabled',
        columnMenu: { mode: 'disabled', menu: null, diagnostics: [] },
        defaultSort: [],
        defaultPin: [],
        defaultHidden: [],
        rowSize: 32,
        paging: 'pages',
        pageSize: 25,
        renderVersion: 1,
        renderCell: (_column, row) => String(row.code),
      }),
    })

    const container = document.createElement('div')
    document.body.append(container)
    let mounted = false
    try {
      app.mount(container)
      mounted = true
      await nextTick()
      setSpy.mockClear()

      const resizer = container.querySelector<HTMLElement>('.endge-tanstack-table__resizer')!
      resizer.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 180, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: 220, bubbles: true }))
      await nextTick()

      // Во время drag синхронных записей в runtimeState не должно быть.
      expect(setSpy.mock.calls.filter(([, section]) => section === 'size')).toHaveLength(0)

      // После 80 ms debounce пишется итоговый размер ровно один раз.
      vi.advanceTimersByTime(80)
      expect(setSpy.mock.calls.filter(([, section]) => section === 'size')).toHaveLength(1)

      // Второй drag + немедленный unmount до истечения таймера -> flush при unmount.
      setSpy.mockClear()
      resizer.dispatchEvent(new MouseEvent('mousedown', { clientX: 220, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 260, bubbles: true }))
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: 260, bubbles: true }))
      await nextTick()
      expect(setSpy.mock.calls.filter(([, section]) => section === 'size')).toHaveLength(0)

      app.unmount()
      mounted = false
      expect(setSpy.mock.calls.filter(([, section]) => section === 'size')).toHaveLength(1)
    }
    finally {
      if (mounted) {
        app.unmount()
      }
      container.remove()
    }
  })
})
