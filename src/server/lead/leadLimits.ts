import type { PermissionMode } from "../../shared/permissionMode.js"

// The lead is always read-only and asks first, whatever the space's mode. Anything else has no such limits.
export const LEAD_LIMITS: { mode: PermissionMode; readOnly: boolean } = { mode: "ask", readOnly: true }

export function leadLimitsOf(leadPaneId: () => string | null): (paneId: string) => { mode: PermissionMode; readOnly: boolean } | null {
  return (paneId) => {
    const lead = leadPaneId()
    return lead !== null && lead === paneId ? LEAD_LIMITS : null
  }
}
