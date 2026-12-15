import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
import type { SeenFolder } from "../../../shared/foundProjects.js"
import { readFileHead } from "../../core/folders.js"

// Setup's "Your projects": the folders Codex worked in, read-only. Each session file under $CODEX_HOME/sessions
// (default ~/.codex), sessions/YYYY/MM/DD/rollout-*.jsonl, opens with a session_meta line whose payload has "cwd".
// Only that first line is read; nothing else under that folder is opened, never auth.json. Line shape: unconfirmed
// against the real CLI, so a file that doesn't match is skipped.

const MAX_FILES = 2000
const HEAD_BYTES = 64 * 1024
const LABEL = "Codex"
const ROLLOUT = /^rollout-.*\.jsonl$/

export interface CodexHome {
  env: NodeJS.ProcessEnv
  homedir: string
}

function sessionsFolder(home: CodexHome): string {
  const set = home.env.CODEX_HOME?.trim()
  return path.join(set !== undefined && set !== "" ? set : path.join(home.homedir, ".codex"), "sessions")
}

// The working folder from a session file's first line; null when it is not a session_meta line with one.
export function cwdFromMeta(head: string): string | null {
  const first = head.split("\n", 1)[0] ?? ""
  try {
    const parsed: unknown = JSON.parse(first)
    if (typeof parsed !== "object" || parsed === null || !("payload" in parsed)) return null
    if ("type" in parsed && parsed.type !== "session_meta") return null
    const payload = parsed.payload
    if (typeof payload !== "object" || payload === null || !("cwd" in payload) || typeof payload.cwd !== "string") return null
    return path.isAbsolute(payload.cwd) ? payload.cwd : null
  } catch {
    return null
  }
}

async function names(folder: string, pattern: RegExp): Promise<string[]> {
  const found = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return found.filter((entry) => entry.isDirectory() && pattern.test(entry.name)).map((entry) => entry.name).sort().reverse()
}

// Date folders older than since are not walked; a day's folder is kept whole, as its files carry the times.
function dayStart(year: string, month: string, day: string): number {
  return Date.UTC(Number(year), Number(month) - 1, Number(day))
}

export async function codexRecentFolders(home: CodexHome, since: number): Promise<SeenFolder[]> {
  const root = sessionsFolder(home)
  const found: SeenFolder[] = []
  // The day before since, so a time zone can't drop a day's last sessions.
  const cutoff = since - 24 * 60 * 60_000
  let opened = 0
  for (const year of await names(root, /^\d{4}$/)) {
    for (const month of await names(path.join(root, year), /^\d{2}$/)) {
      for (const day of await names(path.join(root, year, month), /^\d{2}$/)) {
        if (dayStart(year, month, day) < cutoff) return found
        const folder = path.join(root, year, month, day)
        for (const name of await readdir(folder).catch(() => [])) {
          if (!ROLLOUT.test(name)) continue
          if (++opened > MAX_FILES) return found
          const file = path.join(folder, name)
          const info = await lstat(file).catch(() => null)
          if (info?.isFile() !== true || info.mtimeMs < since) continue
          const head = await readFileHead(file, HEAD_BYTES)
          const cwd = head === null ? null : cwdFromMeta(head)
          if (cwd !== null) found.push({ folder: cwd, agent: LABEL, lastUsed: info.mtimeMs })
        }
      }
    }
  }
  return found
}
