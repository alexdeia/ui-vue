import type { RComponentSFC_IR_Value } from '@endge/core'
import type { TimelineTaskInput } from '@nova-lab/timeline'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'

type Expression = Extract<RComponentSFC_IR_Value, { kind: 'expression' }>['expression']

// Только прямые чтения полей задачи. Вызовы, вложенные пути и внешний
// контекст требуют обычного вычисления, даже если ссылка на задачу прежняя.
function collectTaskFields(node: Expression, fields: Set<string>): boolean {
  switch (node.kind) {
    case 'literal':
      return true
    case 'member':
      if (node.computed || node.object.kind !== 'read' || node.object.name !== '$task' || node.property.kind !== 'read') {
        return false
      }
      fields.add(node.property.name)
      return true
    case 'unary':
      return collectTaskFields(node.argument, fields)
    case 'logical':
    case 'binary':
      return collectTaskFields(node.left, fields) && collectTaskFields(node.right, fields)
    case 'conditional':
      return collectTaskFields(node.test, fields) && collectTaskFields(node.consequent, fields) && collectTaskFields(node.alternate, fields)
    default:
      return false
  }
}

export function createTaskExpressionReader(
  value: RComponentSFC_IR_Value,
  contextForTask: (task: TimelineTaskInput) => SFCVueRenderContext | undefined,
) {
  function evaluate(task: TimelineTaskInput) {
    const context = contextForTask(task)
    return context && evaluateSFCValue(value, context)
  }

  const fields = new Set<string>()
  if (value.kind !== 'expression' || !collectTaskFields(value.expression, fields) || !fields.size) {
    return evaluate
  }

  const keys = [...fields]
  const cache = new WeakMap<TimelineTaskInput, { inputs: unknown[], result: unknown }>()
  return (task: TimelineTaskInput) => {
    const entry = cache.get(task)
    let inputs: unknown[] | undefined
    for (let i = 0; i < keys.length; i++) {
      const field = Object.getOwnPropertyDescriptor(task, keys[i]!)
      // Не вызываем геттеры за пределами исходного выражения, в том числе
      // в пропускаемых ветках && и ||. Объекты могут меняться по ссылке.
      if (field && (!('value' in field) || (field.value !== null && typeof field.value === 'object') || typeof field.value === 'function')) {
        return evaluate(task)
      }
      const input: unknown = field?.value
      if (!entry || !Object.is(input, entry.inputs[i])) {
        inputs ??= entry ? entry.inputs.slice() : []
        inputs[i] = input
      }
    }
    if (!inputs) {
      return entry?.result
    }
    const context = contextForTask(task)
    if (!context) {
      return undefined
    }
    const result = evaluateSFCValue(value, context)
    cache.set(task, { inputs, result })
    return result
  }
}
