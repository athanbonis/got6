import { constants } from "node:fs"
import { open, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { LEAD_READ_FILE_TOOL } from "../engine/toolNames.js"
import { isBelow, isDotName, isPlainLocal } from "../previews/htmlPreview.js"
import { checkOpenPath } from "../shell/openPath.js"
import { hideOutside, type Allows } from "../previews/missingPath.js"
import { PAUSED_TEXT } from "./leadTools.js"

// read_file: the only way a held lead (Codex has no shell) reads project files. Text files only, inside the folders Got6 shows
// previews from, never a dotfile or dot folder (judged on the real path), up to a size cap. Replies never say whether a file
// outside those folders exists.
export const LEAD_READ_MAX_BYTES = 200_000

export type LeadRead = { ok: true; text: string } | { ok: false; error: "not_allowed" | "not_found" | "too_large" }

const REFUSALS = {
  not_allowed: "Not allowed. read_file reads text files inside the owner's approved folders; no hidden files or folders.",
  not_found: "Not found.",
  too_large: `Too large: read_file reads files up to ${LEAD_READ_MAX_BYTES} bytes.`,
}

// The real file is below a real root, and no part of the way from it is a dot name.
// orSame: the root itself counts too (a folder to start in; a file is always below one).
async function inRoots(real: string, roots: readonly string[], orSame = false): Promise<boolean> {
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot === null || !(isBelow(realRoot, real) || (orSame && realRoot === real))) continue
    if (!path.relative(realRoot, real).split(path.sep).some(isDotName)) return true
  }
  return false
}

// A real folder run_command may start in: an approved folder itself or below one, no dot folder on the way.
export async function folderAllowed(real: string, roots: readonly string[]): Promise<boolean> {
  return isPlainLocal(real) && (await inRoots(real, roots, true))
}

const allows: Allows = async (real, roots) => isPlainLocal(real) && (await inRoots(real, roots))

async function readChecked(value: unknown, roots: readonly string[]): Promise<LeadRead> {
  if (typeof value !== "string" || !isPlainLocal(value.trim())) return { ok: false, error: "not_allowed" }
  const checked = await checkOpenPath(value)
  if (!checked.ok) return { ok: false, error: checked.error === "not_found" ? "not_found" : "not_allowed" }
  if (checked.isDirectory) return { ok: false, error: "not_allowed" }
  const real = await realpath(checked.path).catch(() => null)
  if (real === null) return { ok: false, error: "not_found" }
  if (!(await allows(real, roots))) return { ok: false, error: "not_allowed" }
  const info = await stat(real).catch(() => null)
  if (info === null) return { ok: false, error: "not_found" }
  if (!info.isFile()) return { ok: false, error: "not_allowed" }
  if (info.size > LEAD_READ_MAX_BYTES) return { ok: false, error: "too_large" }
  // No link at the last step, and the opened file is the one that was checked.
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null)
  if (handle === null) return { ok: false, error: "not_found" }
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) return { ok: false, error: "not_allowed" }
    if (opened.size > LEAD_READ_MAX_BYTES) return { ok: false, error: "too_large" }
    const bytes = await handle.readFile()
    if (bytes.length > LEAD_READ_MAX_BYTES) return { ok: false, error: "too_large" }
    if (bytes.includes(0)) return { ok: false, error: "not_allowed" }
    return { ok: true, text: bytes.toString("utf8") }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export async function readLeadFile(value: unknown, roots: readonly string[]): Promise<LeadRead> {
  return hideOutside(await readChecked(value, roots), value, roots, allows)
}

export function leadReadFileTool(deps: { roots: () => readonly string[]; active: () => "ok" | "paused" | "off" }): McpTool {
  return {
    name: LEAD_READ_FILE_TOOL,
    description: `Reads one text file: path is absolute and inside the owner's approved folders (spaces, their agents' folders). No hidden files or folders, no binary files, up to ${LEAD_READ_MAX_BYTES} bytes. You have no shell, so this is how you read project files.`,
    inputSchema: { type: "object", properties: { path: { type: "string", description: "Absolute path of a text file." } }, required: ["path"] },
    call: async (args) => {
      const active = deps.active()
      if (active === "paused") return { text: PAUSED_TEXT, isError: true }
      if (active === "off") return { text: "The Lead desk is off.", isError: true }
      const done = await readLeadFile(isRecord(args) ? args.path : undefined, deps.roots())
      return done.ok ? { text: done.text, isError: false } : { text: REFUSALS[done.error], isError: true }
    },
  }
}

