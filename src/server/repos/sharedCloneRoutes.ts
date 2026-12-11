import { existsSync } from "node:fs"
import { lstat, rm } from "node:fs/promises"
import type { FastifyInstance, FastifyReply } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { FolderAgents } from "../worktrees/folderAgents.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import { checkCloneHealth, decideRemoval } from "./cloneHealth.js"
import { fromLead } from "../core/leadHeader.js"
import { isReallyInsideRoot, repoTarget } from "./managedRepo.js"
import { isInsideRoot } from "../core/folders.js"
import { isAtOrUnder } from "../core/pathRewrite.js"
import { applyMerge, chooseKeep, findClones, groupDuplicates, planMerge, reminderDue, type DupFacts, type DupGroup } from "./repoDuplicates.js"
import type { HomeResolver } from "../spaces/spaceHomes.js"
import { stringParam } from "../core/requestParams.js"
import { repoLabel, type RepoRecords } from "./repoRecords.js"

// Duplicate clones of one repo: list them, say what a merge would do, merge. A merge keeps the old copy; only Remove clone deletes one.
// Owner only (session key). The merge decides on a fresh snapshot under the shared guard.

export interface SharedCloneRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  homes: HomeResolver
  repos: RepoRecords
  agents: Pick<FolderAgents, "find" | "moved">
  git: GitRunner
  slowGit?: GitRunner
  fetch: (folder: string) => Promise<boolean>
  copyIncluded: (from: string, to: string) => Promise<void>
  // Got6's folder; without it there is no kept-clone target and no routes do anything.
  managedRoot?: string
  now?: () => number
  win?: boolean
}

const BODY_LIMIT = 1024

function githubOf(body: unknown): string | null {
  const spec = isRecord(body) && typeof body.github === "string" ? parseRepoSpec(body.github) : null
  return spec !== null ? `${spec.org}/${spec.repo}`.toLowerCase() : null
}

export function registerSharedCloneRoutes(app: FastifyInstance, deps: SharedCloneRouteDeps): void {
  const { poller, withFreshSnapshot, homes, repos, git, managedRoot } = deps
  const now = deps.now ?? Date.now
  const win = deps.win ?? process.platform === "win32"

  const factsFor = async (snapshot: EngineSnapshot): Promise<DupFacts> => {
    const live = snapshot.agents.flatMap((agent) => [agent.cwd, ...(deps.agents.find(agent)?.worktrees.map((worktree) => worktree.folder) ?? [])])
    const spaceFolders: string[] = []
    for (const space of snapshot.spaces) {
      const home = await homes.currentHomeFolder(space, snapshot.agents).catch(() => null)
      if (home !== null) spaceFolders.push(home)
    }
    return { git, win, exists: existsSync, liveFolders: live, spaceFolders }
  }

  const groupsOf = async (facts: DupFacts): Promise<DupGroup[]> => groupDuplicates(await findClones(repos.all(), facts))

  const keepOf = (group: DupGroup): DupGroup["clones"][number] => {
    const spec = parseRepoSpec(group.github)
    const target = managedRoot !== undefined && spec !== null ? repoTarget(managedRoot, spec) : ""
    return chooseKeep(group, target, win)
  }

  const describe = async (facts: DupFacts, group: DupGroup) => {
    const keep = keepOf(group)
    const items = []
    for (const clone of group.clones) {
      if (clone.id === keep.id) continue
      const plan = await planMerge(keep, clone, repos, facts)
      const record = repos.get(clone.id)
      items.push({ id: clone.id, name: record === null ? clone.path : repoLabel(record), path: clone.path, worktrees: clone.worktrees, ok: plan.ok, ...(plan.ok ? {} : { why: plan.why }) })
    }
    return { github: group.github, keep: { id: keep.id, path: keep.path }, duplicates: items }
  }

  // Duplicates with what a merge would do, and old copies kept after a merge (remind once 7 days have passed).
  app.get("/api/repos/duplicates", async (_request, reply) => {
    const snapshot = poller.current()
    if (snapshot === null) return reply.code(502).send({ error: "engine_failed" })
    const facts = await factsFor(snapshot)
    const groups = await Promise.all((await groupsOf(facts)).map((group) => describe(facts, group)))
    return reply.send({ groups, oldCopies: repos.oldCopies().map((copy) => ({ path: copy.path, at: copy.at, remind: reminderDue(copy.at, now()) })) })
  })

  // Dry run: the same answer for one repo, nothing changed.
  app.post("/api/repos/duplicates/plan", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const github = githubOf(request.body)
    const snapshot = poller.current()
    if (github === null) return reply.code(400).send({ error: "bad_repo" })
    if (snapshot === null) return reply.code(502).send({ error: "engine_failed" })
    const facts = await factsFor(snapshot)
    const group = (await groupsOf(facts)).find((candidate) => candidate.github === github)
    return group === undefined ? reply.code(404).send({ error: "not_found" }) : reply.send(await describe(facts, group))
  })

  app.post("/api/repos/duplicates/merge", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const github = githubOf(request.body)
    if (github === null) return reply.code(400).send({ error: "bad_repo" })
    return withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      const facts = await factsFor(fresh)
      const group = (await groupsOf(facts)).find((candidate) => candidate.github === github)
      if (group === undefined) return reply.code(404).send({ error: "not_found" })
      const keep = keepOf(group)
      const moved: string[] = []
      const failed: string[] = []
      const blocked: Array<{ path: string; why: string }> = []
      for (const clone of group.clones) {
        if (clone.id === keep.id) continue
        const plan = await planMerge(keep, clone, repos, facts)
        if (!plan.ok) {
          blocked.push({ path: clone.path, why: plan.why })
          continue
        }
        const outcome = await applyMerge(plan, { git, ...(deps.slowGit ? { slowGit: deps.slowGit } : {}), fetch: deps.fetch, copyIncluded: deps.copyIncluded, log: (line) => console.error(line), records: repos, agents: deps.agents as FolderAgents, win, now })
        moved.push(...outcome.moved)
        failed.push(...outcome.failed)
      }
      return reply.send({ kept: keep.path, moved, failed, blocked })
    })
  })

  // The shared clones Got6 made, no git: the Repos panel adds Check and Remove on each.
  app.get("/api/repos/clones", async (_request, reply) =>
    reply.send({ clones: repos.all().flatMap((record) => (record.github === undefined ? [] : [{ id: record.id, name: repoLabel(record), github: record.github, path: record.path, spaces: repos.users(record.id).length }])) }),
  )

  // Read-only: local git only, no fetch.
  app.get("/api/repos/:repoId/health", async (request, reply) => {
    const record = repos.get(stringParam(request, "repoId"))
    if (record === null) return reply.code(404).send({ error: "not_found" })
    return reply.send(await checkCloneHealth(record, { git, exists: existsSync }))
  })

  // Deletes a clone from disk. Refused while a space or agent uses it, with work not on the remote, or when the folder is not
  // really inside the clones folder. Decided on a fresh snapshot under the shared guard.
  app.delete("/api/repos/:repoId/clone", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    if (managedRoot === undefined) return reply.code(400).send({ error: "no_managed" })
    const record = repos.get(stringParam(request, "repoId"))
    if (record === null) return reply.code(404).send({ error: "not_found" })
    return withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      const link = await lstat(record.path).then((found) => found.isSymbolicLink(), () => false)
      const health = await checkCloneHealth(record, { git, exists: existsSync })
      const inRoot = isInsideRoot(managedRoot, record.path) && (!health.folderExists || (await isReallyInsideRoot(managedRoot, record.path)))
      const folderOf = (agent: EngineSnapshot["agents"][number]): string[] => [agent.cwd, ...(deps.agents.find(agent)?.worktrees.map((worktree) => worktree.folder) ?? [])]
      const agents = fresh.agents.filter((agent) => folderOf(agent).some((folder) => isAtOrUnder(record.path, folder, win))).length
      const decision = decideRemoval({ inRoot, isLink: link, spaces: repos.users(record.id).length, agents, health })
      if (!decision.ok) return reply.code(409).send({ error: decision.error, why: decision.why })
      try {
        if (decision.action === "delete") await rm(record.path, { recursive: true, force: true })
        await repos.forget(record.id)
      } catch {
        return reply.code(500).send({ error: "failed" })
      }
      return reply.code(204).send()
    })
  })

  // Only the reminder goes; the old copy stays on disk.
  app.delete("/api/repos/old-copies", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const folder = isRecord(request.body) && typeof request.body.path === "string" ? request.body.path : null
    if (folder === null) return reply.code(400).send({ error: "bad_path" })
    await repos.dismissOldCopy(folder)
    return reply.code(204).send()
  })
}
