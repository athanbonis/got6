import { realpath } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isDirectory, isGitCheckout, isInsideRoot, isRemotePath, normaliseFolder } from "../core/folders.js"
import type { ApprovedFolders } from "./approvedFolders.js"

// A space on a git folder outside the managed root: what may be approved, and the checks made again at every use.
// Real paths only, exact match. Agent-neutral.

export interface OutsideRules {
  home: string
  managedRoot?: string
  dataDir: string
  // Other folders that hold an agent's own settings, such as the Claude folder; never usable.
  keep?: readonly string[]
}

// "~" and "~/x" mean the home folder; anything else is left to normaliseFolder.
export function expandHome(value: unknown, home: string): unknown {
  if (typeof value !== "string") return value
  const text = value.trim()
  if (text === "~") return home
  return /^~[\\/]/.test(text) ? path.join(home, text.slice(2)) : value
}

// Folders that are never approved: the file system root, the home folder (or one holding it), the managed root and the
// data folder (inside, or holding them), and the agents' own settings folders. All given as real paths.
export function isRefusedFolder(real: string, rules: OutsideRules, win: boolean = process.platform === "win32"): boolean {
  const norm = (value: string): string => (win ? value.toLowerCase() : value)
  const target = norm(real)
  if (path.parse(target).root === target) return true
  const same = (other: string): boolean => norm(other) === target
  const within = (other: string): boolean => isInsideRoot(norm(other), target)
  const holds = (other: string): boolean => isInsideRoot(target, norm(other))
  if (same(rules.home) || holds(rules.home)) return true
  for (const own of [rules.managedRoot, rules.dataDir]) if (own !== undefined && (same(own) || within(own) || holds(own))) return true
  const dotted = [path.join(rules.home, ".claude"), path.join(rules.home, ".got6"), ...(rules.keep ?? [])]
  return dotted.some((other) => same(other) || within(other))
}

// Each protected folder as its real path, when it exists, so a link can't hide one.
export async function realRules(rules: OutsideRules): Promise<OutsideRules> {
  const real = async (folder: string): Promise<string> => realpath(folder).catch(() => path.resolve(folder))
  return {
    home: await real(rules.home),
    ...(rules.managedRoot === undefined ? {} : { managedRoot: await real(rules.managedRoot) }),
    dataDir: await real(rules.dataDir),
    keep: await Promise.all((rules.keep ?? []).map(real)),
  }
}

export function defaultRules(dataDir: string, managedRoot: string | undefined, keep: readonly string[] = []): OutsideRules {
  return { home: os.homedir(), ...(managedRoot === undefined ? {} : { managedRoot }), dataDir, keep }
}

export type ApproveError = "bad_folder" | "folder_refused" | "not_a_repo" | "list_full" | "save_failed"
export type ApproveResult = { ok: true; path: string; added: boolean } | { ok: false; error: ApproveError }

// The owner's approval: the folder's real path is checked and recorded. Nothing is read from the folder but whether it is a checkout.
export async function approveFolder(input: unknown, deps: { store: ApprovedFolders; rules: OutsideRules }): Promise<ApproveResult> {
  const given = normaliseFolder(expandHome(input, deps.rules.home))
  if (given === null || isRemotePath(given) || !(await isDirectory(given))) return { ok: false, error: "bad_folder" }
  const real = await realpath(given).catch(() => null)
  if (real === null || isRemotePath(real)) return { ok: false, error: "bad_folder" }
  if (isRefusedFolder(real, await realRules(deps.rules))) return { ok: false, error: "folder_refused" }
  if (!(await isGitCheckout(real))) return { ok: false, error: "not_a_repo" }
  try {
    const added = await deps.store.add(real)
    if (added === "full") return { ok: false, error: "list_full" }
    return { ok: true, path: real, added: added === "done" }
  } catch {
    return { ok: false, error: "save_failed" }
  }
}

export type OutsideUse = { ok: true; path: string } | { ok: false; status: number; error: string }

// A folder given for a new space: approved now by the owner's page (approve), or approved before. The lead and anything
// else gets needs_approval for a folder that is not on the list.
export async function outsideFolderForSpace(cwd: string, input: { approve: boolean; lead: boolean; store: ApprovedFolders; rules: OutsideRules }): Promise<OutsideUse> {
  if (input.approve && !input.lead) {
    const done = await approveFolder(cwd, input)
    if (done.ok) return { ok: true, path: done.path }
    return { ok: false, status: done.error === "save_failed" ? 500 : done.error === "list_full" ? 409 : 400, error: done.error }
  }
  const real = await realpath(cwd).catch(() => null)
  if (real === null || !input.store.has(real)) return { ok: false, status: 403, error: "needs_approval" }
  if (isRefusedFolder(real, await realRules(input.rules))) return { ok: false, status: 400, error: "folder_refused" }
  if (!(await isGitCheckout(real))) return { ok: false, status: 400, error: "not_a_repo" }
  return { ok: true, path: real }
}

// At every start in an outside space: the folder still resolves to the recorded real path, which is still approved.
export async function outsideStillSame(cwd: string, recorded: string, store: ApprovedFolders): Promise<boolean> {
  const real = await realpath(cwd).catch(() => null)
  return real !== null && real === recorded && store.has(real)
}
