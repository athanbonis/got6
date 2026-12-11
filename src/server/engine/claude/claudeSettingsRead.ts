import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import { checkSettingValue, type SettingId, type SettingValue } from "../../../shared/got6Settings.js"

// Read-only look at Claude Code's own settings, to show where a Got6 setting's value comes from: the owner's user
// file and the company's managed (policy) file. Never writes. Only what clearly corresponds is mapped.
// https://code.claude.com/docs/en/settings and https://code.claude.com/docs/en/env-vars

export type SourceValues = Partial<Record<SettingId, SettingValue>>

export interface ClaudeSources {
  user: SourceValues
  policy: SourceValues
}

// Reads the whole text of a file; null when missing or unreadable.
export type ReadText = (file: string) => string | null

export type ReadClaudeSources = () => ClaudeSources

const MAX_FILE_BYTES = 1_000_000

export function managedSettingsPath(platform: NodeJS.Platform): string {
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode\\managed-settings.json"
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode/managed-settings.json"
  return "/etc/claude-code/managed-settings.json"
}

function envValue(env: Record<string, unknown>, name: string): unknown {
  const value = env[name]
  return typeof value === "number" ? value : typeof value === "string" ? value.trim() : undefined
}

export function parseClaudeSettings(text: string | null): SourceValues {
  let parsed: unknown
  try {
    parsed = JSON.parse(text ?? "")
  } catch {
    return {}
  }
  if (!isRecord(parsed)) return {}
  const out: SourceValues = {}
  const put = (id: SettingId, value: unknown): void => {
    const checked = checkSettingValue(id, value)
    if (checked !== null) out[id] = checked
  }
  const env = isRecord(parsed.env) ? parsed.env : {}
  put("subagentModel", envValue(env, "CLAUDE_CODE_SUBAGENT_MODEL"))
  const cap = envValue(env, "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS")
  put("helperCap", typeof cap === "string" && /^\d{1,3}$/.test(cap) ? Number(cap) : cap)
  put("cacheTtl", envValue(env, "CLAUDE_CODE_PROMPT_CACHE_TTL"))
  return out
}

export function readClaudeSources(deps: { readText: ReadText; home: string; platform: NodeJS.Platform }): ClaudeSources {
  const read = (file: string): SourceValues => {
    try {
      return parseClaudeSettings(deps.readText(file))
    } catch {
      return {}
    }
  }
  return { user: read(path.join(deps.home, ".claude", "settings.json")), policy: read(managedSettingsPath(deps.platform)) }
}

export const readTextFile: ReadText = (file) => {
  try {
    if (statSync(file).size > MAX_FILE_BYTES) return null
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}
