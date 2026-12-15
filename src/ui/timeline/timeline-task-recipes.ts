import type { RComponentSFC_IR_ElementNode, SFCExpressionEvaluationContext, TimelineMarkerArea, TimelinePresetRecipe, TimelineRecipeBounds, TimelineRecipeFill, TimelineRecipeGeometry, TimelineRecipeLayout, TimelineRecipeRect, TimelineRecipeStyle, TimelineRecipeStyleField, TimelineRecipeStyleValues, TimelineRecipeTooltip, TimelineTooltipDefinition } from '@endge/core'
import type { NovaAssets, NovaThemeDefinition } from '@nova-lab/core'
import type { TimelineChartMountConfig, TimelineGroupInput, TimelineMarker, TimelineTaskInput, TimelineTaskRecipe, TimelineTaskRecipeContext, TimelineTimeScaleZoomLevel } from '@nova-lab/timeline'
import type { InjectionKey, Ref } from 'vue'
import type { resolveTimelineGrid } from './timeline-grid'
import type { ConfiguredMarkerPosition } from './timeline-markers'
import type { TimelinePresetProvider } from './timeline-presets'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { applyTimelineRecipeStyle, compileComponentSFCExpression, evaluateTimelineRecipeExpression, isTimelineRecipeContentVisible, isTimelineRecipeTarget, measureTimelineRecipe, readTimelineAppearanceSelection, readTimelineRecipeText, resolveTimelineRecipeStyle, TIMELINE_RECIPE_EXPRESSION_PREFIX, timelineIntervalRecipeTarget, timelineRecipeExpressions, timelineRecipeRects, timelineRecipeTextSource, timelineRecipeTooltipExpressions, timelineRecipeWithFlowContent, validateTimelineRecipeLayout } from '@endge/core'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'
import { withTimelineExpressionContext } from './timeline-expression-context'
import { hitTestTimelineRecipeBlocks } from './timeline-recipe-drawing'
import { timelineRecipeElementAsset } from './timeline-recipe-element'
import { timelineRecipeIconAsset } from './timeline-recipe-icon'
import { timelineRecipeTextAsset, timelineRecipeTextBaseline } from './timeline-recipe-text'
import { createTaskExpressionReader } from './timeline-task-expression'

type ChartOptions = NonNullable<TimelineChartMountConfig['options']>
type ChartData = NonNullable<TimelineChartMountConfig['data']>
type TaskProfiles = NonNullable<TimelineChartMountConfig['taskProfiles']>
export interface TimelineRecipeTooltipOverrides {
  recipe?: TimelineRecipeTooltip
  base?: TimelineRecipeTooltip
  variants: ReadonlyMap<string, TimelineRecipeTooltip>
  evaluate: (source: string, task: TimelineTaskInput, timeline?: object) => unknown
}
type TaskProfileSelector = NonNullable<NonNullable<ChartOptions['profiles']>['tasks']>['by']
interface PreparedRecipe extends TimelineRecipeGeometry {
  styles?: Record<string, { visible?: boolean, rect: TimelineRecipeRect }>
  hiddenContent?: ReadonlySet<string>
  evaluate?: (source: string) => unknown
}
type RecipeContext = TimelineTaskRecipeContext<TimelineGroupInput, TimelineTaskInput, PreparedRecipe>

export interface TimelineRecipeChartPreview {
  sourceStart: number
  chartKey: string
  title?: string
  data: ChartData
  sourceData?: ChartData
  presetName?: string
  presetResolved: boolean
  presetError?: string
  presetOptions?: ChartOptions
  presetModuleVersion?: string
  presetHeight?: number | string
  presetPortable?: boolean
  timeScaleWindowMs?: Readonly<Ref<number | undefined>>
  timeScaleRange?: Readonly<Ref<{ start: number, end: number } | undefined>>
  timeScaleManualZoom?: Readonly<Ref<boolean>>
  focusTimeScaleWindow?: (durationMs: number) => void
  setTimeScalePreviewLevels?: (levels: TimelineTimeScaleZoomLevel[] | undefined) => void
  timeScaleLocale?: string
  grid?: ReturnType<typeof resolveTimelineGrid>
  gridThemeTokens?: NovaThemeDefinition['tokens']
  profiles: readonly string[]
  editableRecipes?: TimelinePresetProvider['editableRecipes']
  defaultProfile?: string
  profileByTask: ReadonlyMap<string, string>
  taskHeight?: number
  markerTimezone?: string
  markerLocale?: string
  markerTimes?: ReadonlyMap<string, number>
  liveMarkerTimes?: Readonly<Ref<ReadonlyMap<string, number>>>
  placeConfiguredMarker?: (kind: 'line' | 'range', complete: (position?: ConfiguredMarkerPosition) => void, area?: TimelineMarkerArea) => (() => void) | undefined
  personalMarkers?: {
    items: Readonly<Ref<readonly TimelineMarker[]>>
    begin: (kind: 'line' | 'range') => void
    remove: (id: string) => void
  }
  sortHeaders?: ReadonlyArray<string>
  sortIssue?: string
  inspectSortSample?: (collection: 'groups' | 'tasks', id?: string) => { keys: unknown[], passed: boolean } | undefined
  inspectSortFilters?: () => { groups: { total: number, matched: number }, tasks: { total: number, matched: number } }
  focusMarker?: (time: number) => void
  pinTooltip?: (id: string, definition: TimelineTooltipDefinition, focus: boolean) => boolean
  unpinTooltip?: () => void
  focusGroup?: (id: string) => void
  setGroupExpanded?: (id: string, expanded: boolean) => void
  groupColumns?: readonly { id: string, title: string }[]
  sampleGroupCell?: (column: string, group?: TimelineGroupInput) => { value: string, width: number, height: number } | undefined
  sampleGroupRow?: (group?: TimelineGroupInput) => { width: number, height: number } | undefined
  sourceGroups?: ChartData['groups']
  inspectGroupAppearance?: (column: string, group: TimelineGroupInput) => string | undefined
  expressionBindings?: Readonly<Record<string, unknown>>
  expressionContext?: SFCExpressionEvaluationContext
}

export const timelineRecipePreviewKey: InjectionKey<(preview: TimelineRecipeChartPreview) => () => void>
  = Symbol('endge-timeline-recipe-preview')

const emptyBounds: TimelineRecipeBounds = { x: 0, y: 0, width: 0, height: 0 }

function solidCanvas(color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
  }
  return canvas
}

export function createRecipeAssets(api: typeof NovaAssets, namespace: string) {
  const fills: NonNullable<Parameters<typeof api.define>[1]['fills']> = Object.create(null)
  const fillNames = new Map<string, string>()

  function nameForFill(fill: TimelineRecipeFill): string {
    const key = JSON.stringify(fill)
    let name = fillNames.get(key)
    if (!name) {
      name = `fill-${fillNames.size}`
      fillNames.set(key, name)
      if (typeof fill === 'string') {
        fills[name] = api.canvas(solidCanvas(fill))
      }
      else {
        fills[name] = fill.type === 'stripe'
          ? api.stripe({ bgColor: fill.background, stripeColor: fill.color, stripeWidth: fill.width, angle: fill.angle, sizeK: 16 })
          : api.linearGradient({ from: fill.from, to: fill.to, angle: fill.angle })
      }
    }
    return name
  }

  return {
    fill: (fill: TimelineRecipeFill) => `${namespace}/fills/${nameForFill(fill)}`,
    ref: (fill: TimelineRecipeFill) => {
      const name = fillNames.get(JSON.stringify(fill))
      return name === undefined ? undefined : api.ref(namespace, 'fill', name)
    },
    bundle: () => fillNames.size ? api.define(namespace, { fills }) : undefined,
  }
}

function hasStyle(item: TimelineRecipeRect, key: TimelineRecipeStyleField): boolean {
  return Boolean(item.appearance?.expressions?.[key]
    || item.appearance?.colors?.[key as keyof NonNullable<TimelineRecipeStyle['colors']>]?.length
    || item.appearance?.rules?.some(rule => Object.hasOwn(rule.values, key) || rule.expressions?.[key]))
}

export function createTimelineTaskRenderRecipe(
  authored: TimelineRecipeLayout,
  assets?: Pick<ReturnType<typeof createRecipeAssets>, 'fill'>,
  evaluate?: (source: string, task: TimelineTaskInput) => unknown,
  recipeId?: string,
): TimelineTaskRecipe<TimelineGroupInput, TimelineTaskInput> {
  validateTimelineRecipeLayout(authored)
  const layout = timelineRecipeWithFlowContent(authored)
  const layers = new Set(layout.overlays?.map(item => item.id))
  const elements = new Map(layout.elements?.map(item => [item.id, item]))
  // The texture pass preserves authoring order when upper layers mix colors and textures.
  const texturedOverlays = Boolean(assets && layout.overlays?.some(item => typeof item.fill !== 'string'))
  const items = timelineRecipeRects(layout)
  const hitBlocks = items.filter(item => item.blockId).reverse()
  const hasBaseline = items.some(item => item.flow?.crossAlignment === 'baseline')
  const dynamicItems = evaluate ? items.filter(item => item.appearance) : []
  // Multiple primitives often refer to the same condition. Share its result within a single prepare.
  const expressions = evaluate ? timelineRecipeExpressions(layout) : []
  const memoize = expressions.length > 0 && (dynamicItems.length > 1
    || dynamicItems.some(item => (item.appearance?.rules?.length ?? 0) > 1))
  const conditionalContent = items.flatMap(({ id, content }) => content?.when === undefined ? [] : [{ id, content }])
  const solidTextures = new Map<string, HTMLCanvasElement>()
  const rects = items.map((item) => {
    const element = elements.get(item.id)
    const box = (ctx: RecipeContext) => (element ? ctx.prepared.elementClips?.[item.id] : ctx.prepared.rectangles[item.id]) ?? emptyBounds
    const appearance = (ctx: RecipeContext) => ctx.prepared.styles?.[item.id]
    const styled = (ctx: RecipeContext) => appearance(ctx)?.rect ?? item
    const sizeIsVisible = (ctx: RecipeContext) => box(ctx).width > 0 && box(ctx).height > 0
    const active = hasStyle(item, 'visible')
      ? (ctx: RecipeContext) => (appearance(ctx)?.visible ?? item.visible) !== false && sizeIsVisible(ctx)
      : item.visible === false ? () => false : sizeIsVisible
    const dynamicTexture = item.appearance?.rules?.some(rule => rule.texture || (rule.name && typeof item.fill !== 'string' && (rule.values.fill !== undefined || rule.expressions?.fill))) ?? false
    const dynamicTextureFields = (['fillFirst', 'fillSecond', 'fillAngle', 'stripeWidth'] as const).some(key => hasStyle(item, key))
    const textureOnly = dynamicTexture && Boolean(assets) && !texturedOverlays && !layers.has(item.id)
    return {
      item,
      element,
      dynamicTexture,
      dynamicTextureFields,
      textureOnly,
      textured: Boolean(assets && (dynamicTexture || typeof item.fill !== 'string' || (texturedOverlays && layers.has(item.id)))),
      primitive: {
        id: item.id,
        active,
        x: (ctx: RecipeContext) => box(ctx).x,
        y: (ctx: RecipeContext) => box(ctx).y,
        width: (ctx: RecipeContext) => box(ctx).width,
        height: (ctx: RecipeContext) => box(ctx).height,
      },
      box,
      styled,
      contentActive: item.content?.when === undefined
        ? active
        : (ctx: RecipeContext) => active(ctx) && !ctx.prepared.hiddenContent?.has(item.id),
    }
  })
  const texturedBackdrop = layout.backdrop && rects[0]?.textured
  const recipe: TimelineTaskRecipe<TimelineGroupInput, TimelineTaskInput, PreparedRecipe> = {
    ...(recipeId === undefined ? {} : { recipeId }),
    ...(hitBlocks.length
      ? {
          hitTest: (ctx: RecipeContext, x: number, y: number) => hitTestTimelineRecipeBlocks(hitBlocks, ctx.prepared, x, y, (block) => {
            const style = ctx.prepared.styles?.[block.id]
            return (style?.visible ?? block.visible) === false || (style?.rect.opacity ?? block.opacity) === 0
          }),
        }
      : {}),
    prepare: (ctx) => {
      const cache = memoize ? new Map<string, unknown>() : undefined
      const read = expressions.length && evaluate
        ? (source: string) => {
            if (cache?.has(source)) {
              return cache.get(source)
            }
            const value = evaluate(source, ctx.item)
            cache?.set(source, value)
            return value
          }
        : undefined
      const styles: PreparedRecipe['styles'] = dynamicItems.length ? Object.create(null) : undefined
      const values: Record<string, Partial<TimelineRecipeStyleValues>> | undefined = styles && Object.create(null)
      if (read && styles && values) {
        for (const item of dynamicItems) {
          const style = resolveTimelineRecipeStyle(item.appearance!, read)
          values[item.id] = style
          styles[item.id] = { visible: style.visible, rect: applyTimelineRecipeStyle(item, style) }
        }
      }
      let hiddenContent: Set<string> | undefined
      for (const { id, content } of conditionalContent) {
        if (!isTimelineRecipeContentVisible(content, read)) {
          (hiddenContent ??= new Set()).add(id)
        }
      }
      const geometry = measureTimelineRecipe(layout, {
        bounds: { x: ctx.x, y: ctx.y, width: ctx.width, height: ctx.height },
        task: ctx.item,
        timeToPx: time => ctx.api.timeToPx(time),
        pxPerMs: ctx.api.pxPerMs,
        evaluate: read,
        styles: values,
        measureBaseline: hasBaseline
          ? (element, width, height) => {
              const content = styles?.[element.id]?.rect.content ?? element.content
              if (content?.type !== 'text' || hiddenContent?.has(element.id)) {
                return
              }
              const value = readTimelineRecipeText(content, ctx.item, read)
              if (value.trim()) {
                return timelineRecipeTextBaseline(content, width, height, content.format === 'markdown' ? value : undefined)
              }
            }
          : undefined,
      })
      return styles || hiddenContent || read ? { ...geometry, styles, hiddenContent, evaluate: read } : geometry
    },
    rects: rects.flatMap(({ item, element, primitive, textured, textureOnly, styled }) => !element
      && (item.fill !== 'transparent' || hasStyle(item, 'fill') || textureOnly)
      && ((!textured && typeof item.fill === 'string') || textureOnly)
      ? [{
          ...primitive,
          ...(textureOnly && { active: (ctx: RecipeContext) => primitive.active(ctx) && typeof styled(ctx).fill === 'string' }),
          color: textureOnly || hasStyle(item, 'fill') ? (ctx: RecipeContext) => styled(ctx).fill as string : item.fill as string,
          // Textures are drawn between the base and overlay rectangle passes.
          layer: layers.has(item.id) || (texturedBackdrop && item.id !== layout.backdrop?.id) ? 'overlay' as const : 'base' as const,
          radius: hasStyle(item, 'radius') ? (ctx: RecipeContext) => styled(ctx).radius ?? 0 : item.radius,
          opacity: hasStyle(item, 'opacity') ? (ctx: RecipeContext) => styled(ctx).opacity ?? 1 : item.opacity,
        }]
      : []),
    stripes: assets
      ? rects.flatMap(({ item, element, primitive, textured, dynamicTexture, dynamicTextureFields, textureOnly, styled, box }) => {
          if (element || !textured) {
            return []
          }
          const base = assets.fill(item.fill)
          const textures = new Map(item.appearance?.textures?.map(({ fill }) => [fill, assets.fill(fill)]))
          for (const rule of item.appearance?.rules ?? []) {
            if (rule.texture) {
              textures.set(rule.texture, assets.fill(rule.texture))
            }
          }
          const solidFill = (color: string) => {
            let canvas = solidTextures.get(color)
            if (!canvas) {
              if (solidTextures.size >= 128) {
                solidTextures.delete(solidTextures.keys().next().value!)
              }
              canvas = solidCanvas(color)
              solidTextures.set(color, canvas)
            }
            return canvas
          }
          return [{
            ...primitive,
            ...(textureOnly && { active: (ctx: RecipeContext) => primitive.active(ctx) && typeof styled(ctx).fill !== 'string' }),
            fill: dynamicTextureFields
              ? (ctx: RecipeContext) => {
                  const rect = styled(ctx)
                  if (typeof rect.fill === 'string') {
                    return rect.fill === item.fill ? base : solidFill(rect.fill)
                  }
                  const bounds = box(ctx)
                  return timelineRecipeElementAsset('rect', { ...rect, border: undefined }, bounds, bounds)
                }
              : dynamicTexture
                ? (ctx: RecipeContext) => {
                    const fill = styled(ctx).fill
                    return typeof fill === 'string' ? solidFill(fill) : textures.get(fill) ?? base
                  }
                : textures.size
                  ? (ctx: RecipeContext) => {
                      const fill = styled(ctx).fill
                      return typeof fill === 'string' ? base : textures.get(fill) ?? base
                    }
                  : typeof item.fill === 'string' && hasStyle(item, 'fill')
                    ? (ctx: RecipeContext) => {
                        const color = styled(ctx).fill as string
                        if (color === item.fill) {
                          return base
                        }
                        return solidFill(color)
                      }
                    : base,
          }]
        })
      : undefined,
    borders: rects.flatMap(({ item, element, primitive, styled }) => !element && (item.border || hasStyle(item, 'borderVisible'))
      ? [{
          ...primitive,
          active: hasStyle(item, 'borderVisible') ? (ctx: RecipeContext) => primitive.active(ctx) && Boolean(styled(ctx).border) : primitive.active,
          color: hasStyle(item, 'borderColor') ? (ctx: RecipeContext) => styled(ctx).border?.color ?? '#fff' : item.border?.color ?? '#fff',
          widthPx: hasStyle(item, 'borderWidth') ? (ctx: RecipeContext) => styled(ctx).border?.width ?? 1 : item.border?.width ?? 1,
          radius: hasStyle(item, 'radius') ? (ctx: RecipeContext) => styled(ctx).radius ?? 0 : item.radius,
          dashPattern: hasStyle(item, 'borderStyle')
            ? (ctx: RecipeContext) => styled(ctx).border?.style === 'dashed' ? [4, 2] as [number, number] : undefined
            : item.border?.style === 'dashed' ? [4, 2] as [number, number] : undefined,
        }]
      : []),
    labels: rects.flatMap(({ item, primitive, box, styled, contentActive }) => {
      const content = item.content
      if (content?.type !== 'text' || content.format === 'markdown') {
        return []
      }
      const style = content.textStyle
      const clip = style?.clip ?? true
      const padding = style?.paddingX ?? 3
      const minWidth = style?.minWidth ?? 12
      const dynamicPadding = hasStyle(item, 'paddingX') || hasStyle(item, 'clip')
      const contentFor = (ctx: RecipeContext) => styled(ctx).content ?? content
      const styleFor = (ctx: RecipeContext) => contentFor(ctx).textStyle
      const fontFor = (textStyle = style) => ({
        size: textStyle?.size ?? 11,
        family: textStyle?.family ?? 'Roboto, sans-serif',
        weight: textStyle?.bold ? 'bold' as const : 'normal' as const,
        style: textStyle?.italic ? 'italic' as const : 'normal' as const,
      })
      const alignFor = (value = content) => ({ horizontal: value.align, vertical: value.textStyle?.vertical ?? 'middle' as const })
      const inset = (ctx: RecipeContext) => Math.min(styleFor(ctx)?.paddingX ?? padding, box(ctx).width / 2)
      const ellipses = hasStyle(item, 'ellipsis') ? [true, false] : [style?.ellipsis ?? true]
      const variants = ellipses.length > 1
      const lineHeight = hasStyle(item, 'lineHeight') ? (ctx: RecipeContext) => styleFor(ctx)?.lineHeight : style?.lineHeight
      const template = content.template ? timelineRecipeTextSource(content.value) : undefined
      return ellipses.map(ellipsis => ({
        ...primitive,
        id: variants ? `${primitive.id}-ellipsis-${ellipsis}` : primitive.id,
        active: variants
          ? (ctx: RecipeContext) => contentActive(ctx) && (styleFor(ctx)?.ellipsis ?? true) === ellipsis
          : contentActive,
        ...(dynamicPadding
          ? {
              x: (ctx: RecipeContext) => box(ctx).x + inset(ctx),
              width: (ctx: RecipeContext) => Math.max(0, box(ctx).width - 2 * inset(ctx)),
            }
          : clip
            ? { padding: { left: padding, right: padding } }
            : {
                x: (ctx: RecipeContext) => box(ctx).x + Math.min(padding, box(ctx).width / 2),
                width: (ctx: RecipeContext) => Math.max(0, box(ctx).width - 2 * padding),
              }),
        text: template?.kind === 'expression' || content.expression || content.field
          ? (ctx: RecipeContext) => readTimelineRecipeText(content, ctx.item, ctx.prepared.evaluate)
          : template?.value ?? content.value,
        font: (['fontSize', 'fontFamily', 'bold', 'italic'] as const).some(key => hasStyle(item, key))
          ? (ctx: RecipeContext) => fontFor(styleFor(ctx))
          : fontFor(),
        color: hasStyle(item, 'textColor') ? (ctx: RecipeContext) => styleFor(ctx)?.color ?? '#fff' : style?.color ?? '#fff',
        align: hasStyle(item, 'align') || hasStyle(item, 'vertical') ? (ctx: RecipeContext) => alignFor(contentFor(ctx)) : alignFor(),
        lineHeight,
        minWidthPx: dynamicPadding || hasStyle(item, 'minWidth') || !clip
          ? (ctx: RecipeContext) => Math.max(0, (styleFor(ctx)?.minWidth ?? minWidth) - (dynamicPadding || !clip ? 2 * inset(ctx) : 0))
          : minWidth,
        minHeightPx: hasStyle(item, 'minHeight') ? (ctx: RecipeContext) => styleFor(ctx)?.minHeight ?? 0 : style?.minHeight,
        ellipsis,
        clip: hasStyle(item, 'clip') ? (ctx: RecipeContext) => styleFor(ctx)?.clip ?? clip : clip,
      }))
    }),
    icons: [
      ...rects.flatMap(({ item, element, primitive, box, styled }) => element
        ? [{
            ...primitive,
            asset: (ctx: RecipeContext) => timelineRecipeElementAsset(element.shape, styled(ctx), ctx.prepared.rectangles[item.id] ?? emptyBounds, box(ctx)),
          }]
        : []),
      ...rects.flatMap(({ item, primitive, box, styled, contentActive }) => {
        const content = item.content
        if (content?.type !== 'text' || content.format !== 'markdown') {
          return []
        }
        return [{
          ...primitive,
          id: `${primitive.id}-markdown`,
          active: contentActive,
          asset: (ctx: RecipeContext) => {
            const text = styled(ctx).content ?? content
            const { width, height } = box(ctx)
            const value = readTimelineRecipeText(text, ctx.item, ctx.prepared.evaluate)
            return timelineRecipeTextAsset(text, value, width, height)
          },
        }]
      }),
      ...rects.flatMap(({ item, element, primitive, box, styled, contentActive }) => {
        const content = item.content
        if (content?.type !== 'icon') {
          return []
        }
        const iconBox = element ? (ctx: RecipeContext) => ctx.prepared.rectangles[item.id] ?? emptyBounds : box
        const size = (ctx: RecipeContext) => {
          const { width, height } = iconBox(ctx)
          return Math.max(0, Math.min(element ? Infinity : 12, width - 2, height - 2))
        }
        const dynamicIcon = content.iconSource === 'asset'
          ? hasStyle(item, 'assetId')
          : hasStyle(item, 'iconColor') || (content.iconSource === 'lucide' && hasStyle(item, 'iconName'))
        const dynamicAlign = hasStyle(item, 'align')
        return [{
          ...primitive,
          active: (ctx: RecipeContext) => contentActive(ctx) && size(ctx) > 0,
          ...(element && { clip: (ctx: RecipeContext) => box(ctx) }),
          asset: dynamicIcon
            ? (ctx: RecipeContext) => timelineRecipeIconAsset(styled(ctx).content ?? content)
            : () => timelineRecipeIconAsset(content),
          x: (ctx: RecipeContext) => {
            const { x, width } = iconBox(ctx)
            const align = dynamicAlign ? styled(ctx).content?.align : content.align
            if (align === 'left') {
              return x + 1
            }
            if (align === 'right') {
              return x + width - size(ctx) - 1
            }
            return x + (width - size(ctx)) / 2
          },
          y: (ctx: RecipeContext) => {
            const { y, height } = iconBox(ctx)
            return y + (height - size(ctx)) / 2
          },
          width: size,
          height: size,
        }]
      }),
    ],
  }
  return recipe as unknown as TimelineTaskRecipe<TimelineGroupInput, TimelineTaskInput>
}

function readSelector(selector: TaskProfileSelector, task: TimelineTaskInput): string | null | undefined {
  if (typeof selector === 'function') {
    return selector(task)
  }
  const value = selector && task[selector as keyof TimelineTaskInput]
  return value == null || !selector ? undefined : String(value)
}

export function inheritedTimelineProfile(base: Partial<TimelineChartMountConfig>, options: ChartOptions, task: TimelineTaskInput): string | undefined {
  const selection = options.profiles?.tasks
  const baseResolver = base.resolveTaskProfile
    ?? (base.taskProfileBy ? (task: TimelineTaskInput) => readSelector(base.taskProfileBy, task) : base.taskProfiles?.resolveProfile)
  return (selection ? readSelector(selection.by, task) ?? task.profile ?? task.kind ?? selection.default : undefined)
    ?? baseResolver?.(task)
    ?? selection?.default ?? base.defaultTaskProfile ?? base.taskProfiles?.defaultProfileId
}

export function inheritedTimelineBackgroundProfile(base: Partial<TimelineChartMountConfig>, options: ChartOptions, task: TimelineTaskInput): string | undefined {
  const selection = options.profiles?.backgrounds
  const baseResolver = base.resolveTaskProfile
    ?? (base.taskProfileBy ? (item: TimelineTaskInput) => readSelector(base.taskProfileBy, item) : base.taskProfiles?.resolveProfile)
  return (selection ? readSelector(selection.by, task) ?? task.profile ?? task.kind ?? selection.default : undefined)
    ?? base.visualProfiles?.backgroundProfileBy?.(task) ?? task.profile ?? task.kind ?? baseResolver?.(task)
    ?? options.profiles?.tasks?.default ?? base.defaultTaskProfile ?? base.taskProfiles?.defaultProfileId
}

export function createTimelineRecipeProfiles(
  base: Partial<TimelineChartMountConfig>,
  options: ChartOptions,
  nodes: readonly RComponentSFC_IR_ElementNode[],
  current: () => { data: ChartData, context?: SFCVueRenderContext },
  assetApi: typeof NovaAssets,
  assetNamespace: string,
  replacements: readonly RComponentSFC_IR_ElementNode[] = [],
): { taskProfiles: TaskProfiles, select: NonNullable<TaskProfileSelector>, selectBackground?: NonNullable<TaskProfileSelector>, assets?: ReturnType<typeof assetApi.define>, tooltips: ReadonlyMap<string, TimelineRecipeTooltipOverrides> } | undefined {
  if (!nodes.length && !replacements.length) {
    return undefined
  }
  const profiles = { ...base.taskProfiles?.profiles }
  const tooltips = new Map<string, TimelineRecipeTooltipOverrides>()
  const assets = createRecipeAssets(assetApi, assetNamespace)
  let previousGroups: ChartData['groups']
  let groups = new Map<string, TimelineGroupInput>()
  function contextForTask(task: TimelineTaskInput): SFCVueRenderContext | undefined {
    const { data, context } = current()
    if (!context) {
      return
    }
    if (previousGroups !== data.groups) {
      previousGroups = data.groups
      groups = new Map(previousGroups?.flatMap(group => group ? [[group.id, group]] : []))
    }
    const group = task.groupId == null ? null : groups.get(task.groupId) ?? null
    return { ...context, locals: { ...context.locals, $task: task, $group: group } }
  }
  const entries = [...nodes, ...replacements].flatMap((node, index) => {
    const layout = node.props.recipe
    if (node.props.paused?.kind === 'literal' && node.props.paused.value === true) {
      return []
    }
    const replacedProfile = index >= nodes.length ? node.id : undefined
    if (layout?.kind !== 'literal') {
      return []
    }
    let id = `endge:recipe:${node.id}`
    while (Object.hasOwn(profiles, id) || Object.hasOwn(base.visualProfiles?.backgroundProfiles ?? {}, id)) {
      id += ':local'
    }
    const readers = new Map<string, ReturnType<typeof createTaskExpressionReader>>()
    for (const [key, value] of Object.entries(node.props)) {
      if (key.startsWith(TIMELINE_RECIPE_EXPRESSION_PREFIX) && value?.kind === 'expression') {
        readers.set(key.slice(TIMELINE_RECIPE_EXPRESSION_PREFIX.length), createTaskExpressionReader(value, contextForTask))
      }
    }
    const evaluate = (source: string, task: TimelineTaskInput, timeline?: object) => {
      const reader = readers.get(source)
      if (reader && !timeline) {
        return current().context ? reader(task) : undefined
      }
      const value = node.props[`${TIMELINE_RECIPE_EXPRESSION_PREFIX}${source}`]
      if (value?.kind === 'literal') {
        return value.value
      }
      const context = contextForTask(task)
      return context ? evaluateSFCValue(value, timeline ? withTimelineExpressionContext(context, timeline) : context) : undefined
    }
    const hasExpressions = Object.keys(node.props).some(key => key.startsWith(TIMELINE_RECIPE_EXPRESSION_PREFIX))
    const authored = layout.value as TimelineRecipeLayout
    const { variants: authoredVariants, basePaused, tooltip, baseTooltip, ...baseLayout } = authored
    const evaluateRecipe = hasExpressions ? evaluate : undefined
    const sourceId = node.props.id?.kind === 'literal' && typeof node.props.id.value === 'string' ? node.props.id.value : node.id
    const recipe = basePaused ? { recipeId: sourceId } : createTimelineTaskRenderRecipe(baseLayout, assets, evaluateRecipe, sourceId)
    const activeVariants = authoredVariants?.filter(variant => !variant.paused)
    const variantTooltips = activeVariants?.flatMap(variant => variant.tooltip ? [[variant.id, variant.tooltip] as const] : [])
    if (tooltip || (!basePaused && baseTooltip) || variantTooltips?.length) {
      tooltips.set(replacedProfile ?? id, {
        recipe: tooltip,
        base: basePaused ? undefined : baseTooltip,
        variants: new Map(variantTooltips),
        evaluate,
      })
    }
    else if (replacedProfile) {
      tooltips.delete(replacedProfile)
    }
    const variants: NonNullable<TaskProfiles['profiles'][string]['variants']> | undefined = activeVariants?.length
      ? activeVariants.map(variant => ({
          name: variant.id,
          minTaskWidthPx: variant.minWidthPx,
          maxTaskWidthPx: variant.maxWidthPx,
          when: variant.when
            ? task => evaluateTimelineRecipeExpression(variant.when!, source => evaluate(source, task)) === true
            : variant.minWidthPx === undefined && variant.maxWidthPx === undefined ? () => false : undefined,
          recipe: createTimelineTaskRenderRecipe(variant.recipe, assets, evaluateRecipe, sourceId),
        }))
      : undefined
    if (variants) {
      variants.push({ name: '@base', default: true, recipe, selectionHighlight: basePaused ? false : undefined })
    }
    const selection = node.props['selection-highlight']
    const selectionHighlight = selection?.kind === 'literal' && selection.value !== undefined
      ? readTimelineAppearanceSelection(selection.value)
      : undefined
    if (replacedProfile) {
      if (Object.hasOwn(base.visualProfiles?.backgroundProfiles ?? {}, replacedProfile) && !Object.hasOwn(profiles, replacedProfile)) {
        profiles[replacedProfile] = { recipe, variants }
        return []
      }
      if (!Object.hasOwn(profiles, replacedProfile)) {
        throw new Error(`Timeline preset profile "${replacedProfile}" is unavailable for replacement`)
      }
      profiles[replacedProfile] = { selectionHighlight: selectionHighlight ?? profiles[replacedProfile].selectionHighlight, recipe, variants }
      return []
    }
    profiles[id] = { recipe, selectionHighlight, variants }
    const kind = node.props.kind?.kind === 'literal' ? node.props.kind.value : undefined
    const target = node.props.target?.kind === 'literal' ? node.props.target.value : undefined
    return [{ id, kind, when: node.props.when, matches: node.props.when && createTaskExpressionReader(node.props.when, contextForTask), target: isTimelineRecipeTarget(target) ? target : undefined }]
  })
  if (!entries.length && !replacements.length) {
    return undefined
  }
  const defaultProfileId = options.profiles?.tasks?.default ?? base.defaultTaskProfile ?? base.taskProfiles?.defaultProfileId ?? 'default'
  const specific = (entry: typeof entries[number]) => Boolean(entry.kind || (entry.when && (entry.when.kind !== 'expression' || entry.when.source.trim() !== 'true')))
  entries.sort((a, b) => Number(specific(b)) - Number(specific(a)))
  const backgrounds = entries.filter(entry => entry.target === 'background')
  const ordinary = entries.filter(entry => entry.target === 'task' || entry.target === undefined)
  const summaries = entries.filter(entry => entry.target === 'summary' || entry.target === undefined)
  const legacy = entries.filter(entry => entry.target === undefined)
  function match(task: TimelineTaskInput, candidates: typeof entries): string | undefined {
    for (const entry of candidates) {
      if (entry.kind && entry.kind !== task.kind) {
        continue
      }
      if (entry.matches) {
        try {
          if (!current().context || !entry.matches(task)) {
            continue
          }
        }
        catch {
          continue
        }
      }
      return entry.id
    }
  }
  return {
    tooltips,
    taskProfiles: { ...base.taskProfiles, profiles, defaultProfileId },
    assets: assets.bundle(),
    select: (task) => {
      const target = timelineIntervalRecipeTarget(task)
      const candidates = target === 'summary' ? summaries : target === 'task' ? ordinary : legacy
      return match(task, candidates) ?? inheritedTimelineProfile(base, options, task) ?? defaultProfileId
    },
    selectBackground: backgrounds.length
      ? task => match(task, backgrounds) ?? inheritedTimelineBackgroundProfile(base, options, task) ?? defaultProfileId
      : undefined,
  }
}

export function compileTimelinePresetRecipe(
  recipe: TimelinePresetRecipe,
  propNames: readonly string[],
  localNames: readonly string[],
): RComponentSFC_IR_ElementNode {
  const props: RComponentSFC_IR_ElementNode['props'] = {
    'kind': { kind: 'literal', value: recipe.kind },
    'target': { kind: 'literal', value: recipe.target },
    'paused': { kind: 'literal', value: recipe.paused === true },
    'selection-highlight': { kind: 'literal', value: recipe.selectionHighlight },
    'recipe': { kind: 'literal', value: recipe.recipe },
  }
  const compile = (source: string) => compileComponentSFCExpression(source, {
    props: propNames,
    locals: [...new Set([...localNames, '$task', '$group', '$timeline'])],
  }).value
  const recipeExpressions = new Set(timelineRecipeExpressions(recipe.recipe))
  for (const expression of new Set([...recipeExpressions, ...timelineRecipeTooltipExpressions(recipe.recipe)])) {
    props[`${TIMELINE_RECIPE_EXPRESSION_PREFIX}${expression}`] = compile(expression)
  }
  if (recipe.when) {
    props.when = compile(recipe.when)
  }
  return { id: recipe.id, kind: 'element', tag: 'TimelineTaskRecipe', props, directives: {}, children: [] }
}
