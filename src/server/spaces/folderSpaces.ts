import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { isGitCheckout } from "../core/folders.js"
import { claimFolder, projectSlug, removeProjectFolder, type ProjectResult } from "../core/projectFolder.js"

// Spaces as folders: a space with no repo is a plain folder, <root>/spaces/<slug>, with SPACE.md. No git.
// The old beta switch file (folder-spaces.json) is ignored.

const SPACES_DIR = "spaces"
export const SPACE_FILE = "SPACE.md"

export function spaceFileText(name: string): string {
  return `# ${name}\n\nNotes for agents working in this space. Only the owner edits this file; agents may suggest changes in chat.\n`
}

export async function createSpaceFolder(root: string, name: string): Promise<ProjectResult> {
  const parent = path.join(root, SPACES_DIR)
  try {
    await mkdir(parent, { recursive: true })
  } catch {
    return { ok: false }
  }
  const folder = await claimFolder(parent, projectSlug(name))
  if (folder === null) return { ok: false }
  try {
    await writeFile(path.join(folder, SPACE_FILE), spaceFileText(name), { encoding: "utf8", flag: "wx" })
    return { ok: true, path: folder }
  } catch {
    await removeProjectFolder(folder)
    return { ok: false }
  }
}

// A folder right inside <root>/spaces. A clone of a GitHub org named "spaces" lands there too, so callers also check it is no repo.
export function isSpaceFolderPath(root: string, folder: string): boolean {
  const relative = path.relative(path.join(root, SPACES_DIR), folder)
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) && !relative.includes(path.sep)
}

// A plain space folder: right inside <root>/spaces and no git checkout.
export async function isPlainSpaceFolder(root: string | undefined, folder: string | null): Promise<boolean> {
  return root !== undefined && folder !== null && isSpaceFolderPath(root, folder) && !(await isGitCheckout(folder))
}
