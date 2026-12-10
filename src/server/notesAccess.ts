import { lstat, realpath } from "node:fs/promises"
import path from "node:path"

// The lead's "notes without asking" rule: a file write is allowed unasked only when the file lands inside one of the
// given folders, once symlinks are resolved. Agent-neutral; the adapter says which calls write which files.

export interface NotesFs {
  realpath(file: string): Promise<string>
  // True when something is there, even a dangling link.
  exists(file: string): Promise<boolean>
}

export const REAL_NOTES_FS: NotesFs = {
  realpath: (file) => realpath(file),
  exists: async (file) => {
    try {
      await lstat(file)
      return true
    } catch {
      return false
    }
  },
}

// Windows device and UNC prefixes (\\server, \\?\, \\.\), and a colon after the drive (an alternate data stream).
function unsafeWindowsPath(file: string): boolean {
  if (file.startsWith("\\\\") || file.startsWith("//")) return true
  return file.slice(2).includes(":")
}

// The real path of a file that may not exist yet: its nearest existing parent's real path plus the rest.
async function resolveReal(file: string, fs: NotesFs, flavour: typeof path.posix): Promise<string | null> {
  const rest: string[] = []
  let current = file
  for (;;) {
    try {
      return flavour.join(await fs.realpath(current), ...rest.reverse())
    } catch {
      // A dangling link would be written through to wherever it points.
      if (await fs.exists(current)) return null
      const parent = flavour.dirname(current)
      if (parent === current) return null
      rest.push(flavour.basename(current))
      current = parent
    }
  }
}

// The real path of a file that may not exist yet; null for a dangling link on the way or an unsafe path.
export async function realPathOf(file: string, platform: NodeJS.Platform = process.platform, fs: NotesFs = REAL_NOTES_FS): Promise<string | null> {
  const windows = platform === "win32"
  const flavour = windows ? path.win32 : path.posix
  if (file === "" || file.includes("\0") || !flavour.isAbsolute(file) || (windows && unsafeWindowsPath(file))) return null
  return resolveReal(flavour.resolve(file), fs, flavour)
}

export async function isInsideFolders(file: unknown, folders: readonly string[], platform: NodeJS.Platform = process.platform, fs: NotesFs = REAL_NOTES_FS): Promise<boolean> {
  if (typeof file !== "string" || file === "" || file.includes("\0")) return false
  const windows = platform === "win32"
  const flavour = windows ? path.win32 : path.posix
  if (!flavour.isAbsolute(file) || (windows && unsafeWindowsPath(file))) return false
  const real = await resolveReal(flavour.resolve(file), fs, flavour)
  if (real === null) return false
  const fold = (value: string): string => (windows ? value.toLowerCase() : value)
  for (const folder of folders) {
    if (folder === "" || !flavour.isAbsolute(folder)) continue
    const root = await resolveReal(flavour.resolve(folder), fs, flavour)
    if (root === null) continue
    const relative = flavour.relative(fold(root), fold(real))
    if (relative === "" || relative.startsWith("..") || flavour.isAbsolute(relative)) continue
    // Never a hidden file or folder (.claude, .mcp.json, .git, .env) or an agent's instructions (CLAUDE.md, AGENTS.md,
    // SPACE.md): those change how agents run, so they still ask. Nor anything inside a git checkout.
    const parts = relative.split(flavour.sep)
    if (parts.some((part) => part.startsWith("."))) return false
    if (INSTRUCTION_FILES.has((parts.at(-1) ?? "").toLowerCase())) return false
    let dir = root
    for (const part of parts.slice(0, -1)) {
      if (await fs.exists(flavour.join(dir, ".git"))) return false
      dir = flavour.join(dir, part)
    }
    return !(await fs.exists(flavour.join(dir, ".git")))
  }
  return false
}

const INSTRUCTION_FILES = new Set(["claude.md", "claude.local.md", "agents.md", "space.md"])

// Allowed unasked: the call writes at least one file and every one of them is inside the folders.
export async function notesWriteAllowed(writes: readonly string[] | undefined, folders: readonly string[], platform?: NodeJS.Platform, fs?: NotesFs): Promise<boolean> {
  if (writes === undefined || writes.length === 0) return false
  for (const file of writes) if (!(await isInsideFolders(file, folders, platform, fs))) return false
  return true
}
