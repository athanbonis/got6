import path from "node:path"

// Multiple accounts (beta): an existing login folder the owner adds by path (e.g. ~/.claude-smt). Pure, so it is tested.
// This only checks the folder itself is a folder; it reads nothing inside (plan usage reads only the login file, read-only).

export type FolderRefusal = "bad_folder" | "default_folder" | "folder_taken"

export interface FolderRules {
  platform: NodeJS.Platform
  homedir: string
  // The kind's default login folder (its main account); null when the kind does not name one.
  defaultFolder: string | null
  // Got6's data folder: its own account folders live there, so a path inside it is refused.
  dataDir: string
  // Folders other accounts of the kind already use (live and removed).
  taken: readonly string[]
}

export const MAX_FOLDER_LENGTH = 1024

// The folder to check and store, or why not: an absolute path (a leading ~ is the home folder), never a network path
// on Windows, never the default login folder, Got6's data folder or a folder another account uses.
export function checkAccountFolder(raw: unknown, rules: FolderRules): { folder: string } | { error: FolderRefusal } {
  if (typeof raw !== "string") return { error: "bad_folder" }
  const text = raw.trim()
  if (text === "" || text.length > MAX_FOLDER_LENGTH || /[\u0000-\u001f]/.test(text)) return { error: "bad_folder" }
  const win = rules.platform === "win32"
  const p = win ? path.win32 : path.posix
  const expanded = text === "~" ? rules.homedir : /^~[\\/]/.test(text) ? p.join(rules.homedir, text.slice(2)) : text
  // Windows: a drive path only. "\x" (current drive) and "\\server\share" (a network path: checking it would reach out) are refused.
  if (win ? !/^[A-Za-z]:[\\/]/.test(expanded) : !p.isAbsolute(expanded)) return { error: "bad_folder" }
  const folder = p.resolve(expanded)
  const same = (a: string, b: string): boolean => (win || rules.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b)
  const inside = (parent: string, child: string): boolean => {
    const rel = p.relative(win ? parent.toLowerCase() : parent, win ? child.toLowerCase() : child)
    return rel === "" || (!rel.startsWith("..") && !p.isAbsolute(rel))
  }
  if (rules.defaultFolder !== null && same(folder, p.resolve(rules.defaultFolder))) return { error: "default_folder" }
  if (inside(p.resolve(rules.dataDir), folder) || inside(folder, p.resolve(rules.dataDir))) return { error: "bad_folder" }
  if (rules.taken.some((other) => same(p.resolve(other), folder))) return { error: "folder_taken" }
  return { folder }
}
