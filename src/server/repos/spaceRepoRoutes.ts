import { realpath } from "node:fs/promises"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkExtraRepoPath, isRepoSpecEntry } from "../../shared/extraRepos.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { SpaceReposView } from "../../shared/spaceRepos.js"
import { checkWorktreeSetup, type WorktreeSetupView } from "../../shared/worktreeSetup.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { FolderAgents } from "../worktrees/folderAgents.js"
import { isPlainSpaceFolder } from "../spaces/folderSpaces.js"
import { isDirectory } from "../core/folders.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import { checkPrefix } from "../../shared/branchPrefix.js"
import type { CloneFetcher } from "./cloneFetch.js"
import { isReallyInsideAnyRoot, repoTarget, reuseDecision, targetState, type Cloner } from "./managedRepo.js"
import { decidePreview, usableClone } from "./sharedClones.js"
import { CLONE_STATUS } from "./repoRoutes.js"
import { MAX_ATTACHED, repoLabel, type RepoRecord, type RepoRecords } from "./repoRecords.js"
import { createLocalRepo, type NewRepoResult } from "./newLocalRepo.js"
import { findOnPath } from "../settings/setupChecks.js"
import { stringParam } from "../core/requestParams.js"
import type { HomeResolver } from "../spaces/spaceHomes.js"
import { isInside } from "../worktrees/worktreeCleanup.js"
import { readInclude } from "../worktrees/worktreeInclude.js"
import { isRepoTop, mainCheckout, readIncludeFile, saveIncludeFiles, suggestFiles, unlistableFile } from "../worktrees/worktreeFiles.js"

// Spaces as folders: attach and detach repos to a plain-folder space, and each repo's settings. Small operations, each
// decided on a fresh snapshot under the shared guard; only the owner (session key) calls them for now.

export interface SpaceRepoRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  homes: HomeResolver
  repos: RepoRecords
  agents: Pick<FolderAgents, "find">
  git: GitRunner
  // Got6's folder: where spaces and clones live. Without it there are no folder spaces.
  managedRoot?: string
  clone?: Cloner
  // Fetches a shared clone (one at a time per clone); without it, no fetch is made.
  fetcher?: CloneFetcher
  // Turns off "Trust this repo's agent settings" for a space a GitHub repo is attached to; without it, trust is left alone.
  untrust?: (space: EngineSpace) => Promise<void>
  // A request from a paired device: it never confirms a folder outside Got6's own.
  fromDevice?: (request: FastifyRequest) => boolean
  // The agent's include file name; null when no agent kind has one, so no files can be set.
  includeFile: string | null
  // Whether git is on PATH, for a new repo; without it PATH is searched.
  gitFound?: () => Promise<boolean>
}

const NEW_REPO_STATUS: Record<Exclude<NewRepoResult, { ok: true }>["error"], number> = { no_git: 400, bad_name: 400, exists: 409, exists_repo: 409, init_failed: 500 }

const gitOnPath = async (): Promise<boolean> => (await findOnPath("git", process.env, process.platform)) !== null

const BODY_LIMIT = 16 * 1024
const REPO_ID = /^r-[a-f0-9]{12}$/

export function repoView(repo: RepoRecord, others = 0, needsSignIn = false): SpaceReposView["repos"][number] {
  return {
    id: repo.id,
    name: repoLabel(repo),
    path: repo.path,
    ...(repo.github === undefined ? {} : { github: repo.github }),
    setup: repo.setup ?? "",
    sharedWith: others,
    ...(repo.fetchedAt === undefined ? {} : { fetchedAt: repo.fetchedAt }),
    ...(needsSignIn ? { needsSignIn: true } : {}),
  }
}

type Resolved = { ok: true; path: string; github?: string; record?: RepoRecord } | { ok: false; status: number; body: Record<string, unknown> }

export function registerSpaceRepoRoutes(app: FastifyInstance, deps: SpaceRepoRouteDeps): void {
  const { poller, withFreshSnapshot, homes, repos, git, managedRoot, clone, fetcher, includeFile } = deps
  const othersOf = (repoId: string, spaceId: string): number => repos.users(repoId).filter((id) => id !== spaceId).length

  const folderSpace = async (space: EngineSpace, snapshot: EngineSnapshot): Promise<boolean> => {
    const home = await homes.currentHomeFolder(space, snapshot.agents)
    return isPlainSpaceFolder(managedRoot, home)
  }

  // A local folder: the top of a main checkout, real path; outside Got6's folder only after a confirm.
  const resolveLocal = async (given: string, confirmed: boolean, device: boolean): Promise<Resolved> => {
    if (!(await isDirectory(given))) return { ok: false, status: 400, body: { error: "missing" } }
    const real = await realpath(given).catch(() => null)
    const top = real === null ? null : await mainCheckout(real, git).catch(() => null)
    const realTop = top === null ? null : await realpath(top).catch(() => null)
    if (real === null || realTop === null || !isInside(real, realTop) || !isInside(realTop, real) || !(await isRepoTop(real, git))) return { ok: false, status: 400, body: { error: "not_repo_top" } }
    const inside = await isReallyInsideAnyRoot([managedRoot], real)
    if (!inside && device) return { ok: false, status: 403, body: { error: "outside_on_pc" } }
    if (!inside && !confirmed) return { ok: false, status: 409, body: { error: "confirm_outside", path: real } }
    return { ok: true, path: real }
  }

  // A GitHub repo: cloned into Got6's folder, or the clone already there.
  const resolveGitHub = async (entry: string): Promise<Resolved> => {
    const spec = parseRepoSpec(entry)
    if (spec === null) return { ok: false, status: 400, body: { error: "bad_repo" } }
    // One shared clone per repo: when Got6 has it already (and it is still a healthy clone of this repo), nothing is cloned.
    const known = repos.findGithub(`${spec.org}/${spec.repo}`)
    if (known !== null && (await usableClone(known.path, spec, git))) return { ok: true, path: known.path, github: known.github ?? `${spec.org}/${spec.repo}`, record: known }
    if (clone === undefined) return { ok: false, status: 400, body: { error: "no_managed" } }
    const result = await clone(spec).catch(() => ({ ok: false, error: "clone_failed" }) as const)
    if (!result.ok) return { ok: false, status: CLONE_STATUS[result.error], body: { error: result.error } }
    const real = await realpath(result.path).catch(() => null)
    return real === null ? { ok: false, status: 502, body: { error: "clone_failed" } } : { ok: true, path: real, github: `${spec.org}/${spec.repo}` }
  }

  // The attach itself, on a fresh snapshot under the shared guard: records the folder and adds it to the space.
  const attachResolved = (reply: FastifyReply, workspaceId: string, resolved: Extract<Resolved, { ok: true }>) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === workspaceId)
      if (!space) return reply.code(404).send({ error: "not_found" })
      if (!(await folderSpace(space, fresh))) return reply.code(400).send({ error: "not_folder_space" })
      try {
        // A clone: first the space stops trusting repo agent settings, so a failed save attaches nothing.
        if (resolved.github !== undefined) await deps.untrust?.(space)
        const record = await repos.ensure(resolved.path, resolved.github)
        const attached = await repos.attach(space.id, record.id)
        if (attached === "too_many") return reply.code(400).send({ error: "too_many" })
        return reply.code(attached === "attached" ? 201 : 200).send(repoView(record, othersOf(record.id, space.id), fetcher?.needsSignIn(record.id) ?? false))
      } catch {
        return reply.code(500).send({ error: "failed" })
      }
    })

  app.get("/api/spaces/:workspaceId/repos", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const view: SpaceReposView = { repos: repos.attached(space.id).map((repo) => repoView(repo, othersOf(repo.id, space.id), fetcher?.needsSignIn(repo.id) ?? false)), prefix: repos.prefixOf(space.id) }
    return reply.send(view)
  })

  // What adding a repo will do, so the card is only the clone card the first time a repo enters Got6. Changes nothing.
  app.post("/api/spaces/:workspaceId/repos/preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const workspaceId = stringParam(request, "workspaceId")
    if (!poller.current()?.spaces.some((candidate) => candidate.id === workspaceId)) return reply.code(404).send({ error: "not_found" })
    const spec = parseRepoSpec(isRecord(request.body) && typeof request.body.repo === "string" ? request.body.repo.trim() : undefined)
    if (spec === null) return reply.code(400).send({ error: "bad_repo" })
    if (managedRoot === undefined) return reply.code(400).send({ error: "no_managed" })
    const known = repos.findGithub(`${spec.org}/${spec.repo}`)
    const recordPath = known !== null && (await usableClone(known.path, spec, git)) ? known.path : null
    const target = repoTarget(managedRoot, spec)
    const decision = recordPath === null ? reuseDecision(await targetState(target, git).catch(() => ({ kind: "other" }) as const), spec) : "reuse"
    const others = known === null ? 0 : othersOf(known.id, workspaceId)
    return reply.send(decidePreview({ recordPath, others, target: decision, targetPath: target }))
  })

  // Fetch the shared clone: every space that uses it sees the new remote refs at once. A failed fetch is an answer, not an error.
  app.post("/api/repos/:repoId/fetch", { bodyLimit: 1024 }, async (request, reply) => {
    const repo = repoOf(request)
    if (repo === null) return reply.code(404).send({ error: "not_found" })
    if (fetcher === undefined) return reply.code(400).send({ error: "no_managed" })
    const ok = await fetcher.fetchNow(repo)
    return reply.send({ ok, fetchedAt: repos.get(repo.id)?.fetchedAt ?? null })
  })

  // The space's branch prefix for shared repos, unique among spaces. Existing branches keep their names.
  app.put("/api/spaces/:workspaceId/branch-prefix", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const taken = Object.entries(repos.prefixes()).flatMap(([id, prefix]) => (id === space.id ? [] : [prefix]))
      const checked = checkPrefix(isRecord(request.body) && typeof request.body.prefix === "string" ? request.body.prefix : "", taken)
      if (!checked.ok) return reply.code(checked.error === "prefix_taken" ? 409 : 400).send({ error: checked.error })
      try {
        await repos.setPrefix(space.id, checked.prefix)
      } catch {
        return reply.code(500).send({ error: "failed" })
      }
      return reply.send({ prefix: checked.prefix })
    }),
  )

  // Attach a GitHub org/repo (cloned into Got6's folder, reused when there) or a local clone. Attaching twice is a no-op.
  app.post("/api/spaces/:workspaceId/repos", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const workspaceId = stringParam(request, "workspaceId")
    const body = isRecord(request.body) ? request.body : {}
    const entry = typeof body.repo === "string" ? body.repo.trim() : ""
    const current = poller.current()
    const known = current?.spaces.find((candidate) => candidate.id === workspaceId)
    if (!current || !known) return reply.code(404).send({ error: "not_found" })
    if (!(await folderSpace(known, current))) return reply.code(400).send({ error: "not_folder_space" })
    const local = checkExtraRepoPath(entry)
    if (local === null && !isRepoSpecEntry(entry)) return reply.code(400).send({ error: "bad_repo" })
    // A clone can take minutes, so it runs before the shared guard is taken; the cloner refuses a second one for the same repo.
    const resolved = local !== null ? await resolveLocal(local, body.confirm === true, deps.fromDevice?.(request) === true) : await resolveGitHub(entry)
    if (!resolved.ok) return reply.code(resolved.status).send(resolved.body)
    // A clone another space already uses: bring it up to date first when the last fetch is old. A failure changes nothing.
    if (resolved.record !== undefined) await fetcher?.refreshIfStale(resolved.record).catch(() => undefined)
    return attachResolved(reply, workspaceId, resolved)
  })

  // A new local repo in Got6's folder (git init and an empty first commit), then attached as above. Opt-in: without git
  // it answers no_git and nothing changes. An existing folder is never written to; one with a .git comes back as
  // exists_repo with its path, to attach instead.
  app.post("/api/spaces/:workspaceId/repos/new", { bodyLimit: 1024 }, async (request, reply) => {
    const workspaceId = stringParam(request, "workspaceId")
    const current = poller.current()
    const known = current?.spaces.find((candidate) => candidate.id === workspaceId)
    if (!current || !known) return reply.code(404).send({ error: "not_found" })
    if (!(await folderSpace(known, current))) return reply.code(400).send({ error: "not_folder_space" })
    if (managedRoot === undefined) return reply.code(400).send({ error: "no_managed" })
    // Refused before anything is made when there is no room.
    if (repos.attached(known.id).length >= MAX_ATTACHED) return reply.code(400).send({ error: "too_many" })
    const made = await createLocalRepo({ root: managedRoot, git, gitFound: deps.gitFound ?? gitOnPath }, isRecord(request.body) ? request.body.name : undefined)
    if (!made.ok) return reply.code(NEW_REPO_STATUS[made.error]).send(made.error === "exists_repo" ? { error: made.error, path: made.path } : { error: made.error })
    const real = await realpath(made.path).catch(() => null)
    if (real === null) return reply.code(500).send({ error: "failed" })
    return attachResolved(reply, workspaceId, { ok: true, path: real })
  })

  // Detach: agents that already have a worktree there keep it until they end. With live ones it needs a confirm.
  app.delete("/api/spaces/:workspaceId/repos/:repoId", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const repoId = stringParam(request, "repoId")
      if (!repos.attached(space.id).some((repo) => repo.id === repoId)) return reply.code(404).send({ error: "not_attached" })
      const users = fresh.agents.filter((agent) => agent.workspaceId === space.id && (deps.agents.find(agent)?.worktrees.some((made) => made.repoId === repoId) ?? false))
      if (users.length > 0 && !(isRecord(request.body) && request.body.confirm === true)) return reply.code(409).send({ error: "in_use", agents: users.map((agent) => agent.name) })
      try {
        await repos.detach(space.id, repoId)
      } catch {
        return reply.code(500).send({ error: "failed" })
      }
      return reply.code(204).send()
    }),
  )

  const repoOf = (request: { params: unknown }): RepoRecord | null => {
    const id = isRecord(request.params) && typeof request.params.repoId === "string" ? request.params.repoId : ""
    return REPO_ID.test(id) ? repos.get(id) : null
  }

  // The repo's own worktree settings: files to copy (its .worktreeinclude) and its setup command.
  app.get("/api/repos/:repoId/settings", async (request, reply) => {
    const repo = repoOf(request)
    if (repo === null) return reply.code(404).send({ error: "not_found" })
    const command = repo.setup ?? ""
    if (includeFile === null || !(await isRepoTop(repo.path, git).catch(() => false))) {
      const view: WorktreeSetupView = { available: false, files: [], command, candidates: [], otherLines: [] }
      return reply.send(view)
    }
    const parts = readInclude(await readIncludeFile(repo.path, includeFile).catch(() => null))
    const suggested = await suggestFiles(repo.path, includeFile, git).catch(() => [])
    const view: WorktreeSetupView = { available: true, files: parts.files, command, candidates: [...parts.files, ...suggested.filter((file) => !parts.files.includes(file))], otherLines: parts.otherLines }
    return reply.send(view)
  })

  app.put("/api/repos/:repoId/settings", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (): Promise<FastifyReply> => {
      const repo = repoOf(request)
      if (repo === null) return reply.code(404).send({ error: "not_found" })
      const checked = checkWorktreeSetup(request.body)
      if (!checked.ok) return reply.code(400).send({ error: checked.error, ...(checked.index === undefined ? {} : { index: checked.index }) })
      const { files, command } = checked.setup
      const top = includeFile !== null && (await isRepoTop(repo.path, git).catch(() => false))
      if (top && includeFile !== null) {
        const current = readInclude(await readIncludeFile(repo.path, includeFile).catch(() => null)).files
        const same = current.length === files.length && current.every((file, index) => file === files[index])
        if (!same) {
          // Only git-ignored regular files inside the repo, checked again on disk.
          const bad = await unlistableFile(repo.path, files, git)
          if (bad !== null) return reply.code(400).send({ error: "bad_file", index: files.indexOf(bad) })
          try {
            await saveIncludeFiles(repo.path, includeFile, files, git)
          } catch {
            return reply.code(500).send({ error: "save_failed" })
          }
        }
      } else if (files.length > 0) {
        return reply.code(400).send({ error: "no_repo" })
      }
      try {
        await repos.setSetup(repo.id, command)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
