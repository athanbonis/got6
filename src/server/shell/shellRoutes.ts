import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkShellCommand, shellSendText } from "../../shared/shellRun.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { queryText, stringParam } from "../core/requestParams.js"
import type { SendPrompt } from "../engine/sendPath.js"
import type { ShellFolderOf } from "./shellFolders.js"
import type { ShellRuns } from "./shellRuns.js"

export interface ShellRouteDeps {
  poller: { current(): EngineSnapshot | null; tick(): Promise<EngineSnapshot | null> }
  withFreshSnapshot: WithFreshSnapshot
  runs: ShellRuns
  folderOf: ShellFolderOf<EngineSpace, EngineSnapshot["agents"][number]>
  sendPrompt: SendPrompt
}

const BODY_LIMIT = 16 * 1024
const MAX_ID = 128

// paneId: absent or null for the space's folder.
function parseStart(body: unknown): { command: string; paneId: string | null } | "bad_body" | "bad_command" {
  if (!isRecord(body)) return "bad_body"
  const paneId = body.paneId ?? null
  if (paneId !== null && typeof paneId !== "string") return "bad_body"
  const command = checkShellCommand(body.command)
  return command === null ? "bad_command" : { command, paneId }
}

// "!command" in the message box. Behind the session gate like every /api route; the folder is always one Got6 picks.
export function registerShellRoutes(app: FastifyInstance, deps: ShellRouteDeps): void {
  const { poller, withFreshSnapshot, runs, folderOf, sendPrompt } = deps
  // Run and pane pairs being sent now, and those the engine took even if saving that failed.
  const sending = new Set<string>()
  const taken = new Set<string>()

  app.get("/api/spaces/:workspaceId/shell-runs", async (request, reply) => {
    const snapshot = poller.current()
    const workspaceId = stringParam(request, "workspaceId")
    if (snapshot !== null && !snapshot.spaces.some((space) => space.id === workspaceId)) return reply.code(404).send({ error: "not_found" })
    return { runs: runs.list(workspaceId) }
  })

  app.get("/api/spaces/:workspaceId/shell-folder", async (request, reply) => {
    const snapshot = poller.current() ?? (await poller.tick().catch(() => null))
    if (snapshot === null) return reply.code(502).send({ error: "engine_failed" })
    const space = snapshot.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    const pane = queryText(request, "pane", MAX_ID)
    if (space === undefined || pane === null) return reply.code(404).send({ error: "not_found" })
    const agent = pane === undefined ? null : snapshot.agents.find((candidate) => candidate.paneId === pane && candidate.workspaceId === space.id)
    if (agent === undefined) return reply.code(404).send({ error: "not_found" })
    return { folder: await folderOf(space, agent, snapshot) }
  })

  app.post("/api/spaces/:workspaceId/shell-runs", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const parsed = parseStart(request.body)
    if (typeof parsed === "string") return reply.code(400).send({ error: parsed })
    // Pane ids can be reused, so the agent and its folder are decided on fresh data.
    const fresh = await poller.tick().catch(() => null)
    if (fresh === null) return reply.code(502).send({ error: "engine_failed" })
    const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (space === undefined) return reply.code(404).send({ error: "not_found" })
    const agent = parsed.paneId === null ? null : fresh.agents.find((candidate) => candidate.paneId === parsed.paneId && candidate.workspaceId === space.id)
    if (agent === undefined) return reply.code(404).send({ error: "not_found" })
    const folder = await folderOf(space, agent, fresh)
    if (folder === null) return reply.code(422).send({ error: "no_folder" })
    const started = await runs.start({ workspaceId: space.id, paneId: agent?.paneId ?? null, agentName: agent?.name ?? null, command: parsed.command, folder })
    if (!started.ok) return reply.code(started.error === "too_many" ? 429 : 500).send({ error: started.error })
    return reply.code(201).send(started.run)
  })

  app.get("/api/shell-runs/:id/output", async (request, reply) => {
    const text = await runs.output(stringParam(request, "id"))
    return text === null ? reply.code(404).send({ error: "not_found" }) : { text }
  })

  app.post("/api/shell-runs/:id/stop", async (request, reply) => {
    const id = stringParam(request, "id")
    if (runs.get(id) === null) return reply.code(404).send({ error: "not_found" })
    return runs.stop(id) ? reply.code(204).send() : reply.code(409).send({ error: "not_running" })
  })

  // Only on the owner's click, never by itself; the normal send path, under the shared guard, once per agent.
  app.post("/api/shell-runs/:id/send", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const paneId = isRecord(request.body) ? request.body.paneId : undefined
    if (typeof paneId !== "string") return reply.code(400).send({ error: "bad_body" })
    const id = stringParam(request, "id")
    return withFreshSnapshot(reply, async (fresh) => {
      const run = runs.get(id)
      if (run === null) return reply.code(404).send({ error: "not_found" })
      if (run.running) return reply.code(409).send({ error: "running" })
      const agent = fresh.agents.find((candidate) => candidate.paneId === paneId && candidate.workspaceId === run.workspaceId)
      if (agent === undefined) return reply.code(404).send({ error: "not_found" })
      const key = `${run.id}\n${paneId}`
      if (run.sentTo.includes(paneId) || taken.has(key) || sending.has(key)) return reply.code(409).send({ error: "already_sent" })
      sending.add(key)
      try {
        const output = (await runs.output(run.id)) ?? ""
        const result = await sendPrompt(agent, shellSendText(run, output), undefined, () => taken.add(key))
        if (!result.ok) return reply.code(result.status).send({ error: result.error })
        await runs.markSent(run.id, paneId).catch(() => undefined)
        return reply.send(result.message)
      } finally {
        sending.delete(key)
      }
    })
  })
}
