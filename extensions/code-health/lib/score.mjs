// A 1 to 10 health score from the measures: 10 minus capped penalties, each with a short reason.

export const LIMITS = {
  longFunction: 50, // lines; over this costs 0.5, over twice this costs 1
  longCap: 3,
  nesting: 3, // levels of if/for/while/try...; each level over costs 0.75
  nestingCap: 2.25,
  params: 5, // each function taking more costs 0.25
  paramsCap: 1,
  fileLines: 400, // code lines; each further 400 costs 1
  sizeCap: 2,
  duplication: 0.05, // share of lines in repeated runs of 6; over this costs share × 10
  duplicationCap: 2,
}

const round1 = (value) => Math.round(value * 10) / 10

export function scoreMeasures(measures, limits = LIMITS) {
  const penalties = []
  const { functions, codeLines, duplicated, significant } = measures

  const long = functions.filter((fn) => fn.length > limits.longFunction)
  if (long.length > 0) {
    const cost = Math.min(limits.longCap, long.reduce((sum, fn) => sum + (fn.length > limits.longFunction * 2 ? 1 : 0.5), 0))
    const worst = long.reduce((a, b) => (b.length > a.length ? b : a))
    penalties.push({ cost, reason: long.length === 1 ? `long function ${worst.name} (${worst.length} lines)` : `${long.length} long functions, longest ${worst.name} (${worst.length} lines)` })
  }

  const deepest = functions.reduce((a, b) => (a === null || b.depth > a.depth ? b : a), null)
  if (deepest !== null && deepest.depth > limits.nesting) {
    penalties.push({ cost: Math.min(limits.nestingCap, (deepest.depth - limits.nesting) * 0.75), reason: `nesting ${deepest.depth} deep in ${deepest.name}` })
  }

  const many = functions.filter((fn) => fn.params > limits.params)
  if (many.length > 0) {
    const worst = many.reduce((a, b) => (b.params > a.params ? b : a))
    penalties.push({ cost: Math.min(limits.paramsCap, many.length * 0.25), reason: `${worst.name} takes ${worst.params} parameters` })
  }

  if (codeLines > limits.fileLines) {
    penalties.push({ cost: Math.min(limits.sizeCap, (codeLines - limits.fileLines) / limits.fileLines), reason: `${codeLines} code lines` })
  }

  const share = significant === 0 ? 0 : duplicated / significant
  if (share > limits.duplication) {
    penalties.push({ cost: Math.min(limits.duplicationCap, share * 10), reason: `${Math.round(share * 100)}% duplicated lines` })
  }

  penalties.sort((a, b) => b.cost - a.cost)
  const total = penalties.reduce((sum, penalty) => sum + penalty.cost, 0)
  return { score: round1(Math.max(1, 10 - total)), reasons: penalties.map((penalty) => penalty.reason) }
}
