import type { ToolReader } from "../core/readTool.js"
import { plural, suggestedName, type SourceItem } from "../../shared/foundProjects.js"
import { isRecord } from "../../shared/guards.js"
import { findOrca, type OrcaIdentityDeps } from "./orcaIdentity.js"
import type { OrcaState } from "../settings/sourceChecks.js"

// Setup's "Your projects", from Orca: its repos and, under each, a count of its worktrees. Two read commands only, run
// through the launcher proven in orcaIdentity.ts: `repo list --json` and `worktree list --json`. Nothing is sent to
// Orca, its profile database is never opened and the app is never started: only `orca open` launches it, and Got6
// never calls that. Shapes from github.com/stablyai/orca at commit 6466ef72a802a3c1856949bdb3c0a700eedb1ffa:
// the CLI prints {id, ok: true, result, _meta}; repo list's result is {repos: Repo[]} (src/shared/repository/repo-types.ts),
// worktree list's is {worktrees, totalCount, truncated} with 200 rows unless --limit is given
// (src/main/runtime/workspaces/managed-workspace-operations.ts:21). A repo on another host has connectionId or an
// executionHostId other than "local"; a worktree has hostId.
const WORKTREE_LIMIT = "1000"

// Inside an Orca terminal these variables make the launcher run another program (ORCA_CLI_COMMAND) or ask another host
// (ORCA_ENVIRONMENT, ORCA_PAIRING_CODE), so none of them are passed on.
const ORCA_ENV = "ORCA_"

export const ORCA_NOT_READY = "Orca is installed but did not answer. Open Orca and turn its command on in Settings, then look again."
export const ORCA_NO_COMMAND = "To bring in Orca projects, open Orca, register its command in Settings, then look again."

export interface OrcaResult {
  items: SourceItem[]
  // One short line for the owner when Orca is installed but could not answer; null otherwise.
  note: string | null
}

function result(text: string | null, key: string): Record<string, unknown>[] | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed) || parsed.ok !== true || !isRecord(parsed.result)) return null
    const items = parsed.result[key]
    return Array.isArray(items) ? items.filter(isRecord) : null
  } catch {
    return null
  }
}

const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)
const remote = (host: unknown): boolean => typeof host === "string" && host !== "" && host !== "local"

// Pure: the two outputs as items. A repo on another host, a hidden one and one with no absolute folder are left out.
export function parseOrca(repos: string | null, worktrees: string | null): SourceItem[] {
  const repoList = result(repos, "repos") ?? []
  const treeList = result(worktrees, "worktrees") ?? []
  const items: SourceItem[] = []
  for (const repo of repoList) {
    const id = str(repo.id)
    const folder = str(repo.path)
    const name = str(repo.displayName)
    if (id === null || folder === null || name === null || !folder.startsWith("/")) continue
    if (str(repo.connectionId) !== null || remote(repo.executionHostId) || typeof repo.hiddenAt === "number") continue
    const trees = treeList.filter((tree) => tree.repoId === id && tree.isMainWorktree !== true && tree.isArchived !== true && !remote(tree.hostId))
    const dates = [repo.addedAt, ...trees.map((tree) => tree.lastActivityAt)].filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    items.push({ source: "orca", folder, name: suggestedName(name), lastUsed: Math.max(0, ...dates), seen: [], chips: trees.length > 0 ? [plural(trees.length, "worktree")] : [], place: null })
  }
  return items
}

// ready: it answered. no-answer: its launcher is proven but gave no list. no-command: it looks installed, with no launcher to run.
type OrcaAnswer = "ready" | "no-answer" | "no-command" | "missing"

function noteFor(answer: "no-answer" | "no-command"): string {
  return answer === "no-command" ? ORCA_NO_COMMAND : ORCA_NOT_READY
}

async function askRepos(read: ToolReader, identity: OrcaIdentityDeps): Promise<{ answer: OrcaAnswer; command: string | null; repos: string | null }> {
  const found = await findOrca(identity)
  if (found.command === null) return { answer: found.installed ? "no-command" : "missing", command: null, repos: null }
  const repos = await read(found.command, ["repo", "list", "--json"], ORCA_ENV)
  return { answer: result(repos, "repos") === null ? "no-answer" : "ready", command: found.command, repos }
}

// Setup's check: the import's own proof and first question, without the worktrees.
export async function orcaAnswer(read: ToolReader, identity: OrcaIdentityDeps): Promise<OrcaState> {
  const { answer } = await askRepos(read, identity)
  if (answer === "ready" || answer === "missing") return { state: answer }
  return { state: "no-answer", note: noteFor(answer) }
}

export async function orcaItems(read: ToolReader, identity: OrcaIdentityDeps): Promise<OrcaResult> {
  const { answer, command, repos } = await askRepos(read, identity)
  if (command === null || answer !== "ready") return { items: [], note: answer === "ready" || answer === "missing" ? null : noteFor(answer) }
  const worktrees = await read(command, ["worktree", "list", "--json", "--limit", WORKTREE_LIMIT], ORCA_ENV)
  return { items: parseOrca(repos, worktrees), note: null }
}
