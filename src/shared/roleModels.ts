// A space's model and effort per role. Pure rules; the store is spaces/spaceHomes.ts, the routes
// spaces/roleModelRoutes.ts, the start-time choice engine/roleModels.ts. Ids are the kinds' own; this file knows no product.

// lead: an agent that coordinates the space. builder: an ordinary agent (the default role). reviewer: checks others' work.
// quiet: a light background pass (a check or sweep that needs little).
export const ROLES = ["lead", "builder", "reviewer", "quiet"] as const
export type Role = (typeof ROLES)[number]

export const DEFAULT_ROLE: Role = "builder"

export const ROLE_LABELS: Record<Role, string> = { lead: "Lead", builder: "Builder", reviewer: "Reviewer", quiet: "Quiet pass" }

// Only what was set; a missing field means the kind's default.
export type RoleChoice = { model?: string; effort?: string }
export type RoleModels = Partial<Record<Role, RoleChoice>>

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value)
}

const MAX_ID = 80

function cleanId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID && /^[\w.:/[\]-]+$/.test(value) ? value : undefined
}

// A stored value, shape only: anything odd is dropped. Whether an id suits a kind is decided at the start.
export function parseRoleModels(raw: unknown): RoleModels {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {}
  const found = raw as Record<string, unknown>
  const out: RoleModels = {}
  for (const role of ROLES) {
    const value = found[role]
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue
    const model = cleanId((value as Record<string, unknown>).model)
    const effort = cleanId((value as Record<string, unknown>).effort)
    if (model !== undefined || effort !== undefined) out[role] = { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) }
  }
  return out
}

// One role changed; an empty choice removes it. Returns the same object when nothing changes.
export function withRoleChoice(models: RoleModels, role: Role, choice: { model: string | null; effort: string | null }): RoleModels {
  const next: RoleChoice = { ...(choice.model === null ? {} : { model: choice.model }), ...(choice.effort === null ? {} : { effort: choice.effort }) }
  const { [role]: old, ...rest } = models
  if (Object.keys(next).length === 0) return old === undefined ? models : rest
  if (old !== undefined && old.model === next.model && old.effort === next.effort) return models
  return { ...rest, [role]: next }
}

export function checkRoleBody(body: unknown): { ok: true; role: Role; model: string | null; effort: string | null } | { ok: false } {
  if (typeof body !== "object" || body === null) return { ok: false }
  const record = body as Record<string, unknown>
  if (!isRole(record.role)) return { ok: false }
  const model = record.model === undefined || record.model === null ? null : cleanId(record.model)
  const effort = record.effort === undefined || record.effort === null ? null : cleanId(record.effort)
  if (model === undefined || effort === undefined) return { ok: false }
  return { ok: true, role: record.role, model, effort }
}
