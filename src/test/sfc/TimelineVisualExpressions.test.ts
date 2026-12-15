import type { RComponentSFC_IR_ElementNode, TimelineGroupAppearance, TimelineMarkerSettings, TimelineRecipeLayout, TimelineRecipeTooltip, TimelineTooltipSettings } from '@endge/core'
import type { TimelineGroupInput, TimelineTaskInput, TimelineTaskRecipe, TimelineTaskRecipePrepareContext, TimelineTooltipHoverContext, TimelineTooltipSpec } from '@nova-lab/timeline'
import { applyTimelineRecipeStyle, compileComponentSFC, createTimelineTooltipDefinition, readTimelineMarkerSettings, readTimelineTooltipSettings, resolveTimelineRecipeStyle } from '@endge/core'
import { NovaAssets } from '@nova-lab/core'
import { describe, expect, it, vi } from 'vitest'
import { createSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import * as evaluator from '@/ui/render/sfc/SFCRender_Evaluator'
import { withTimelineExpressionContext } from '@/ui/timeline/timeline-expression-context'
import { compileTimelineGroupAppearance } from '@/ui/timeline/timeline-group-appearance'
import { compileTimelineMarkerExpressions, resolveTimelineMarkerSettings } from '@/ui/timeline/timeline-markers'
import { compileTimelinePresetRecipe, createRecipeAssets, createTimelineRecipeProfiles } from '@/ui/timeline/timeline-task-recipes'
import { measureTimelineTooltipRecipe } from '@/ui/timeline/timeline-tooltip-recipe'
import { prepareTimelineTooltips, timelineTooltipResolver } from '@/ui/timeline/timeline-tooltips'

const group = { id: 'g1', accent: '#123456', expanded: true, status: 'warning', width: 36 }
const wideTask = { id: 't1', groupId: group.id, kind: 'flight', startTime: 100, endTime: 300, delay: 40, highlight: true, lineHeight: 13, accent: '#facc15' }
const taskArea = 'task' as const
type SampleTask = TimelineTaskInput & { accent?: string | boolean, delay?: number, highlight?: boolean }

function makeLabel(fill = '#334155'): TimelineRecipeLayout {
  return {
    layout: {
      id: 'body',
      blockId: 'status',
      type: 'rect',
      fill,
      opacity: 0.8,
      appearance: {
        expressions: { fill: '$group?.accent', opacity: '(props.defaultOpacity) / 100', lineHeight: '$task.lineHeight' },
        rules: [
          { name: 'Приоритетная заливка', when: '$task.highlight === true', expressions: { fill: '$task.accent', opacity: '$task.unavailable' }, values: { opacity: 0.25 } },
          { name: 'Задержка', when: '$task.delay > 0', values: { fill: '#ef4444', bold: true }, expressions: { radius: '$task.delay / 10' } },
        ],
      },
      content: { type: 'text', value: `\${props.prefix} $task.id`, template: true, align: 'left', textStyle: { color: '#ffffff', size: 11 } },
    },
  }
}

function scopedTooltip(when: string | undefined, fill: string): TimelineRecipeTooltip {
  return {
    ...createTimelineTooltipDefinition('Scoped'),
    when,
    background: fill,
    expressions: { width: 'props.tooltipWidth', padding: '4', fill: '$timeline.pointer.x > 50 ? $group.accent : null' },
    content: { format: 'text', value: 'A tooltip' },
  }
}

function profilesFor() {
  const base = makeLabel()
  const baseTooltip = scopedTooltip('$timeline.pointer.blockId === "status"', '#334155')
  const variantTooltip = scopedTooltip('$timeline.pointer.taskZone === "end-edge"', '#854d0e')
  const chart = (['task', 'summary', 'background'] as const).map((target) => {
    const recipe: TimelineRecipeLayout = {
      ...base,
      tooltip: { ...baseTooltip, when: '$timeline.pointer.taskId === "t1"' },
      baseTooltip: { ...baseTooltip, when: 'false' },
      variants: [
        { id: 'paused', name: 'Paused', minWidthPx: 1, paused: true, recipe: makeLabel('#ffffff') },
        { id: 'wide', name: 'Wide', minWidthPx: 100, when: '$group?.expanded === true && $task.delay >= props.threshold', recipe: makeLabel('#14532d'), tooltip: variantTooltip },
        { id: 'second', name: 'Second', minWidthPx: 100, when: 'true', recipe: makeLabel('#581c87') },
      ],
    }
    return `<TimelineTaskRecipe id="${target}" target="${target}" kind="flight" :when="$task.delay >= 0" :recipe='${JSON.stringify(recipe).replaceAll('\'', '&apos;')}' />`
  }).join('\n')
  const source = `<script setup lang="ts">
  const props = defineProps<{ defaultOpacity: number, prefix: string, threshold: number, tooltipWidth: number }>()
</script>
<template><TimelineChart>${chart}</TimelineChart></template>`
  const compiled = compileComponentSFC(source)
  expect(compiled.diagnostics.filter(item => item.severity === 'error')).toEqual([])
  const root = compiled.ir!.template.roots[0] as RComponentSFC_IR_ElementNode
  let context = createSFCVueRenderContext({ defaultOpacity: 65, prefix: 'Рейс', threshold: 20, tooltipWidth: 240 })
  let groups: typeof group[] = [group]
  const profiles = createTimelineRecipeProfiles({}, {}, root.children as RComponentSFC_IR_ElementNode[], () => ({ data: { groups }, context }), NovaAssets, 'visual-expressions-test')!
  return {
    ...profiles,
    getContext: () => context,
    setContext: (value: Record<string, unknown>) => { context = createSFCVueRenderContext({ ...context.props, ...value }) },
    setGroups: (value: typeof group[]) => { groups = value },
  }
}

function recipeContext(recipe: TimelineTaskRecipe<TimelineGroupInput, TimelineTaskInput>, item: TimelineTaskInput, width: number) {
  const input = {
    x: 0,
    y: 0,
    width,
    height: 32,
    item,
    api: { timeToPx: (time: number) => time, pxPerMs: 1 },
  } as unknown as TimelineTaskRecipePrepareContext<TimelineGroupInput, TimelineTaskInput>
  return { ...input, prepared: recipe.prepare?.(input) }
}

function prepare(task: SampleTask, profile: NonNullable<ReturnType<typeof createTimelineRecipeProfiles>>['taskProfiles']['profiles'][string], width: number) {
  const variant = profile.variants?.find(item => !item.default
    && (item.minTaskWidthPx === undefined || width >= item.minTaskWidthPx)
    && (item.maxTaskWidthPx === undefined || width <= item.maxTaskWidthPx)
    && (item.when?.(task) ?? true))
  const recipe = (variant ?? profile).recipe!
  const ctx = recipeContext(recipe, task, width)
  const rect = recipe.rects![0]!
  const label = recipe.labels![0]!
  const read = (value: unknown) => typeof value === 'function' ? value(ctx) : value
  return { recipeId: recipe.recipeId, variantId: variant?.name, fill: read(rect.color), opacity: read(rect.opacity), radius: read(rect.radius), lineHeight: read(label.lineHeight), text: read(label.text), font: read(label.font) }
}

function hover(pointer: Partial<TimelineTooltipHoverContext<TimelineGroupInput, TimelineTaskInput>['pointer']> = {}): TimelineTooltipHoverContext<TimelineGroupInput, TimelineTaskInput> {
  return {
    task: wideTask,
    group,
    pointer: { area: taskArea, x: 40, y: 10, time: 120, taskId: wideTask.id, groupId: group.id, columnId: null, pointId: null, linkId: null, taskZone: 'body', dragAction: null, ...pointer },
    getSelection: () => ({ taskIds: [], task: null }),
  }
}

function tooltipBackground(spec: TimelineTooltipSpec | null | undefined) {
  return spec?.render({ x: 10, y: 10, width: 20, height: 20, placement: 'right', canvasWidth: 600, canvasHeight: 500 })[0]
}

describe('timeline contextual visual fields at runtime', () => {
  it('reuses task-only expressions across geometry changes and rechecks edits in place', () => {
    const node = compileTimelinePresetRecipe({
      id: 'load',
      recipe: {
        layout: {
          id: 'body',
          type: 'rect',
          fill: '#eeeeee',
          appearance: {
            rules: [
              { when: '$task.delay > 0', values: { fill: '#ff0000' } },
              { when: '$task.delay === 0', values: { fill: '#00ff00' } },
            ],
          },
        },
        variants: [{ id: 'wide', name: 'Wide', minWidthPx: 120, when: '$task.highlight', recipe: makeLabel() }],
      },
    }, ['defaultOpacity', 'prefix'], [])
    const context = createSFCVueRenderContext({ defaultOpacity: 50, prefix: 'F' })
    const profiles = createTimelineRecipeProfiles({}, {}, [node], () => ({ data: { groups: [group] }, context }), NovaAssets, 'cache')!
    const profile = profiles.taskProfiles.profiles['endge:recipe:load']!
    const task = { ...wideTask, highlight: false }
    const read = vi.spyOn(evaluator, 'evaluateSFCValue')
    try {
      const render = (width: number) => {
        const variant = profile.variants![0]!
        const recipe = width >= variant.minTaskWidthPx! && variant.when!(task) ? variant.recipe! : profile.recipe!
        const ctx = recipeContext(recipe, task, width)
        const rect = recipe.rects![0]!
        return [rect.width, rect.color].map(value => typeof value === 'function' ? value(ctx) : value)
      }
      expect(render(125)).toEqual([125, '#ff0000'])
      expect(read).toHaveBeenCalledTimes(3)
      read.mockClear()
      expect(render(160)).toEqual([160, '#ff0000'])
      expect(read).not.toHaveBeenCalled()
      task.delay = 0
      expect(render(160)).toEqual([160, '#00ff00'])
      expect(read).toHaveBeenCalledTimes(2)
      task.highlight = true
      expect(render(160)).toEqual([160, '#facc15'])
      expect(render(90)).toEqual([90, '#00ff00'])
    }
    finally {
      read.mockRestore()
    }
  })

  it('respects short-circuit evaluation and live task getters in profile conditions', () => {
    const node = compileTimelinePresetRecipe({
      id: 'load',
      when: '$task.highlight && $task.delay > 0',
      recipe: { layout: { id: 'body', type: 'rect', fill: '#eeeeee' } },
    }, [], [])
    const context = createSFCVueRenderContext({})
    const { select } = createTimelineRecipeProfiles({}, {}, [node], () => ({ data: {}, context }), NovaAssets, 'live')!
    if (typeof select !== 'function') {
      throw new TypeError('Expected a compiled profile selector')
    }
    const delay = vi.fn().mockReturnValueOnce(20).mockReturnValueOnce(0)
    const task = Object.defineProperty({ ...wideTask, highlight: false }, 'delay', { get: delay })
    expect(select(task)).toBe('default')
    expect(delay).not.toHaveBeenCalled()
    task.highlight = true
    expect(select(task)).toBe('endge:recipe:load')
    expect(select(task)).toBe('default')
    expect(delay).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['task', {}],
    ['summary', { showWhenGroup: 'collapsed' }],
    ['background', { type: 'background' }],
  ] as const)('compiles and renders the %s recipe and variant with the ordered field overrides', (target, fields) => {
    const profiles = profilesFor()
    const task = { ...wideTask, ...fields }
    const select = target === 'background' ? profiles.selectBackground! : profiles.select
    if (typeof select !== 'function') {
      throw new TypeError('Expected a compiled profile selector')
    }
    const rejected = { ...task, delay: -1 }
    expect(select(rejected)).toBe(target === 'background' ? 'flight' : 'default')
    const profile = profiles.taskProfiles.profiles[select(task)!]!
    expect(prepare(task, profile, 150)).toMatchObject({
      recipeId: target,
      variantId: 'wide',
      fill: '#facc15',
      opacity: 0.25,
      radius: 4,
      lineHeight: 13,
      text: 'Рейс t1',
      font: { weight: 'bold' },
    })
    expect(prepare(task, profile, 99)).toMatchObject({ variantId: undefined, fill: '#facc15' })
    expect(prepare({ ...task, accent: false }, profile, 150)).toMatchObject({ variantId: 'wide', fill: '#ef4444' })
    expect(prepare({ ...task, delay: 0, highlight: false }, profile, 150)).toMatchObject({ variantId: 'second', fill: '#123456', opacity: 0.65 })
    profiles.setContext({ defaultOpacity: 45, prefix: 'Обновлённый' })
    profiles.setGroups([{ ...group, accent: '#14b8a6' }])
    expect(prepare({ ...task, delay: 0, highlight: false }, profile, 150)).toMatchObject({
      fill: '#14b8a6',
      opacity: 0.45,
      text: 'Обновлённый t1',
    })
    expect(prepare({ ...task, groupId: null, delay: 0, highlight: false }, profile, 80)).toMatchObject({ fill: '#334155', opacity: 0.45 })
  })

  it('keeps condition-local texture colors ahead of base bindings and still reads legacy color rules', () => {
    const stripe = { type: 'stripe', background: '#334155', color: '#e2e8f0', angle: 45, width: 4 } as const
    const gradient = { type: 'linear-gradient', from: '#14532d', to: '#16a34a', angle: 0 } as const
    const block = {
      id: 'paint',
      type: 'rect' as const,
      fill: stripe,
      border: { color: '#000000', style: 'solid' as const, width: 2 },
    }
    const style = {
      expressions: { fillFirst: 'baseColor', stripeWidth: 'width', borderColor: 'baseColor' },
      colors: { borderColor: [{ when: 'legacy', color: '#facc15' }] },
      rules: [
        { name: 'Active gradient', when: 'gradient', texture: gradient, expressions: { fillFirst: 'invalid', fillAngle: 'angle' }, values: {} },
        { name: 'Later stripe', when: 'legacy', texture: stripe, values: {} },
      ],
    }
    const values: Record<string, unknown> = { baseColor: '#dc2626', gradient: true, legacy: true, width: 8, angle: 90, invalid: 'bad color' }
    const read = (source: string) => values[source]
    const active = applyTimelineRecipeStyle(block, resolveTimelineRecipeStyle(style, read))
    expect(active.fill).toEqual({ ...gradient, angle: 90 })
    expect(active.border?.color).toBe('#facc15')
    const base = applyTimelineRecipeStyle(block, resolveTimelineRecipeStyle(style, source => ['gradient', 'legacy'].includes(source) ? false : read(source)))
    expect(base.fill).toEqual({ ...stripe, background: '#dc2626', width: 8 })
    expect(base.border?.color).toBe('#dc2626')
  })

  it('preserves an authored preset selector when replacing just its recipe and field bindings', () => {
    const baseRecipe = compileTimelinePresetRecipe({ id: 'flight-style', recipe: makeLabel() }, [], [])
    const replacement = compileTimelinePresetRecipe({
      id: 'flight-style',
      recipe: { layout: { id: 'body', type: 'rect', fill: '#00aaff', appearance: { expressions: { fill: '$task.accent' } } } },
    }, [], [])
    const context = createSFCVueRenderContext({})
    const inheritedProfile = { recipe: {} }
    const result = createTimelineRecipeProfiles(
      { taskProfiles: { defaultProfileId: 'flight-style', resolveProfile: () => 'flight-style', profiles: { 'flight-style': inheritedProfile, 'unrelated': inheritedProfile } } },
      {},
      [baseRecipe],
      () => ({ data: { groups: [group] }, context }),
      NovaAssets,
      'replacement-expressions-test',
      [replacement],
    )!
    expect(result.taskProfiles.profiles.unrelated).toBe(inheritedProfile)
    const compiled = result.taskProfiles.profiles['flight-style']!.recipe!
    const ctx = recipeContext(compiled, wideTask, 150)
    const read = compiled.rects?.[0]?.color
    expect(typeof read === 'function' && read(ctx)).toBe('#facc15')
  })

  it('uses the cell value and group independently and keeps lower-priority fields after a matching rule', () => {
    const recipe: TimelineRecipeLayout = {
      layout: {
        id: 'cell',
        type: 'rect',
        fill: '#334155',
        appearance: { expressions: { fill: '$group.accent', opacity: '0.5', lineHeight: 'props.rowTextHeight' }, rules: [
          { when: '$group.status === "warning"', values: { opacity: 0.35 }, expressions: { fill: '$value === "Ready" ? "#18a558" : null' } },
          { when: 'true', values: { textColor: '#facc15' } },
        ] },
        content: { type: 'text', value: '$value', template: true, align: 'left' },
      },
    }
    const appearance: TimelineGroupAppearance = {
      status: { base: { color: '#ef4444' }, cellRecipe: { enabled: true, layout: {
        layout: { id: 'base-cell', type: 'rect', fill: '#444444' },
        variants: [
          { id: 'paused', name: 'Paused', paused: true, when: 'true', recipe },
          { id: 'wide', name: 'Wide', minWidthPx: 90, when: '$value === "Ready"', recipe },
        ],
      } } },
    }
    const columns = compileTimelineGroupAppearance(appearance, () => createSFCVueRenderContext({ rowTextHeight: 13 }))
    const data = 'Ready'
    const cell = { x: 0, y: 0, width: 150, height: 30, group, data, color: '#ef4444', selected: false, hovered: false }
    const selected = columns.resolveCell('status', group, data, cell.width)!
    expect(selected.variantId).toBe('wide')
    expect(selected.rendering?.content(cell)).toMatchObject([
      { type: 'rect', color: '#18a558', opacity: 0.35 },
      { type: 'text', text: 'Ready', color: '#facc15', lineHeight: 13 },
    ])
    expect(selected.rendering?.content({ ...cell, data: 'Unrecognized' })?.[0]).toMatchObject({ color: '#123456', opacity: 0.35 })
    expect(columns.resolveCell('status', group, data, 80)?.variantId).toBeNull()
    expect(columns.resolveCell('status', group, null, 150)?.variantId).toBeNull()
  })

  it('tries variant, recipe, then area rule and invalidates style reads on the same pointer target', () => {
    const profiles = profilesFor()
    const id = typeof profiles.select === 'function' ? profiles.select(wideTask)! : profiles.select
    const global = createTimelineTooltipDefinition('Global')
    const settings: TimelineTooltipSettings = readTimelineTooltipSettings({ rules: [
      { ...global, id: 'paused', background: '#ffffff', area: 'task', when: 'true', paused: true },
      { ...global, id: 'other-area', background: '#000000', area: 'group-header', when: 'true' },
      { ...global, id: 'global-task', background: '#ea580c', area: 'task', when: 'true', content: { format: 'text', value: 'Global tooltip' } },
    ] })
    const prepared = prepareTimelineTooltips(settings, [], [])
    const resolve = timelineTooltipResolver(prepared, profiles.getContext, createRecipeAssets(NovaAssets, 'tooltip-expressions-test'), profiles.tooltips)
    const profile = { id, recipeId: 'task', variantId: 'wide' }
    const getTaskProfile = () => profile
    const base = { ...hover(), getTaskProfile, getTaskBlockId: () => 'status' }
    expect(tooltipBackground(resolve({ ...base, pointer: { ...base.pointer, taskZone: 'end-edge' } }))).toMatchObject({ color: '#854d0e', width: 240 })
    const sameHit = { ...base, pointer: { ...base.pointer, taskZone: 'end-edge' as const } }
    expect(tooltipBackground(resolve({ ...sameHit, getTaskProfile: () => ({ ...profile, variantId: 'second' }) })))
      .toMatchObject({ color: '#334155', width: 240 })
    expect(tooltipBackground(resolve(base))).toMatchObject({ color: '#334155', width: 240 })
    expect(tooltipBackground(resolve({ ...base, pointer: { ...base.pointer, x: 75 } }))).toMatchObject({ color: '#123456', width: 240 })
    expect(tooltipBackground(resolve({ ...base, pointer: { ...base.pointer, taskId: 'unknown' } }))).toMatchObject({ color: '#ea580c', width: 280 })
  })

  it('sizes the tooltip preview using the condition being edited even when the sample does not match it', () => {
    const content = {
      format: 'layout' as const,
      recipe: {
        layout: {
          id: 'body',
          type: 'rect' as const,
          fill: 'transparent',
          content: { type: 'text' as const, align: 'left' as const, value: 'Первая строка\nВторая строка' },
          appearance: { rules: [{ when: 'false', values: { lineHeight: 30 } }] },
        },
      },
    }
    const base = measureTimelineTooltipRecipe(content, 200, () => false, {})
    const preview = measureTimelineTooltipRecipe(content, 200, () => false, {}, 4096, { body: { lineHeight: 30 } })
    expect(preview.height).toBeGreaterThan(base.height)
    expect(preview.text('body')?.textStyle?.lineHeight).toBe(30)
    expect(preview.geometry.rectangles.body?.height).toBe(preview.height)
    const fixed = { ...content, height: 80, heightExpression: 'height' }
    expect(measureTimelineTooltipRecipe(fixed, 200, () => 110, {}).height).toBe(110)
    expect(measureTimelineTooltipRecipe(fixed, 200, () => '110px', {}).height).toBe(80)
  })

  it('passes the value of the hovered column cell and falls through to global headers', () => {
    const local = {
      ...scopedTooltip(undefined, '#cbd5e1'),
      expressions: { width: '$value === "Ready" ? 200 : 190', fill: '$value === "Ready" ? "#16a34a" : "#2563eb"' },
    }
    const columns = compileTimelineGroupAppearance({
      status: { cellRecipe: { enabled: true, layout: { ...makeLabel(), tooltip: local } } },
    }, () => createSFCVueRenderContext({}))
    const header = {
      ...createTimelineTooltipDefinition('Header'),
      id: 'header',
      area: 'group-header' as const,
      when: '$timeline.pointer.columnId === "status"',
      content: { format: 'text' as const, value: 'Status' },
    }
    const current = createSFCVueRenderContext({})
    const prepared = prepareTimelineTooltips({ rules: [header] }, [], [])
    const columnExpressions = prepareTimelineTooltips({ rules: [] }, [], [], columns.tooltipDefinitions)
    const resolve = timelineTooltipResolver(prepared, () => current, createRecipeAssets(NovaAssets, 'column-tooltips-test'), undefined, columns, columnExpressions)
    const hit = { ...hover({ area: 'group', columnId: 'status', taskId: null }), task: null }
    const cell = { value: 'Ready', width: 80, height: 30, x: 20, y: 0 }
    expect(tooltipBackground(resolve({ ...hit, getCell: () => cell }))).toMatchObject({ width: 200, color: '#16a34a' })
    expect(tooltipBackground(resolve({ ...hit, getCell: () => ({ ...cell, value: 'Done' }) })))
      .toMatchObject({ width: 190, color: '#2563eb' })
    expect(tooltipBackground(resolve({ ...hit, pointer: { ...hit.pointer, area: 'group-header' } }))).toMatchObject({ width: 280, color: '#111827' })
  })

  it('uses a fresh selection for live configured markers and for each personal marker created from a variant', () => {
    const settings: TimelineMarkerSettings = readTimelineMarkerSettings({
      configured: [{
        id: 'selection',
        kind: 'range',
        openStart: true,
        time: 0,
        endTime: { expression: '$timeline.time.now' },
        when: { expression: '$timeline.selection.task != null' },
        visual: { opacity: 0.2, startStroke: { color: '#ff0000', width: 2, style: 'solid' }, expressions: {
          'opacity': '($timeline.selection.task.delay) / 100',
          'startStroke.width': '$timeline.selection.task.lineHeight',
        } },
      }],
      personalVariants: [{
        id: 'personal',
        name: 'Personal',
        kind: 'line',
        trigger: [{ event: 'pointerdown', button: 0, modifiers: { alt: true } }],
        visual: { startStroke: { color: '#ff0000', width: 2, style: 'solid' }, expressions: {
          'startStroke.color': '$timeline.selection.task?.accent',
          'startStroke.width': 'props.personalWidth',
        } },
      }],
    })
    const context = withTimelineExpressionContext(createSFCVueRenderContext({ personalWidth: 5 }), {})
    const resolved = resolveTimelineMarkerSettings(settings, compileTimelineMarkerExpressions(settings, ['personalWidth'], []), context, 'UTC')
    const none = { now: 500, selection: { task: null, taskIds: [] }, drag: null }
    const selected = { ...none, selection: { task: wideTask, taskIds: [wideTask.id] } }
    expect(resolved.readsTime).toBe(true)
    expect(resolved.readsSelection).toBe(true)
    expect(resolved.interactive[0]?.(none).marker).toBeUndefined()
    // 13 exceeds the stroke-width limit, so the literal width is used.
    expect(resolved.interactive[0]?.(selected).marker).toMatchObject({ endTime: 500, visual: { opacity: 0.4, startStroke: { width: 2 } } })
    const personal = resolved.variants[0]
    expect(personal?.resolveAppearance(none).visual?.startStroke).toMatchObject({ color: '#ff0000', width: 5 })
    expect(personal?.resolveAppearance(selected).visual?.startStroke).toMatchObject({ color: '#facc15', width: 5 })
  })
})
