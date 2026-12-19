import type { Role } from "../../src/shared/roleModels.js"

// The rows of "Models by role". Pure: the server sends each kind's own lists; nothing here names a product.

export interface RoleKindView {
  kind: string
  label: string
  models: { id: string; label: string }[]
  efforts: { id: string; label: string }[]
}

export interface RoleSaved {
  role: Role
  label: string
  model: string | null
  effort: string | null
}

export interface RoleView {
  roles: RoleSaved[]
  kinds: RoleKindView[]
}

export interface ChoiceOption {
  id: string
  label: string
}

export interface RoleRow {
  role: Role
  label: string
  // "" is Default.
  model: string
  effort: string
  // One group per kind with models; a single group is shown flat.
  modelGroups: { label: string; options: ChoiceOption[] }[]
  effortOptions: ChoiceOption[]
}

// A model's kind decides the levels offered; with Default, every level some kind declares, once.
export function effortChoices(kinds: readonly RoleKindView[], model: string | null): ChoiceOption[] {
  const owners = model === null ? kinds : kinds.filter((kind) => kind.models.some((option) => option.id === model))
  const seen = new Set<string>()
  const out: ChoiceOption[] = []
  for (const kind of owners) {
    for (const effort of kind.efforts) {
      if (seen.has(effort.id)) continue
      seen.add(effort.id)
      out.push(effort)
    }
  }
  return out
}

export function roleRows(view: RoleView): RoleRow[] {
  const modelGroups = view.kinds.filter((kind) => kind.models.length > 0).map((kind) => ({ label: kind.label, options: kind.models }))
  return view.roles.map((saved) => {
    const known = modelGroups.some((group) => group.options.some((option) => option.id === saved.model))
    const effortOptions = effortChoices(view.kinds, known ? saved.model : null)
    return {
      role: saved.role,
      label: saved.label,
      model: known && saved.model !== null ? saved.model : "",
      effort: saved.effort !== null && effortOptions.some((option) => option.id === saved.effort) ? saved.effort : "",
      modelGroups,
      effortOptions,
    }
  })
}

// What a change sends. A new model that doesn't take the saved effort drops the effort.
export function nextChoice(view: RoleView, role: Role, change: { model: string } | { effort: string }): { model: string | null; effort: string | null } {
  const row = roleRows(view).find((candidate) => candidate.role === role)
  const model = "model" in change ? change.model || null : row?.model || null
  const wanted = "effort" in change ? change.effort || null : row?.effort || null
  const effort = wanted !== null && effortChoices(view.kinds, model).some((option) => option.id === wanted) ? wanted : null
  return { model, effort }
}
