import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkPersonInput, MAX_MEMORY_LENGTH, type PeopleView } from "../../shared/people.js"
import type { AgentPerson, Message } from "../../shared/types.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { People, PersonChange } from "./people.js"
import type { PermissionMode } from "../../shared/permissionMode.js"
import { appendToMemory, checkInvite, handoffEntry, handoffRequestText, handoffSavedNote, jobIntroText } from "./personJob.js"
import { stringParam } from "../core/requestParams.js"
import type { SendPrompt } from "../engine/sendPath.js"
import type { StartJob } from "../spaces/startRoutes.js"
import type { Store } from "../messages/store.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

// A job whose agent is not listed this long after it was set up has ended.
const GONE_AFTER_MS = 10 * 60_000
const PERSON_BODY_LIMIT = 16 * 1024
const MEMORY_BODY_LIMIT = MAX_MEMORY_LENGTH * 2

export interface PeopleJobDeps {
  people: People
  store: Pick<Store, "all" | "addNote">
  now: () => number
  // The job agent's notebook, kept with the job when its handoff is saved; none when not given.
  notebookOf?: (paneId: string) => Promise<string | null>
}

export interface PeopleJobs {
  check(body: unknown, space: EngineSpace): StartJob | null
  // What the job's first message starts with; null for an agent that is not a job.
  introOf(paneId: string): string | null
  view(paneId: string): AgentPerson | undefined
  // Each poll: saves handoffs that came back and forgets jobs whose agent is gone.
  settle(snapshot: EngineSnapshot): Promise<void>
}

function firstPromptText(messages: readonly Message[], paneId: string): string | null {
  const first = messages.find((message) => message.kind === "prompt" && message.paneId === paneId)
  return first?.kind === "prompt" ? first.text : null
}

export function createPeopleJobs(deps: PeopleJobDeps): PeopleJobs {
  const { people, store, now } = deps
  // Built when the job starts, from the memory as it was then; kept in memory like the start context.
  const intros = new Map<string, string>()
  const saving = new Set<string>()

  const check = (body: unknown, space: EngineSpace): StartJob | null => {
    const personId = isRecord(body) && typeof body.personId === "string" ? body.personId : null
    if (personId === null) return null
    const person = people.get(personId)
    if (!person) return { ok: false, status: 404, error: "person_not_found" }
    const allowed = checkInvite(person, space.id)
    if (!allowed.ok) return { ok: false, status: 403, error: "not_allowed", reason: allowed.reason }
    return {
      ok: true,
      avatar: person.avatar,
      begin: async (paneId) => {
        const memory = await people.memory(person.id)
        await people.addJob({ paneId, personId: person.id, workspaceId: space.id, access: allowed.access, mode: person.mode, at: now() })
        intros.set(paneId, jobIntroText(person, memory, allowed.access === "read"))
      },
      cancel: async (paneId) => {
        intros.delete(paneId)
        await people.removeJobs([paneId])
      },
    }
  }

  const saveHandoff = async (paneId: string, personId: string, askedAt: string, spaceLabel: string): Promise<void> => {
    const messages = store.all()
    const reply = messages.find((message) => message.kind === "reply" && message.interim !== true && message.paneId === paneId && message.at > askedAt)
    if (reply?.kind !== "reply") return
    const person = people.get(personId)
    const entry = handoffEntry(reply.text, { date: reply.at.slice(0, 10), space: spaceLabel, task: firstPromptText(messages, paneId) })
    if (person) await people.setMemory(personId, appendToMemory(await people.memory(personId), entry))
    const notebook = (await deps.notebookOf?.(paneId).catch(() => null)) ?? null
    if (person && notebook !== null && notebook.trim() !== "") await people.keepJobNotebook(personId, reply.at.slice(0, 10), notebook).catch(() => undefined)
    await people.updateJob(paneId, { handedOff: true })
    const text = person ? handoffSavedNote(person.name, entry.split("\n").length - 1) : "The person was removed, so the handoff was not saved."
    await store.addNote({ workspaceId: reply.workspaceId, paneId, agentName: reply.agentName, text })
  }

  const settle = async (snapshot: EngineSnapshot): Promise<void> => {
    const live = new Set(snapshot.agents.map((agent) => agent.paneId))
    const gone: string[] = []
    for (const job of people.jobs()) {
      if (!live.has(job.paneId)) {
        if (now() - job.at > GONE_AFTER_MS) gone.push(job.paneId)
        continue
      }
      if (job.handoffAskedAt === undefined || job.handedOff === true || saving.has(job.paneId)) continue
      const label = snapshot.spaces.find((space) => space.id === job.workspaceId)?.label ?? ""
      saving.add(job.paneId)
      try {
        await saveHandoff(job.paneId, job.personId, job.handoffAskedAt, label)
      } finally {
        saving.delete(job.paneId)
      }
    }
    if (gone.length > 0) {
      for (const paneId of gone) intros.delete(paneId)
      await people.removeJobs(gone)
    }
  }

  const view = (paneId: string): AgentPerson | undefined => {
    const job = people.job(paneId)
    const person = job ? people.get(job.personId) : undefined
    if (!job || !person) return undefined
    const handoff = job.handedOff === true ? "saved" : job.handoffAskedAt !== undefined ? "asked" : null
    return { id: person.id, name: person.name, readOnly: job.access === "read", handoff }
  }

  return { check, introOf: (paneId) => intros.get(paneId) ?? null, view, settle }
}

export interface PeopleRouteDeps {
  people: People
  withFreshSnapshot: WithFreshSnapshot
  isIdle: (agent: SnapshotAgent) => boolean
  send: SendPrompt
  now: () => number
  // The job agent's notebook; the handoff is drawn from it when there is one.
  notebookOf?: (paneId: string) => Promise<string | null>
  // The lead's pane and its mode from Settings.
  leadOf?: () => { paneId: string | null; mode: PermissionMode }
}

function changeStatus(result: PersonChange): number {
  if (result.ok) return 200
  return result.error === "not_found" ? 404 : 409
}

// The People page and the job's handoff.
export function registerPeopleRoutes(app: FastifyInstance, deps: PeopleRouteDeps): void {
  const { people, withFreshSnapshot, isIdle, send, now } = deps

  app.get("/api/people", async (): Promise<PeopleView> => {
    const lead = deps.leadOf?.()
    const job = lead?.paneId ? people.job(lead.paneId) : undefined
    return lead !== undefined && job !== undefined ? { people: people.list(), lead: { personId: job.personId, mode: lead.mode } } : { people: people.list() }
  })

  app.post("/api/people", { bodyLimit: PERSON_BODY_LIMIT }, async (request, reply) => {
    const input = checkPersonInput(request.body)
    if (input === null) return reply.code(400).send({ error: "bad_person" })
    const added = await people.add(input)
    return added.ok ? reply.code(201).send({ person: added.person }) : reply.code(changeStatus(added)).send({ error: added.error })
  })

  app.put("/api/people/:id", { bodyLimit: PERSON_BODY_LIMIT }, async (request, reply) => {
    const input = checkPersonInput(request.body)
    if (input === null) return reply.code(400).send({ error: "bad_person" })
    const updated = await people.update(stringParam(request, "id"), input)
    return updated.ok ? reply.code(200).send({ person: updated.person }) : reply.code(changeStatus(updated)).send({ error: updated.error })
  })

  app.delete("/api/people/:id", async (request, reply) => {
    return (await people.remove(stringParam(request, "id"))) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })

  app.get("/api/people/:id/memory", async (request, reply) => {
    const person = people.get(stringParam(request, "id"))
    if (!person) return reply.code(404).send({ error: "not_found" })
    return reply.send({ text: await people.memory(person.id) })
  })

  app.put("/api/people/:id/memory", { bodyLimit: MEMORY_BODY_LIMIT }, async (request, reply) => {
    const person = people.get(stringParam(request, "id"))
    if (!person) return reply.code(404).send({ error: "not_found" })
    const text = isRecord(request.body) ? request.body.text : undefined
    if (typeof text !== "string" || text.length > MAX_MEMORY_LENGTH) return reply.code(400).send({ error: "bad_memory" })
    await people.setMemory(person.id, text)
    return reply.code(204).send()
  })

  // Asks the job's agent once for its handoff; the reply is saved to memory when it comes (see settle).
  app.post("/api/agents/:paneId/handoff", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      const job = agent ? people.job(agent.paneId) : undefined
      if (!agent || !job) return reply.code(404).send({ error: "not_found" })
      if (job.handoffAskedAt !== undefined) return reply.code(409).send({ error: "already_asked" })
      if (!isIdle(agent)) return reply.code(409).send({ error: "agent_busy" })
      // Marked first, so a reply that comes back before the send returns still counts.
      const askedAt = new Date(now()).toISOString()
      await people.updateJob(agent.paneId, { handoffAskedAt: askedAt })
      const notebook = (await deps.notebookOf?.(agent.paneId).catch(() => null)) ?? null
      const sent = await send(agent, handoffRequestText(notebook), undefined)
      // A plain failure may still have reached the agent, so only a definite refusal can be asked again.
      if (!sent.ok && sent.status !== 502) await people.updateJob(agent.paneId, { handoffAskedAt: undefined })
      return sent.ok ? reply.code(204).send() : reply.code(sent.status).send({ error: sent.error })
    }),
  )
}
