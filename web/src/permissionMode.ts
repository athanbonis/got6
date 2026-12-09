import { isRecord } from "../../src/shared/guards.js"
import { isPermissionMode, type PermissionMode, type PermissionModeView } from "../../src/shared/permissionMode.js"

export const PERMISSION_MODE_OPTIONS: readonly { mode: PermissionMode; label: string }[] = [
  { mode: "auto", label: "Auto: safe actions run, risky ones ask" },
  { mode: "ask", label: "Ask: anything not already allowed asks first" },
  { mode: "edits", label: "Edits: file edits run, the rest asks" },
]

// The option's label, e.g. for a mode shown but set elsewhere.
export function modeLabel(mode: PermissionMode): string {
  return PERMISSION_MODE_OPTIONS.find((option) => option.mode === mode)?.label ?? mode
}

export function isPermissionModeView(value: unknown): value is PermissionModeView {
  return isRecord(value) && isPermissionMode(value.mode)
}
