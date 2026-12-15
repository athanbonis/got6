import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { isRecord } from "../../../shared/guards.js"

// In the desk folder's project settings a leading "/" means the project root, so the lead may write its own notes/ folder
// (auto mode blocks those writes otherwise).
export const LEAD_NOTES_RULES: readonly string[] = ["Edit(/notes/**)", "Write(/notes/**)"]

export type LeadSettingsMerge = { kind: "write"; text: string } | { kind: "same" } | { kind: "invalid" }

// Adds the missing rules to permissions.allow of a settings file's text (null: no file). Everything else is kept.
export function mergeLeadSettings(text: string | null): LeadSettingsMerge {
  let data: Record<string, unknown> = {}
  if (text !== null && text.trim() !== "") {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { kind: "invalid" }
    }
    if (!isRecord(parsed)) return { kind: "invalid" }
    data = parsed
  }
  const permissions = data["permissions"]
  if (permissions !== undefined && !isRecord(permissions)) return { kind: "invalid" }
  const allow = permissions?.["allow"]
  if (allow !== undefined && !Array.isArray(allow)) return { kind: "invalid" }
  const have: unknown[] = allow ?? []
  const missing = LEAD_NOTES_RULES.filter((rule) => !have.includes(rule))
  if (missing.length === 0) return { kind: "same" }
  const next = { ...data, permissions: { ...(permissions ?? {}), allow: [...have, ...missing] } }
  return { kind: "write", text: `${JSON.stringify(next, null, 2)}\n` }
}

export type LeadFolderFiles = {
  isFolder: (folder: string) => boolean
  read: (file: string) => string | null
  write: (file: string, text: string) => void
}

const REAL_FILES: LeadFolderFiles = {
  isFolder: (folder) => {
    try {
      return statSync(folder).isDirectory()
    } catch {
      return false
    }
  },
  read: (file) => {
    try {
      return readFileSync(file, "utf8")
    } catch {
      return null
    }
  },
  write: (file, text) => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  },
}

// Makes the lead desk's own .claude/settings.json allow its notes folder. A folder that is not there is left to the start to report. Never throws; a file that is not valid JSON is left alone.
export function prepareClaudeLeadFolder(folder: string, log: (line: string) => void = console.error, files: LeadFolderFiles = REAL_FILES): void {
  const file = path.join(folder, ".claude", "settings.json")
  try {
    if (!files.isFolder(folder)) return
    const merged = mergeLeadSettings(files.read(file))
    if (merged.kind === "invalid") log(`Left ${file} alone: it is not the JSON shape Got6 expects.`)
    else if (merged.kind === "write") files.write(file, merged.text)
  } catch (error) {
    log(`Could not update ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
