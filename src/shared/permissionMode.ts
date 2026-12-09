import { isRecord } from "./guards.js"

// How freely a space's agents act before asking. Agent-neutral; each adapter maps it to its own flag.
// auto: the agent decides what is safe; ask: anything not already allowed is asked; edits: file edits run, the rest is asked.
export const PERMISSION_MODES = ["auto", "ask", "edits"] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]
export const DEFAULT_PERMISSION_MODE: PermissionMode = "auto"

// What the space's settings show.
export interface PermissionModeView {
  mode: PermissionMode
}

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value)
}

export function checkPermissionModeBody(input: unknown): PermissionMode | null {
  return isRecord(input) && isPermissionMode(input.mode) ? input.mode : null
}

const STRICTNESS: Record<PermissionMode, number> = { auto: 0, edits: 1, ask: 2 }

// The one that asks more; undefined counts as no limit. The owner decided (2 Dec 2026) that a stricter space or job wins.
export function stricterMode(a: PermissionMode | undefined, b: PermissionMode | undefined): PermissionMode | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return STRICTNESS[b] > STRICTNESS[a] ? b : a
}
