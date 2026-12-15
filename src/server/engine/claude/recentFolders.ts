import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
import type { SeenFolder } from "../../../shared/foundProjects.js"
import { readFileHead } from "../../core/folders.js"
import { isClaudeSessionId } from "./claudeHeadless.js"

// Setup's "Your projects": the folders Claude Code worked in, read-only. Claude Code keeps each folder's sessions in
// <config>/projects/<key>/<session>.jsonl, and each line records its working folder as "cwd". Only the newest session file
// of each folder is opened, only its first lines, and only "cwd" is kept; chat text is never read out. The file's name (the
// session id) is kept too, so a row can offer to resume it.

const MAX_FOLDERS = 500
const HEAD_BYTES = 64 * 1024
const LABEL = "Claude Code"

export interface ClaudeHome {
  env: NodeJS.ProcessEnv
  homedir: string
}

function projectsFolder(home: ClaudeHome): string {
  const set = home.env.CLAUDE_CONFIG_DIR?.trim()
  return path.join(set !== undefined && set !== "" ? set : path.join(home.homedir, ".claude"), "projects")
}

// The first "cwd" in a session file's opening lines; null when none is there.
export function cwdFromHead(head: string): string | null {
  for (const line of head.split("\n")) {
    if (!line.includes('"cwd"')) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (typeof parsed === "object" && parsed !== null && "cwd" in parsed && typeof parsed.cwd === "string" && path.isAbsolute(parsed.cwd)) return parsed.cwd
    } catch {
      // A line cut at the read limit, or not JSON.
    }
  }
  return null
}

async function newestSession(folder: string): Promise<{ file: string; mtime: number } | null> {
  const names = await readdir(folder).catch(() => [])
  let best: { file: string; mtime: number } | null = null
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue
    const file = path.join(folder, name)
    const info = await lstat(file).catch(() => null)
    if (info?.isFile() !== true) continue
    if (best === null || info.mtimeMs > best.mtime) best = { file, mtime: info.mtimeMs }
  }
  return best
}

export async function claudeRecentFolders(home: ClaudeHome, since: number): Promise<SeenFolder[]> {
  const root = projectsFolder(home)
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const found: SeenFolder[] = []
  for (const entry of entries.slice(0, MAX_FOLDERS)) {
    if (!entry.isDirectory()) continue
    const newest = await newestSession(path.join(root, entry.name))
    if (newest === null || newest.mtime < since) continue
    const head = await readFileHead(newest.file, HEAD_BYTES)
    const cwd = head === null ? null : cwdFromHead(head)
    const session = path.basename(newest.file, ".jsonl")
    if (cwd !== null) found.push({ folder: cwd, agent: LABEL, lastUsed: newest.mtime, ...(isClaudeSessionId(session) ? { session: { kind: "claude", id: session } } : {}) })
  }
  return found
}
