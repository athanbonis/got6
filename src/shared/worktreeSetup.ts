import { isRecord } from "./guards.js"

// A space's opt-in setup for each new agent worktree: ignored files to copy in, and one command to run there.
export interface WorktreeSetup {
  files: string[]
  command: string
}

export const MAX_SETUP_FILES = 20
export const MAX_SETUP_PATH = 200
export const MAX_SETUP_COMMAND = 500
export const EMPTY_SETUP: WorktreeSetup = { files: [], command: "" }

export type SetupError = "bad_body" | "too_many_files" | "bad_file" | "bad_command"
export type SetupCheck = { ok: true; setup: WorktreeSetup } | { ok: false; error: SetupError; index?: number }

// What the Settings tab shows, read-only parts included.
export interface WorktreeSetupView {
  // False when the space has no git checkout as its home; nothing can be set then.
  available: boolean
  files: string[]
  command: string
  // Ignored files found in the home the owner may tick.
  candidates: string[]
  // Lines of .worktreeinclude that are not Got6's, shown as they are.
  otherLines: string[]
}

// No pattern characters, so each line in .worktreeinclude names exactly one file.
const PATTERN_CHARS = /[*?[\]\\!#:"<>|]/

// A plain relative path inside the home, written with "/"; null when it is not one.
export function checkSetupPath(raw: string): string | null {
  if (raw.length === 0 || raw.length > MAX_SETUP_PATH) return null
  if (/[\u0000-\u001f\u007f]/.test(raw) || PATTERN_CHARS.test(raw)) return null
  if (raw.startsWith("/") || raw.endsWith("/") || /^[A-Za-z]:/.test(raw)) return null
  const segments = raw.split("/")
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment !== segment.trim() || segment.endsWith("."))) return null
  if (segments[0]?.toLowerCase() === ".git") return null
  return raw
}

// One line: a newline would make it a script, which nobody asked for.
export function checkSetupCommand(raw: string): string | null {
  const command = raw.trim()
  if (command.length > MAX_SETUP_COMMAND || /[\u0000-\u001f\u007f]/.test(command)) return null
  return command
}

export function checkWorktreeSetup(input: unknown): SetupCheck {
  if (!isRecord(input) || !Array.isArray(input.files) || typeof input.command !== "string") return { ok: false, error: "bad_body" }
  if (input.files.length > MAX_SETUP_FILES) return { ok: false, error: "too_many_files" }
  const files: string[] = []
  for (const [index, file] of input.files.entries()) {
    const checked = typeof file === "string" ? checkSetupPath(file) : null
    if (checked === null) return { ok: false, error: "bad_file", index }
    if (!files.includes(checked)) files.push(checked)
  }
  const command = checkSetupCommand(input.command)
  if (command === null) return { ok: false, error: "bad_command" }
  return { ok: true, setup: { files, command } }
}
