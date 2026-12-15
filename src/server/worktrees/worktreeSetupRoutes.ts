import type { FastifyInstance } from "fastify"
import { checkWorktreeSetup, type WorktreeSetupView } from "../../shared/worktreeSetup.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import { stringParam } from "../core/requestParams.js"
import type { HomeResolver, SpaceHomes } from "../spaces/spaceHomes.js"
import { readInclude } from "./worktreeInclude.js"
import { isRepoTop, readIncludeFile, saveIncludeFiles, suggestFiles, unlistableFile } from "./worktreeFiles.js"

export interface WorktreeSetupRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: SpaceHomes
  homes: HomeResolver
  git: GitRunner
  // The agent's include file name; null when no agent kind has one, so no files can be set.
  includeFile: string | null
}

const BODY_LIMIT = 16 * 1024

// A space's "New worktree" setup, edited only from its Settings tab. No hook or agent route can change it.
export function registerWorktreeSetupRoutes(app: FastifyInstance, deps: WorktreeSetupRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes, homes, git, includeFile } = deps

  // The home folder, when it is a repo's top folder where the include file lives.
  const repoHome = async (space: EngineSpace, snapshot: EngineSnapshot): Promise<string | null> => {
    if (includeFile === null) return null
    const home = await homes.currentHomeFolder(space, snapshot.agents)
    return home !== null && (await isRepoTop(home, git)) ? home : null
  }

  app.get("/api/spaces/:workspaceId/worktree-setup", async (request, reply) => {
    const snapshot = poller.current()
    const space = snapshot?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!snapshot || !space) return reply.code(404).send({ error: "not_found" })
    const command = spaceHomes.setupCommand(space)
    const home = await repoHome(space, snapshot)
    if (home === null || includeFile === null) {
      const view: WorktreeSetupView = { available: false, files: [], command, candidates: [], otherLines: [] }
      return reply.send(view)
    }
    const parts = readInclude(await readIncludeFile(home, includeFile).catch(() => null))
    const suggested = await suggestFiles(home, includeFile, git).catch(() => [])
    const candidates = [...parts.files, ...suggested.filter((file) => !parts.files.includes(file))]
    const view: WorktreeSetupView = { available: true, files: parts.files, command, candidates, otherLines: parts.otherLines }
    return reply.send(view)
  })

  app.put("/api/spaces/:workspaceId/worktree-setup", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const checked = checkWorktreeSetup(request.body)
      if (!checked.ok) return reply.code(400).send({ error: checked.error, ...(checked.index === undefined ? {} : { index: checked.index }) })
      const { files, command } = checked.setup
      const home = await repoHome(space, fresh)
      if (home !== null && includeFile !== null) {
        const current = readInclude(await readIncludeFile(home, includeFile).catch(() => null)).files
        const same = current.length === files.length && current.every((file, index) => file === files[index])
        if (!same) {
          // Only git-ignored regular files inside the home, checked again on disk.
          const bad = await unlistableFile(home, files, git)
          if (bad !== null) return reply.code(400).send({ error: "bad_file", index: files.indexOf(bad) })
          try {
            await saveIncludeFiles(home, includeFile, files, git)
          } catch {
            return reply.code(500).send({ error: "save_failed" })
          }
        }
      } else if (files.length > 0) {
        return reply.code(400).send({ error: "no_repo" })
      }
      try {
        await spaceHomes.setSetupCommand(space, command)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
