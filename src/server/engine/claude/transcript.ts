import { cp, readdir, readFile } from "node:fs/promises"
import nodePath from "node:path"
import type { TranscriptItem } from "../../../shared/types.js"

type Line = { type: "user" | "assistant"; isMeta: boolean; content: unknown }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseLine(raw: string): Line | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.message)) return null
  const type = parsed.type
  if (type !== "user" && type !== "assistant") return null
  return { type, isMeta: parsed.isMeta === true, content: parsed.message.content }
}

async function readLines(path: string): Promise<Line[]> {
  let raw: string
  try {
    raw = await readFile(path, "utf8")
  } catch {
    // A missing or unreadable session file just means nothing to show yet.
    return []
  }
  return raw.split(/\r?\n/).flatMap((line) => {
    const parsed = line.trim() ? parseLine(line) : null
    return parsed ? [parsed] : []
  })
}

function blocks(content: unknown): Record<string, unknown>[] {
  return Array.isArray(content) ? content.filter(isRecord) : []
}

function joinedText(content: unknown): string {
  if (typeof content === "string") return content.trim()
  return blocks(content)
    .flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []))
    .join("\n\n")
    .trim()
}

function toolNames(content: unknown): string[] {
  return blocks(content).flatMap((block) =>
    block.type === "tool_use" && typeof block.name === "string" ? [block.name] : [],
  )
}

function toItems(line: Line): TranscriptItem[] {
  // Meta user lines are context the client injected, not something the user typed.
  if (line.type === "user") {
    const text = line.isMeta ? "" : joinedText(line.content)
    return text ? [{ role: "user", text }] : []
  }
  const text = joinedText(line.content)
  const items: TranscriptItem[] = text ? [{ role: "assistant", text }] : []
  return items.concat(toolNames(line.content).map((name): TranscriptItem => ({ role: "tool", text: name })))
}

export async function readTranscript(path: string): Promise<TranscriptItem[]> {
  return (await readLines(path)).flatMap(toItems)
}

export async function readLastAssistantText(path: string): Promise<string | null> {
  const lines = await readLines(path)
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].type !== "assistant") continue
    const text = joinedText(lines[i].content)
    if (text) return text
  }
  return null
}

// Claude Code keeps a folder's sessions in ~/.claude/projects/<the folder with every other character as "-">, and
// --resume finds a session only under the folder it runs in. Very long names are left alone: Claude Code may shorten them.
const MAX_PROJECT_KEY = 200

export function claudeProjectKey(folder: string): string {
  return folder.replace(/[^a-zA-Z0-9]/g, "-")
}

// configDir: the Claude config folder holding projects/ (CLAUDE_CONFIG_DIR or ~/.claude).
// After Got6 moved a folder: copies the sessions kept for it, and for folders inside it, to the new folder's name, so a
// resume there finds them. Copies only what is missing there; never moves, changes or deletes Claude Code's data.
// A name that only starts like the old folder (a sibling "shop-2" for "shop") maps to its own place in the new folder.
export async function copyClaudeSessions(configDir: string, from: string, to: string): Promise<number> {
  const projects = nodePath.join(configDir, "projects")
  const oldKey = claudeProjectKey(from)
  const newKey = claudeProjectKey(to)
  const names = await readdir(projects).catch(() => [])
  let copied = 0
  for (const name of names) {
    if (name !== oldKey && !name.startsWith(`${oldKey}-`)) continue
    const target = newKey + name.slice(oldKey.length)
    if (name.length > MAX_PROJECT_KEY || target.length > MAX_PROJECT_KEY) continue
    await cp(nodePath.join(projects, name), nodePath.join(projects, target), { recursive: true, force: false, errorOnExist: false })
    copied++
  }
  return copied
}
