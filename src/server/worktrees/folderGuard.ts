import { statSync } from "node:fs"
import path from "node:path"
import { MAIN_CHECKOUT_DENIED, realish, TOO_LONG_DENIED } from "./deferredWorktree.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { FolderAgentRecord, FolderAgents } from "./folderAgents.js"
import { SPACE_FILE } from "../spaces/folderSpaces.js"
import { repoLabel, type RepoRecord, type RepoRecords } from "../repos/repoRecords.js"
import { isInsideFolder, isReadOnlyCommand, type GuardAction } from "./writeGuard.js"

// Spaces as folders: the write guard for an agent working in a plain space folder with N attached repos.
// Writes in a repo's main checkout (other agents' worktrees included) and in SPACE.md are denied; writes in the agent's own
// worktrees and anywhere else in the space folder are allowed. Agent-neutral: each agent's hook maps its tools to actions.

export interface FolderRepo {
  // The repo's main checkout.
  top: string
  // This agent's own worktree in it; null until Got6 made one.
  own: string | null
}

export interface FolderPlace {
  // Where the agent is now, as its hook reports it.
  cwd: string
  spaceFile: string
  repos: readonly FolderRepo[]
  windows: boolean
}

export type FolderDecision = { allow: true } | { allow: false; why: "main_checkout"; repo: number } | { allow: false; why: "space_file" } | { allow: false; why: "too_long" }

const ALLOW: FolderDecision = { allow: true }

function pathsFor(windows: boolean): typeof path.win32 {
  return windows ? path.win32 : path.posix
}

function samePath(a: string, b: string, windows: boolean): boolean {
  return isInsideFolder(a, b, windows) && isInsideFolder(b, a, windows)
}

// The repo whose main checkout holds this path outside the agent's own worktree there; -1 for none.
function mainCheckoutOf(file: string, place: FolderPlace): number {
  return place.repos.findIndex((repo) => isInsideFolder(file, repo.top, place.windows) && !(repo.own !== null && isInsideFolder(file, repo.own, place.windows)))
}

function inOwnWorktree(cwd: string, place: FolderPlace): boolean {
  return place.repos.some((repo) => repo.own !== null && isInsideFolder(cwd, repo.own, place.windows))
}

// A command is text; a path in it is matched as written, both slash styles, and on Windows also as Git Bash writes it (/c/...).
function forms(folder: string, windows: boolean): string[] {
  const slashed = folder.replace(/\\/g, "/").replace(/\/+$/, "")
  const drive = /^([A-Za-z]):\/(.*)$/.exec(slashed)
  const all = drive ? [slashed, `/${drive[1]}/${drive[2]}`] : [slashed]
  return windows ? all.map((form) => form.toLowerCase()) : all
}

const NAME_CHAR = /[A-Za-z0-9._-]/

// The rest of the path a mention starts: up to a space, quote or shell character.
const PATH_REST = /^[^\s'"`;|&<>()]*/
const CLIMB = /(^|\/)\.\.(\/|$)/

// Takes out each mention of the agent's own worktrees, unless a ".." segment anywhere in the rest of that path could climb out.
function withoutOwn(text: string, owns: readonly string[]): string {
  let out = text
  for (const own of owns) {
    let index = out.indexOf(own)
    while (index !== -1) {
      const after = out.slice(index + own.length)
      const next = after[0]
      if ((next === undefined || !NAME_CHAR.test(next)) && !CLIMB.test(PATH_REST.exec(after)?.[0] ?? "")) out = `${out.slice(0, index)} ${after}`
      index = out.indexOf(own, index + 1)
    }
  }
  return out
}

function mentions(text: string, folder: string): boolean {
  let index = text.indexOf(folder)
  while (index !== -1) {
    const next = text[index + folder.length]
    if (next === undefined || !NAME_CHAR.test(next)) return true
    index = text.indexOf(folder, index + 1)
  }
  return false
}

// The repo a command names by path outside the agent's own worktree; -1 for none. A rail, not a sandbox: a relative path is not seen.
function namedRepo(command: string, place: FolderPlace): number {
  const plain = command.replace(/\\/g, "/").replace(/\/{2,}/g, "/")
  const text = place.windows ? plain.toLowerCase() : plain
  const owns = place.repos.flatMap((repo) => (repo.own === null ? [] : forms(repo.own, place.windows)))
  const rest = withoutOwn(text, owns)
  return place.repos.findIndex((repo) => forms(repo.top, place.windows).some((form) => mentions(rest, form)))
}

// On Windows, Git Bash writes C:\x as /c/x; read that as the drive path.
export function drivePath(file: string, windows: boolean): string {
  const drive = windows ? /^\/([A-Za-z])(\/|$)/.exec(file) : null
  return drive ? `${(drive[1] ?? "").toUpperCase()}:\\${file.slice(3)}` : file
}

const SPACE_FILE_WORD =/(^|[^A-Za-z0-9._-])space\.md($|[^A-Za-z0-9._-])/i

export function folderGuardDecision(action: GuardAction, place: FolderPlace): FolderDecision {
  if (action.kind === "other") return ALLOW
  if (action.kind === "oversized") return action.tool === "command" && inOwnWorktree(place.cwd, place) ? ALLOW : { allow: false, why: "too_long" }
  if (action.kind === "edit") {
    const file = pathsFor(place.windows).resolve(place.cwd, drivePath(action.path, place.windows))
    if (samePath(file, place.spaceFile, place.windows)) return { allow: false, why: "space_file" }
    const repo = mainCheckoutOf(file, place)
    return repo === -1 ? ALLOW : { allow: false, why: "main_checkout", repo }
  }
  if (isReadOnlyCommand(action.command, action.shell)) return ALLOW
  const here = mainCheckoutOf(place.cwd, place)
  if (here !== -1) return { allow: false, why: "main_checkout", repo: here }
  const named = namedRepo(action.command, place)
  if (named !== -1) return { allow: false, why: "main_checkout", repo: named }
  // SPACE.md by name is the owner's file, wherever the command runs.
  if (SPACE_FILE_WORD.test(action.command)) return { allow: false, why: "space_file" }
  return ALLOW
}

// The real paths the decision compares, so a link or a short 8.3 name cannot step around it.
export async function realPlace(cwd: string, spaceFile: string, repos: readonly FolderRepo[], windows: boolean): Promise<FolderPlace> {
  const [realCwd, realFile, realRepos] = await Promise.all([
    realish(cwd),
    realish(spaceFile),
    Promise.all(repos.map(async (repo) => ({ top: await realish(repo.top), own: repo.own === null ? null : await realish(repo.own) }))),
  ])
  return { cwd: realCwd, spaceFile: realFile, repos: realRepos, windows }
}

export async function realAction(cwd: string, action: GuardAction): Promise<GuardAction> {
  return action.kind === "edit" ? { kind: "edit", path: await realish(path.resolve(cwd, drivePath(action.path, process.platform === "win32"))) } : action
}

export const SPACE_FILE_DENIED = `${SPACE_FILE} holds the owner's notes; agents do not change it. Suggest the change in chat instead.`

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface FolderGuardDeps {
  findAgent: (paneId: string) => SnapshotAgent | undefined
  agents: Pick<FolderAgents, "find" | "ofPane">
  repos: Pick<RepoRecords, "attached" | "get">
  // How this agent kind asks Got6 for a worktree in a repo, for the deny text; null when it cannot.
  askText: (kind: string, repo: string) => string | null
  windows?: boolean
}

// The repos an agent works with: those attached to its space now, and any it still has a worktree in.
export function agentRepos(record: FolderAgentRecord, repos: Pick<RepoRecords, "attached" | "get">): { repo: RepoRecord; own: string | null }[] {
  const attached = repos.attached(record.workspaceId)
  const kept = record.worktrees.flatMap((made) => (attached.some((repo) => repo.id === made.repoId) ? [] : (repos.get(made.repoId) ?? [])))
  return [...attached, ...kept].map((repo) => ({ repo, own: record.worktrees.find((made) => made.repoId === repo.id)?.folder ?? null }))
}

// What a run in a plain space folder gets added: each repo's main checkout still on disk; its worktrees sit inside them.
export function folderRunDirs(record: FolderAgentRecord, repos: Pick<RepoRecords, "attached" | "get">): string[] {
  return agentRepos(record, repos).map(({ repo }) => repo.path).filter((folder) => {
    try {
      return statSync(folder).isDirectory()
    } catch {
      return false
    }
  })
}

export interface FolderGuard {
  // Null for an agent not in a folder space (another guard decides); otherwise why the call is denied, or null for allow.
  guard(paneId: string, cwd: string, action: GuardAction): Promise<{ deny: string | null } | null>
}

export const CHECK_FAILED_DENIED = "Got6 could not check this call, so it was denied. Try again."

export function createFolderGuard(deps: FolderGuardDeps): FolderGuard {
  const windows = deps.windows ?? process.platform === "win32"

  const decide = async (kind: string | null, record: FolderAgentRecord, cwd: string, action: GuardAction): Promise<{ deny: string | null }> => {
    const repos = agentRepos(record, deps.repos)
    const place = await realPlace(cwd, path.join(record.folder, SPACE_FILE), repos.map(({ repo, own }) => ({ top: repo.path, own })), windows)
    const decision = folderGuardDecision(await realAction(place.cwd, action), place)
    if (decision.allow) return { deny: null }
    if (decision.why === "space_file") return { deny: SPACE_FILE_DENIED }
    if (decision.why === "too_long") return { deny: TOO_LONG_DENIED }
    const hit = repos[decision.repo]
    if (hit === undefined) return { deny: MAIN_CHECKOUT_DENIED }
    const name = repoLabel(hit.repo)
    if (hit.own !== null) return { deny: `That is ${name}'s main checkout or another agent's worktree. Work in your worktree at ${hit.own}.` }
    return { deny: (kind === null ? null : deps.askText(kind, name)) ?? `That is ${name}'s main checkout. Agents do not edit it here.` }
  }

  return {
    async guard(paneId, cwd, action) {
      // A run may call before the poll lists its agent; the pane's record still guards it then.
      const agent = deps.findAgent(paneId)
      const record = agent ? deps.agents.find(agent) : deps.agents.ofPane(paneId)
      if (record === null) return null
      // Known to be in a folder space: a check that fails denies, so a write never slips through unchecked.
      return decide(agent?.agentType ?? null, record, cwd, action).catch(() => ({ deny: CHECK_FAILED_DENIED }))
    },
  }
}
