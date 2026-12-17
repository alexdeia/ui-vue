import type { ComponentSFCEventBoundary, ComponentSFCRenderPort, ComponentSFCRequiredPortBinding, ComputationResource, EndgeStyleMatchNode, EndgeStyleSheetArtifact, ProgramMetadata, RComponentSFC_IR, SFCRenderInspectionSessionLike } from '@endge/core'
import type { SFCVueRenderContext, SFCVueRenderIteration } from '@/services/render/sfc/sfc-vue-render.type'
import type { EndgeVueTooltipManager } from '@/ui/overlay/tooltip/endge-tooltip-manager'
import { Endge, ComponentSFCEventBoundary as EndgeComponentSFCEventBoundary } from '@endge/core'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'

// Создает root context для одного render pass SFC renderer adapter.
export function createSFCVueRenderContext(
  props: Record<string, unknown> | undefined,
  renderVersion = 0,
  host: ComponentSFCRenderPort | null = null,
  ir: RComponentSFC_IR | null = null,
  componentStack: readonly string[] = host?.entityIdentity ? [host.entityIdentity] : [],
  consumerScope = 'root',
  inheritedStyleArtifacts?: readonly EndgeStyleSheetArtifact[],
  inheritedEventBoundary?: ComponentSFCEventBoundary | null,
  inspection: SFCRenderInspectionSessionLike | null = null,
  metadata?: ProgramMetadata | null,
  variant = 'default',
  tooltipManager: EndgeVueTooltipManager | null = null,
  portBindings: readonly ComponentSFCRequiredPortBinding[] = [],
  inheritedContext?: Partial<Pick<SFCVueRenderContext, 'context' | 'translate' | 'runtimeScopeIds' | 'artifactCache'>>,
): SFCVueRenderContext {
  const runtimeScopeIds = inheritedContext?.runtimeScopeIds ?? resolveRuntimeScopeIds(host)
  const styleArtifacts = inheritedStyleArtifacts
    ? [...inheritedStyleArtifacts]
    : [...(host?.styleArtifacts ?? Endge.styles.getActiveArtifacts())]
  if (ir?.style && !styleArtifacts.includes(ir.style)) {
    styleArtifacts.push(ir.style)
  }
  const context: SFCVueRenderContext = {
    props: props ?? {},
    translate: inheritedContext?.translate,
    context: inheritedContext?.context ?? Object.freeze(Endge.context.runtimeSnapshot()),
    locals: {},
    iteration: null,
    dataScope: null,
    renderVersion,
    host,
    runtimeState: (host as any)?.runtimeState ?? null,
    componentStack,
    consumerScope,
    portBindings,
    variant,
    styleArtifacts,
    styleParent: undefined,
    styleOwnerScopeId: ir?.style?.scopeId,
    runtimeScopeIds,
    eventBoundary: host?.readonly
      ? null
      : inheritedEventBoundary ?? (ir
        ? new EndgeComponentSFCEventBoundary(host, host?.entityIdentity ?? componentStack.at(-1) ?? 'component', ir.script.ports)
        : null),
    inspection,
    inspectionParentId: null,
    metadata: metadata ?? host?.getArtifact()?.metadata ?? null,
    tooltipManager,
    artifactCache: inheritedContext?.artifactCache ?? new WeakMap(),
  }
  context.locals = evaluatePortLocals(ir, context)
  return context
}

function resolveRuntimeScopeIds(host: ComponentSFCRenderPort | null): string[] {
  const ids = [...(host?.runtimeScopeIds ?? [])]
  const lifecycleScope = host && !host.readonly ? Endge.runtime.getRuntimeScopeByHost(host.id) : null
  for (let current = lifecycleScope; current; current = current.parent) {
    ids.unshift(current.id)
  }
  return ids
}

// Создает дочерний context с дополнительными локальными значениями.
export function extendSFCVueRenderContext(
  context: SFCVueRenderContext,
  locals: Record<string, unknown>,
  iteration: SFCVueRenderIteration | null = context.iteration,
  consumerScope = context.consumerScope,
  dataScope = context.dataScope,
): SFCVueRenderContext {
  return {
    props: context.props,
    translate: context.translate,
    context: context.context,
    locals: {
      ...context.locals,
      ...locals,
    },
    iteration,
    dataScope,
    renderVersion: context.renderVersion,
    host: context.host,
    runtimeState: context.runtimeState,
    componentStack: context.componentStack,
    consumerScope,
    portBindings: context.portBindings ?? [],
    variant: context.variant,
    styleArtifacts: context.styleArtifacts,
    styleParent: context.styleParent,
    styleOwnerScopeId: context.styleOwnerScopeId,
    runtimeScopeIds: context.runtimeScopeIds,
    eventBoundary: context.eventBoundary,
    inspection: context.inspection,
    inspectionParentId: context.inspectionParentId,
    metadata: context.metadata,
    tooltipManager: context.tooltipManager,
    artifactCache: context.artifactCache,
  }
}

// Создаёт логический дочерний frame, не перенося физические Vue-обёртки в семантику селекторов.
export function extendSFCVueStyleContext(
  context: SFCVueRenderContext,
  parent: EndgeStyleMatchNode,
): SFCVueRenderContext {
  return {
    ...context,
    styleParent: parent,
  }
}

function evaluatePortLocals(
  ir: RComponentSFC_IR | null,
  context: SFCVueRenderContext,
): Record<string, unknown> {
  const locals: Record<string, unknown> = {}
  if (!ir) {
    return locals
  }

  for (const call of ir.script.portCalls ?? []) {
    context.locals = locals
    const input = evaluateSFCValue(call.input, context)
    const consumerKey = `${context.consumerScope}:${context.componentStack.join('>')}:${call.port}:${call.local}`
    const identity = context.portBindings?.find(binding => binding.port === call.port && binding.kind === 'computation')?.identity
      ?? call.defaultIdentity
    const resource = context.host
      ? context.host.getComputationResource(identity, input, consumerKey, call.port)
      : Endge.computations.createResource(identity, input, consumerKey)
    locals[call.local] = createSFCComputationResourceView(resource)
  }
  return locals
}

type SFCComputationResourceView = Pick<
  ComputationResource,
  'status' | 'loading' | 'value' | 'error'
>

// Открывает доверенное состояние вычислений через собственные getters, доступные безопасному evaluator SFC.
function createSFCComputationResourceView(
  resource: ComputationResource,
): SFCComputationResourceView {
  return {
    get status() { return resource.status },
    get loading() { return resource.loading },
    get value() { return resource.value },
    get error() { return resource.error },
  }
}
