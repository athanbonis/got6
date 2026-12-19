import { SUPPORTED_AGENT_TYPES } from "../../shared/types.js"
import type { Role, RoleModels } from "../../shared/roleModels.js"
import { adapterFor, effortOption, modelOption, startKinds } from "./adapters.js"

// How a start gets its model and effort. Agent-neutral: the kinds' own lists decide what is valid.

interface Checks {
  model: (kind: string, id: string) => boolean
  effort: (kind: string, id: string) => boolean
}

const REAL: Checks = { model: (kind, id) => modelOption(kind, id) !== null, effort: (kind, id) => effortOption(kind, id) !== null }

// Order: what the start asked for (already checked by the caller) > the space's choice for the role, if the kind that ends
// up starting has it > null, the kind's own default. A stored id the kind doesn't have is skipped, never an error.
// Model and effort are decided apart.
export function resolveRoleRun(input: { kind: string; role: Role; model: string | null; effort: string | null; stored: RoleModels }, checks: Checks = REAL): { model: string | null; effort: string | null } {
  const saved = input.stored[input.role]
  const model = input.model ?? (saved?.model !== undefined && checks.model(input.kind, saved.model) ? saved.model : null)
  const effort = input.effort ?? (saved?.effort !== undefined && checks.effort(input.kind, saved.effort) ? saved.effort : null)
  return { model, effort }
}

// What a role row may offer: only kinds this computer can start, and only what each declares.
export interface RoleKindOptions {
  kind: string
  label: string
  models: { id: string; label: string }[]
  efforts: { id: string; label: string }[]
}

export function roleKindOptions(kinds: readonly string[] = startKinds()): RoleKindOptions[] {
  return SUPPORTED_AGENT_TYPES.filter((kind) => kinds.includes(kind)).flatMap((kind) => {
    const adapter = adapterFor(kind)
    const models = (adapter?.models?.options ?? []).map(({ id, label }) => ({ id, label }))
    const efforts = (adapter?.efforts?.options ?? []).map(({ id, label }) => ({ id, label }))
    return models.length === 0 && efforts.length === 0 ? [] : [{ kind, label: adapter?.label ?? kind, models, efforts }]
  })
}

// A model or effort a kind declares, as that kind's own id (an old alias becomes the current id); null when no kind has it.
// A client value never lands as free text.
export function declaredId(what: "model" | "effort", id: string): string | null {
  for (const kind of SUPPORTED_AGENT_TYPES) {
    const found = what === "model" ? modelOption(kind, id) : effortOption(kind, id)
    if (found !== null) return found.id
  }
  return null
}
