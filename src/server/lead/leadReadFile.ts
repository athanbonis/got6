import { isRecord } from "../../shared/guards.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { LEAD_READ_FILE_TOOL } from "../engine/toolNames.js"
import { leadPath, readPlainFile, type PlainRead } from "./leadPaths.js"
import { PAUSED_TEXT } from "./leadTools.js"

// read_file: how a held lead (Codex has no shell) reads a project file; leadFindFiles.ts finds them. Text files only, inside the folders Got6 shows
// previews from, never a dotfile or dot folder (judged on the real path), up to a size cap. Replies never say whether a file
// outside those folders exists.
export const LEAD_READ_MAX_BYTES = 200_000

export type LeadRead = PlainRead

// run_command's folder follows the same rules.
export { folderAllowed } from "./leadPaths.js"

const REFUSALS = {
  not_allowed: "Not allowed. read_file reads text files inside the owner's approved folders; no hidden files or folders.",
  not_found: "Not found.",
  too_large: `Too large: read_file reads files up to ${LEAD_READ_MAX_BYTES} bytes.`,
}

export async function readLeadFile(value: unknown, roots: readonly string[]): Promise<LeadRead> {
  const found = await leadPath(value, roots, "file")
  if (!found.ok) return found
  return found.isDirectory ? { ok: false, error: "not_allowed" } : readPlainFile(found.real, LEAD_READ_MAX_BYTES)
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

