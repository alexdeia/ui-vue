import type { ComponentSFCProgramPayload, EndgeRuntimeContextSnapshot, ProgramArtifact } from '@endge/core'
import type { EndgeTanStackTableColumn } from '@/ui/table/tanstack-table.types'
import {
  compileComponentSFC,
  Endge,
  ENDGE_SFC_RENDER_ADAPTER_PROTOCOL,
  ENDGE_SFC_RENDER_ADAPTER_PROTOCOL_VERSION,
  ENDGE_SFC_RENDER_ADAPTER_REQUIRED_KEYS,
} from '@endge/core'
import { bench, describe } from 'vitest'
import { h } from 'vue'
import { NativeVueSFCAdapter } from '@/services/render/sfc/native-vue-sfc-adapter'
import { createSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import { renderSFCNodes } from '@/ui/render/sfc/SFCRender_Node'
import { compareTableRows } from '@/ui/table/tanstack-table-sort'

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

const BENCH_RUNTIME_CONTEXT: Readonly<EndgeRuntimeContextSnapshot> = Object.freeze({
  workspace: null,
  facets: {},
  user: null,
  locale: 'ru',
  theme: 'light',
  timezone: 'local',
  config: Object.freeze({}) as EndgeRuntimeContextSnapshot['config'],
  input: {
    keyboard: {
      platform: 'unknown' as const,
      modifiers: {
        ctrl: false,
        shift: false,
        alt: false,
        meta: false,
        mod: false,
        altGraph: false,
      },
      held: {
        key: [],
        code: [],
      },
    },
  },
})

function makeCellArtifact(identity: string): ProgramArtifact<ComponentSFCProgramPayload> {
  const compiled = compileComponentSFC(`
    <script setup lang="ts">
    defineProps<{ value: string }>()
    </script>
    <template><Text>{{ value }}</Text></template>
  `)
  const { diagnostics, metadata, ...payload } = compiled
  return {
    ref: { entityType: 'component-sfc', id: identity, identity },
    sourceHash: identity,
    compilerVersion: 'bench',
    status: 'valid',
    diagnostics,
    dependencies: [],
    capabilities: ['compilable', 'runnable', 'renderable'],
    metadata,
    payload: payload as unknown as ComponentSFCProgramPayload,
  }
}

const COLUMN_COUNT = 33
const cellIdentities = Array.from({ length: COLUMN_COUNT }, (_, index) => `bench-cell-${index}`)

const gridTemplate = cellIdentities
  .map((identity, index) => `<Component is="${identity}" :value="row.c${index}" />`)
  .join('\n')

const gridSfc = compileComponentSFC(`
  <script setup lang="ts">
  defineProps<{ rows: Array<Record<string, string>> }>()
  </script>
  <template>
    <Box v-for="row in rows" :key="row.id">
      ${gridTemplate}
    </Box>
  </template>
`)

const rows100 = Array.from({ length: 100 }, (_, rowIndex) => {
  const row: Record<string, string> = {
    id: String(rowIndex),
    flight: `SU-${String((rowIndex * 37) % 1000).padStart(3, '0')}`,
  }
  for (let col = 0; col < COLUMN_COUNT; col++) {
    row[`c${col}`] = `R${rowIndex}C${col}`
  }
  return row
})

const rows1000 = Array.from({ length: 1000 }, (_, rowIndex) => ({
  id: String(rowIndex),
  flight: `SU-${String((rowIndex * 37) % 1000).padStart(3, '0')}`,
  route: { origin: `APT-${(rowIndex * 13) % 50}` },
}))

const naturalColumn = {
  key: 'flight',
  sort: { sortable: true, comparator: 'natural', paths: ['flight'] },
} as unknown as EndgeTanStackTableColumn

const nestedTextColumn = {
  key: 'route',
  sort: { sortable: true, comparator: 'text', paths: ['route.origin'] },
} as unknown as EndgeTanStackTableColumn

describe('бенчмарки рендера вложенных Component и сортировки Table', () => {
  const setupProgram = () => {
    Endge.program.beginCompile('bench')
    for (const identity of cellIdentities) {
      Endge.program.addArtifact(makeCellArtifact(identity), () => true)
    }
  }
  const teardownProgram = () => {
    Endge.program.clear()
  }

  bench('100 rows x 33 nested <Component> cells (cached per render pass)', () => {
    const context = createSFCVueRenderContext(
      { rows: rows100 },
      1,
      null,
      gridSfc.ir,
      ['bench-grid'],
      'bench',
      [],
      null,
      null,
      null,
      'default',
      null,
      [],
      { context: BENCH_RUNTIME_CONTEXT },
    )
    renderSFCNodes(h, gridSfc.ir!.template.roots, context)
  }, { time: 500, warmupTime: 100, setup: setupProgram, teardown: teardownProgram })

  bench('sort 100 rows (natural comparator, cached Intl.Collator)', () => {
    rows100.slice().sort((left, right) => compareTableRows(left, right, naturalColumn))
  }, { time: 500, warmupTime: 100 })

  bench('sort 1000 rows (natural comparator, cached Intl.Collator)', () => {
    rows1000.slice().sort((left, right) => compareTableRows(left, right, naturalColumn))
  }, { time: 500, warmupTime: 100 })

  bench('sort 1000 rows (nested dot-path text comparator, cached Intl.Collator)', () => {
    rows1000.slice().sort((left, right) => compareTableRows(left, right, nestedTextColumn))
  }, { time: 500, warmupTime: 100 })
})
