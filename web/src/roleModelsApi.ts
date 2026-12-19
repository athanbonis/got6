import type { Role } from "../../src/shared/roleModels.js"
import { apiFetch } from "./apiFetch.js"
import type { RoleView } from "./roleModelRows.js"

// The space's model and effort per role; null when it cannot be read.
export async function fetchRoleModels(workspaceId: string): Promise<RoleView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/role-models`, { cache: "no-store" })
    if (!response.ok) return null
    const body = (await response.json()) as RoleView
    return Array.isArray(body.roles) && Array.isArray(body.kinds) ? body : null
  } catch {
    return null
  }
}

export async function saveRoleModel(workspaceId: string, role: Role, choice: { model: string | null; effort: string | null }): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/role-models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ role, ...choice }) })
    return response.ok
  } catch {
    return false
  }
}
