import { existsSync } from "node:fs"
import { isRecord } from "../../shared/guards.js"
import { BRANCH_TYPES, MAX_BRANCH, branchCandidate, checkBranchName } from "../../shared/branchName.js"
import { prefixedBranch, prefixedFolderName, slugPrefix, uniquePrefix } from "../../shared/branchPrefix.js"
import { isBranchSafeName } from "../../shared/agentName.js"
import { realish } from "./deferredWorktree.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { FolderAgentRecord, FolderAgents, FolderWorktree } from "./folderAgents.js"
import type { OneAtATime } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import { repoLabel, type RepoRecord, type RepoRecords } from "../repos/repoRecords.js"
import type { RunSetup } from "./setupCommand.js"
import { isInside } from "./worktreeCleanup.js"
import { addWorktreeResult, copyIntoWorktree, includedFiles, mainCheckout } from "./worktreeFiles.js"
import { runSetupJob, type SetupGate } from "./worktreeSetupRun.js"
import { type McpTool } from "../permissions/permissionMcp.js"
import { WORKTREE_MCP_TOOL } from "../engine/toolNames.js"

// Spaces as folders: the worktree operation. An agent in a plain space folder asks for a worktree in an attached repo before
// its first edit there; Got6 makes <repo top>/<agent's worktree folder> on a new <type>/<short-name> branch, copies the repo's
// listed files, runs its setup command, records it for cleanup and answers with the folder. One per repo per agent.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface WorktreeAsk {
  repo: string
  type: string
  shortName: string
}

export type WorktreeAnswer = { ok: true; folder: string; branch: string; text: string } | { ok: false; error: string; text: string }

export interface FolderWorktreeDeps {
  // The shared one-at-a-time guard and a fresh tick: the decision is made on fresh data under it, the git work after.
  guard: OneAtATime
  tick: () => Promise<EngineSnapshot | null>
  agents: FolderAgents
  repos: RepoRecords
  git: GitRunner
  // For the add itself, which can take minutes in a large repo; git when not given.
  slowGit?: GitRunner
  gate: SetupGate
  run: RunSetup
  redact: (text: string) => string
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  // Where the agent kind puts its worktree in a repo's main checkout, and the file listing ignored files to copy; null when it has none.
  worktreeFolderOf: (kind: string) => ((top: string, name: string) => string) | null
  // A kind that keeps each agent's branches under its own folder (Codex's `got6/<agent>/`): every branch Got6 makes for it starts with this.
  branchPrefixOf?: (kind: string, agentName: string) => string
  includeFileOf: (kind: string) => string | null
  // The read-only lead may not edit anywhere, so it gets no worktree; never when not given.
  readOnly?: (paneId: string) => boolean
  wait?: (ms: number) => Promise<void>
  // Before a worktree in a clone other spaces use too: fetches when the last fetch is old. A failure is ignored.
  refresh?: (repo: RepoRecord) => Promise<void>
}

export interface FolderWorktrees {
  make(paneId: string, args: unknown): Promise<WorktreeAnswer>
}

const MAX_REPO_ARG = 200
const MAX_TRIES = 20
const BUSY_TRIES = 20
const BUSY_WAIT_MS = 500

// The operation as a tool on Got6's MCP server, for the agent the run's token belongs to.
export function worktreeMcpTool(make: (args: unknown) => Promise<WorktreeAnswer>): McpTool {
  return {
    name: WORKTREE_MCP_TOOL,
    description: "Asks Got6 for your own worktree in a repo attached to this space, on a new branch <type>/<shortName>. Call it before your first edit in that repo; calling again returns the same worktree.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "The repo's name as listed in your first message." },
        type: { type: "string", enum: [...BRANCH_TYPES] },
        shortName: { type: "string", description: "Lowercase words joined by dashes, e.g. news-feed-panel; a ticket key may go first, e.g. ABC-123-news-feed. <type>/<shortName> is at most 50 characters." },
      },
      required: ["repo", "type", "shortName"],
    },
    call: async (args) => {
      const answer = await make(args)
      return { text: answer.text, isError: !answer.ok }
    },
  }
}

export function parseWorktreeAsk(args: unknown): WorktreeAsk | null {
  if (!isRecord(args)) return null
  const { repo, type, shortName } = args
  if (typeof repo !== "string" || repo.trim() === "" || repo.length > MAX_REPO_ARG) return null
  if (typeof type !== "string" || typeof shortName !== "string") return null
  return { repo: repo.trim(), type, shortName }
}

function refused(error: string, text: string): WorktreeAnswer {
  return { ok: false, error, text }
}

// By id, by name, or by GitHub org/repo; null when no repo or more than one matches.
export function findRepo(repos: readonly RepoRecord[], asked: string): { repo: RepoRecord } | { error: "unknown" | "ambiguous" } {
  const lower = asked.toLowerCase()
  const byId = repos.find((repo) => repo.id === asked)
  if (byId) return { repo: byId }
  const matches = repos.filter((repo) => repoLabel(repo).toLowerCase() === lower || repo.github?.toLowerCase() === lower)
  if (matches.length === 1 && matches[0] !== undefined) return { repo: matches[0] }
  return { error: matches.length === 0 ? "unknown" : "ambiguous" }
}

function namesOf(repos: readonly RepoRecord[]): string {
  return repos.length === 0 ? "none" : repos.map((repo) => repoLabel(repo)).join(", ")
}

function readyText(repo: RepoRecord, made: FolderWorktree, extra: readonly string[]): string {
  return [`Your worktree in ${repoLabel(repo)} is at ${made.folder}, on branch ${made.branch}. Make every change to ${repoLabel(repo)} there.`, ...extra].join("\n\n")
}

// prefix: the space's branch prefix when the repo is shared with another space, else null.
type Plan = { kind: "answer"; answer: WorktreeAnswer } | { kind: "make"; agent: SnapshotAgent; record: FolderAgentRecord; repo: RepoRecord; branch: string; folderFor: (top: string, name: string) => string; prefix: string | null }

export function createFolderWorktrees(deps: FolderWorktreeDeps): FolderWorktrees {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  // One call at a time per agent: a second waits for the first, so asking again returns the same worktree.
  const chains = new Map<string, Promise<unknown>>()

  // Decided on a fresh snapshot under the shared guard; nothing is made here.
  const plan = async (paneId: string, ask: WorktreeAsk): Promise<Plan> => {
    for (let attempt = 0; attempt < BUSY_TRIES && deps.guard.busy(); attempt++) await wait(BUSY_WAIT_MS)
    if (deps.guard.busy()) return { kind: "answer", answer: refused("busy", "Got6 is busy. Call this again in a moment.") }
    deps.guard.hold()
    try {
      const fresh = await deps.tick().catch(() => null)
      const agent = fresh?.agents.find((candidate) => candidate.paneId === paneId)
      if (!agent) return { kind: "answer", answer: refused("not_found", "Got6 does not know this agent.") }
      if (deps.readOnly?.(paneId) === true) return { kind: "answer", answer: refused("read_only", "This agent may only read, so it gets no worktree.") }
      const record = deps.agents.find(agent)
      if (record === null) return { kind: "answer", answer: refused("not_folder_space", "This agent is not in a folder space, so Got6 makes no worktrees for it.") }
      const attached = deps.repos.attached(agent.workspaceId)
      // A repo detached since the agent got its worktree there still answers with that worktree.
      const known = [...attached, ...record.worktrees.flatMap((made) => (attached.some((repo) => repo.id === made.repoId) ? [] : (deps.repos.get(made.repoId) ?? [])))]
      const found = findRepo(known, ask.repo)
      if ("error" in found) {
        const why = found.error === "ambiguous" ? `More than one repo is named "${ask.repo}"; use its id.` : `No repo "${ask.repo}" is attached to this space.`
        return { kind: "answer", answer: refused(`repo_${found.error}`, `${why} Attached: ${namesOf(attached)}.`) }
      }
      const repo = found.repo
      const existing = record.worktrees.find((made) => made.repoId === repo.id)
      if (existing) return { kind: "answer", answer: { ok: true, folder: existing.folder, branch: existing.branch, text: readyText(repo, existing, []) } }
      if (!attached.some((candidate) => candidate.id === repo.id)) return { kind: "answer", answer: refused("repo_unknown", `${repoLabel(repo)} is no longer attached to this space.`) }
      const branch = checkBranchName(ask.type, ask.shortName)
      if (!branch.ok) {
        const how = `type is one of ${BRANCH_TYPES.join(", ")}; shortName is lowercase letters, digits and single dashes, a ticket key like ABC-123 may go first, and the whole ${"<type>/<shortName>"} is at most 50 characters.`
        return { kind: "answer", answer: refused(branch.error, `That branch name is not allowed: ${how}`) }
      }
      const folderFor = deps.worktreeFolderOf(agent.agentType)
      // The agent's name becomes a folder name; one Windows would change (a trailing dot) is not used.
      if (!isBranchSafeName(agent.name)) return { kind: "answer", answer: refused("bad_agent_name", "This agent's name cannot be a folder name. Rename it first.") }
      if (folderFor === null) return { kind: "answer", answer: refused("unsupported_agent", "This kind of agent cannot get a worktree from Got6.") }
      // A clone shared with another space: this space's prefix, made from its name the first time, keeps branches apart.
      let prefix: string | null = null
      if (deps.repos.users(repo.id).some((space) => space !== agent.workspaceId)) {
        prefix = deps.repos.prefixOf(agent.workspaceId)
        if (prefix === null) {
          const label = fresh?.spaces.find((space) => space.id === agent.workspaceId)?.label ?? agent.workspaceId
          const made = uniquePrefix(slugPrefix(label), Object.values(deps.repos.prefixes()))
          const saved = await deps.repos.setPrefix(agent.workspaceId, made).then(() => true, () => false)
          if (!saved) return { kind: "answer", answer: refused("save_failed", "Got6 could not save this space's branch prefix. Try once more.") }
          prefix = made
        }
      }
      return { kind: "make", agent, record, repo, branch: branch.branch, folderFor, prefix }
    } finally {
      deps.guard.release()
    }
  }

  // The repo's main checkout as recorded, still a main checkout; null when it moved or is gone.
  const topOf = async (repo: RepoRecord): Promise<string | null> => {
    const top = await mainCheckout(repo.path, deps.git).catch(() => null)
    if (top === null) return null
    const [a, b] = await Promise.all([realish(top), realish(repo.path)])
    return isInside(a, b) && isInside(b, a) ? repo.path : null
  }

  const make = async (paneId: string, ask: WorktreeAsk): Promise<WorktreeAnswer> => {
    const decided = await plan(paneId, ask)
    if (decided.kind === "answer") return decided.answer
    const { agent, repo, folderFor } = decided
    const name = repoLabel(repo)
    const top = await topOf(repo)
    if (top === null) return refused("not_a_repo", `${name} at ${repo.path} is no longer the top of a git repo.`)
    // Shared clone: bring it up to date for every space first (a failed fetch is only a skipped refresh).
    if (decided.prefix !== null) await deps.refresh?.(repo).catch(() => undefined)
    const owner = decided.prefix === null ? agent.name : prefixedFolderName(decided.prefix, agent.name)
    const ownPrefix = deps.branchPrefixOf?.(agent.agentType, agent.name) ?? ""
    let wanted = decided.branch
    if (decided.prefix !== null) {
      // git cannot hold both "billing" and "billing/x".
      const same = await deps.git(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${decided.prefix}`]).catch(() => null)
      const joined = prefixedBranch(decided.prefix, decided.branch, same?.code === 0 ? [decided.prefix] : [])
      if (!joined.ok) return refused("too_long", `With this space's prefix "${decided.prefix}/" the branch is over ${MAX_BRANCH} characters. Use a shorter shortName.`)
      wanted = joined.branch
    }
    let folder: string | null = null
    for (let attempt = 1; attempt <= MAX_TRIES && folder === null; attempt++) {
      const candidate = folderFor(top, attempt === 1 ? owner : `${owner}-${attempt}`)
      if (!existsSync(candidate)) folder = candidate
    }
    if (folder === null) return refused("folder_taken", `Got6 found no free folder for your worktree in ${name}.`)
    // A link on the way (say .claude/worktrees made into a junction) would put the worktree somewhere else.
    const [realFolder, realTop] = await Promise.all([realish(folder), realish(top)])
    if (!isInside(realFolder, realTop) || isInside(realTop, realFolder)) return refused("folder_outside", `The worktree folder ${folder} does not lead inside ${name}, so Got6 made nothing.`)
    const head = await deps.git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => null)
    const base = head?.code === 0 && head.stdout.trim() !== "" ? head.stdout.trim() : null
    let made: FolderWorktree | null = null
    for (let attempt = 1; attempt <= MAX_TRIES && made === null; attempt++) {
      const branch = `${ownPrefix}${branchCandidate(wanted, attempt)}`
      // 1 is "no such branch"; anything else means it exists or git could not tell.
      const exists = await deps.git(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).catch(() => null)
      if (exists?.code === 0) continue
      if (exists?.code !== 1) return refused("git_failed", `git could not check branches in ${name}.`)
      const added = await addWorktreeResult(top, folder, branch, deps.git, deps.slowGit).catch((error: unknown) => ({ code: 1, stdout: "", stderr: String(error) }))
      if (added.code === 0) {
        made = { repoId: repo.id, repo: top, folder, branch, base }
        break
      }
      // A failed add may still have made the branch and part of the folder: both are ours (checked free just above), so they go.
      // Never on to the next name: that would only leave one more branch behind.
      await deps.git(top, ["worktree", "remove", "--force", folder]).catch(() => null)
      await deps.git(top, ["worktree", "prune"]).catch(() => null)
      await deps.git(top, ["branch", "-D", branch]).catch(() => null)
      const reason = deps.redact(added.stderr.trim().split("\n").at(-1) ?? "").slice(0, 300)
      return refused("git_failed", `git could not make the worktree in ${name}${reason === "" ? "." : `: ${reason}`}`)
    }
    if (made === null) return refused("branch_taken", `Every name tried for ${wanted} is taken in ${name}. Pick another shortName.`)
    // Unrecorded (the agent ended meanwhile, or the write failed), it would never be cleaned up or allowed by the guard:
    // it goes again, with its new branch.
    const recorded = await deps.agents.addWorktree(agent, made).catch(() => false)
    if (!recorded) {
      const removed = await deps.git(top, ["worktree", "remove", "--force", made.folder]).catch(() => null)
      if (removed?.code === 0) await deps.git(top, ["branch", "-D", made.branch]).catch(() => undefined)
      return refused("save_failed", "Got6 could not record the worktree, so it removed it again. Try once more.")
    }
    const source = { workspaceId: agent.workspaceId, paneId: agent.paneId, name: agent.name }
    const note = (text: string): Promise<void> => deps.addNote(source, text).catch(() => undefined)
    await note(`Made a worktree in ${name} at ${made.folder}, on branch ${made.branch}.`)
    const extra: string[] = []
    const include = deps.includeFileOf(agent.agentType)
    const files = include === null ? [] : await includedFiles(top, include, deps.git).catch(() => [])
    const copy = await copyIntoWorktree(top, made.folder, files).catch(() => ({ copied: 0, skipped: files }))
    if (copy.skipped.length > 0) {
      const skipped = `Could not copy into the worktree: ${copy.skipped.join(", ")}.`
      extra.push(skipped)
      await note(skipped)
    }
    const command = repo.setup ?? ""
    if (command !== "") {
      const notes: string[] = []
      const madeFolder = made.folder
      await runSetupJob(
        { paneId: agent.paneId, command, folder: async () => madeFolder },
        {
          gate: deps.gate,
          run: deps.run,
          redact: deps.redact,
          note: (text) => {
            notes.push(text)
            return note(text)
          },
        },
      )
      const last = notes.at(-1)
      if (last !== undefined) extra.push(`The repo's setup command ran: ${last.split("\n")[0]}`)
    }
    return { ok: true, folder: made.folder, branch: made.branch, text: readyText(repo, made, extra) }
  }

  return {
    make(paneId, args) {
      const ask = parseWorktreeAsk(args)
      if (ask === null) return Promise.resolve(refused("bad_request", "Give repo, type and shortName as text."))
      const previous = chains.get(paneId) ?? Promise.resolve()
      const next = previous.catch(() => undefined).then(() => make(paneId, ask))
      const settled = next.catch(() => undefined)
      chains.set(paneId, settled)
      void settled.then(() => {
        if (chains.get(paneId) === settled) chains.delete(paneId)
      })
      return next.catch(() => refused("failed", "Got6 could not make the worktree."))
    },
  }
}
