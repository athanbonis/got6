import { appendFile, mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { GitRunner } from "./git.js"

// Keeps a folder Got6 writes into a repo out of commits: when git does not ignore it yet, it goes into that clone's
// .git/info/exclude (local only, never committed). Best effort: not a repo, or any failure, changes nothing.
export async function excludeLocally(cwd: string, folder: string, git: GitRunner): Promise<boolean> {
  const entry = `${folder.replace(/\/+$/, "")}/`
  try {
    const ignored = await git(cwd, ["check-ignore", "-q", "--", entry])
    // 0: already ignored; 128: not a repo (or another git error).
    if (ignored.code !== 1) return false
    const common = await git(cwd, ["rev-parse", "--git-common-dir"])
    if (common.code !== 0 || common.stdout.trim() === "") return false
    const info = path.join(path.resolve(cwd, common.stdout.trim()), "info")
    const file = path.join(info, "exclude")
    const current = await readFile(file, "utf8").catch(() => "")
    if (current.split(/\r?\n/).some((line) => line.trim() === entry || line.trim() === `/${entry}`)) return false
    await mkdir(info, { recursive: true })
    await appendFile(file, `${current === "" || current.endsWith("\n") ? "" : "\n"}# Added by Got6: its design copies stay out of commits.\n/${entry}\n`)
    return true
  } catch {
    return false
  }
}
