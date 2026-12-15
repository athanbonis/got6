import { lstat, readdir } from "node:fs/promises"
import nodePath from "node:path"
import { isClaudeSessionId } from "./claudeHeadless.js"

// Whether a session file <id>.jsonl is under some project folder of this Claude config folder. Read-only; links are
// not followed. Claude's --resume itself finds an id across project folders, so no copy is needed.
export async function claudeSessionExists(configDir: string, id: string): Promise<boolean> {
  if (!isClaudeSessionId(id)) return false
  const projects = nodePath.join(configDir, "projects")
  for (const name of await readdir(projects).catch(() => [])) {
    const info = await lstat(nodePath.join(projects, name, `${id}.jsonl`)).catch(() => null)
    if (info?.isFile() === true) return true
  }
  return false
}
