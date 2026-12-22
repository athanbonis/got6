import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { samePlace, type PlacePick } from "../../shared/place.js"
import { BUILT_IN_IDS, MAX_PRESETS, cleanName, isBuiltInId, newPresetId, parseRoles, targetFor, type Preset, type PresetsState } from "../../shared/presets.js"
import { parseSetting, researchModes } from "../../shared/research.js"
import { DEFAULT_ROLE, type Role } from "../../shared/roleModels.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { ApplyResult } from "../engine/placeRoutes.js"
import type { PresetStore } from "./presetStore.js"

// Presets over HTTP: the list, the owner's edits, the Got6 switch and a project's own preset. Owner only (never the lead's
// tools). A switch, or an edit of a preset in use, moves each agent it covers through the picker's own switch: now when
// idle, else once its turn ends; never mid-turn. An agent's own pick is reset to the preset (owner, 2026-12-22).

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface PresetDeps {
  store: PresetStore
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  places: { current(agent: SnapshotAgent): PlacePick; queued(paneId: string): PlacePick | undefined; moveIdle(fresh: EngineSnapshot, paneId: string, expectName: string, pick: PlacePick): Promise<ApplyResult> }
  roleOf: (agent: SnapshotAgent) => Role | null
  isLead: (agent: SnapshotAgent) => boolean
  // A kind has this model or effort id on its own login.
  has: (kind: string, what: "model" | "effort", id: string) => boolean
  // The lead's desk space: none of its agents but the lead follow a project preset.
  deskId: () => string | null
}

export interface MoveSummary {
  // Switched now, or set to switch when the turn ends.
  now: number
  queued: number
  // Could not move (a place not ready, a handover under way); they stay where they are.
  kept: string[]
}

export interface PresetsView {
  active: string
  presets: Preset[]
  projects: Record<string, string>
  // Running agents not on what their preset would pick: the next switch resets them.
  ownPicks: { paneId: string; name: string; workspaceId: string }[]
}

const BODY_LIMIT = 8 * 1024

export function presetTarget(deps: Pick<PresetDeps, "store" | "places" | "roleOf" | "isLead" | "has" | "deskId">, agent: SnapshotAgent): { pick: PlacePick; preset: Preset; role: Role } {
  const lead = deps.isLead(agent)
  const preset = deps.store.presetFor(lead || agent.workspaceId === deps.deskId() ? null : agent.workspaceId)
  const role = lead ? "lead" : (deps.roleOf(agent) ?? DEFAULT_ROLE)
  return { pick: targetFor(preset.roles[role], deps.places.current(agent), deps.has), preset, role }
}

const samePlacePick = (a: PlacePick, b: PlacePick): boolean => samePlace(a, b) && a.model === b.model && a.effort === b.effort

// Where the agent will be: a switch set for after this turn counts.
const headedTo = (deps: Pick<PresetDeps, "places">, agent: SnapshotAgent): PlacePick => deps.places.queued(agent.paneId) ?? deps.places.current(agent)

export function registerPresetRoutes(app: FastifyInstance, deps: PresetDeps): void {
  const { store } = deps

  // Under the guard: every agent whose preset is one of these ids moves to its role's line.
  const moveAgents = async (fresh: EngineSnapshot, covered: (agent: SnapshotAgent, presetId: string) => boolean): Promise<MoveSummary> => {
    const summary: MoveSummary = { now: 0, queued: 0, kept: [] }
    for (const agent of fresh.agents) {
      const { pick, preset } = presetTarget(deps, agent)
      if (!covered(agent, preset.id)) continue
      // Compared with a switch still waiting for its turn too: one that is no longer wanted is dropped by moving to where it is.
      if (samePlacePick(pick, headedTo(deps, agent))) continue
      const result = await deps.places.moveIdle(fresh, agent.paneId, agent.name, pick).catch((): ApplyResult => ({ ok: false, status: 500, error: "failed" }))
      if (!result.ok) summary.kept.push(agent.name)
      else if (result.done === "queued") summary.queued++
      else if (result.done === "none") continue
      else summary.now++
    }
    return summary
  }

  const view = (): PresetsView => {
    const agents = deps.poller.current()?.agents ?? []
    const ownPicks = agents.filter((agent) => !samePlacePick(presetTarget(deps, agent).pick, headedTo(deps, agent))).map((agent) => ({ paneId: agent.paneId, name: agent.name, workspaceId: agent.workspaceId }))
    const state = store.state()
    return { active: state.active, presets: store.all(), projects: state.projects, ownPicks }
  }

  const known = (id: unknown): id is string => typeof id === "string" && store.all().some((one) => one.id === id)
  const inUse = (state: PresetsState, id: string): boolean => state.active === id || Object.values(state.projects).includes(id)

  app.get("/api/presets", async () => view())

  // What the agent's preset would run it on, and whether it is on its own pick now.
  app.get("/api/agents/:paneId/preset", async (request, reply) => {
    const agent = deps.poller.current()?.agents.find((one) => one.paneId === stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    const { pick, preset, role } = presetTarget(deps, agent)
    return reply.send({ preset: { id: preset.id, name: preset.name }, role, target: pick, own: !samePlacePick(pick, headedTo(deps, agent)) })
  })

  // A new preset of the owner's: {name, from?: a preset id to copy, roles?}.
  app.post("/api/presets", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const name = cleanName(body.name)
    const from = body.from === undefined || body.from === null ? null : known(body.from) ? store.all().find((one) => one.id === body.from) : undefined
    const roles = body.roles === undefined ? (from?.roles ?? null) : parseRoles(body.roles)
    if (name === null || from === undefined || roles === null) return reply.code(400).send({ error: "bad_value" })
    let id = ""
    try {
      await store.change((state) => {
        if (state.saved.filter((one) => !one.builtIn).length >= MAX_PRESETS - BUILT_IN_IDS.length) throw new Error("full")
        id = newPresetId(name, store.all().map((one) => one.id))
        return { ...state, saved: [...state.saved, { id, name, what: "", builtIn: false, roles }] }
      })
    } catch (error) {
      return reply.code((error as Error).message === "full" ? 409 : 500).send({ error: (error as Error).message === "full" ? "full" : "save_failed" })
    }
    return reply.code(201).send({ id })
  })

  // An edit: {name?, roles?, research?}; a built-in keeps its name. Roles in use: its agents move once idle.
  app.put("/api/presets/:id", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = stringParam(request, "id")
    const body = isRecord(request.body) ? request.body : {}
    const name = body.name === undefined ? undefined : cleanName(body.name)
    const roles = body.roles === undefined ? undefined : parseRoles(body.roles)
    const research = body.research === undefined ? undefined : parseSetting(body.research)
    if (name === null || roles === null || (body.research !== undefined && (research === undefined || !researchModes(id).includes(research.mode)))) return reply.code(400).send({ error: "bad_value" })
    return deps.withFreshSnapshot(reply, async (fresh) => {
      const was = store.all().find((one) => one.id === id)
      if (was === undefined) return reply.code(404).send({ error: "not_found" })
      const next: Preset = { ...was, ...(name === undefined || was.builtIn ? {} : { name }), ...(roles === undefined ? {} : { roles }), ...(research === undefined ? {} : { research }) }
      try {
        await store.change((state) => ({ ...state, saved: state.saved.some((one) => one.id === id) ? state.saved.map((one) => (one.id === id ? next : one)) : [...state.saved, next] }))
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      // Research alone moves nobody: no agent's own pick is reset for it.
      const researchOnly = research !== undefined && name === undefined && roles === undefined
      const moved = !researchOnly && inUse(store.state(), id) ? await moveAgents(fresh, (_agent, presetId) => presetId === id) : { now: 0, queued: 0, kept: [] }
      return reply.send({ moved })
    })
  })

  // Own: removed, when nothing uses it. Built-in: back to how it came; its agents move once idle.
  app.delete("/api/presets/:id", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = stringParam(request, "id")
    return deps.withFreshSnapshot(reply, async (fresh) => {
      const state = store.state()
      if (!store.all().some((one) => one.id === id)) return reply.code(404).send({ error: "not_found" })
      if (!isBuiltInId(id) && inUse(state, id)) return reply.code(409).send({ error: "in_use" })
      try {
        await store.change((now) => ({ ...now, saved: now.saved.filter((one) => one.id !== id) }))
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      const moved = inUse(store.state(), id) ? await moveAgents(fresh, (_agent, presetId) => presetId === id) : { now: 0, queued: 0, kept: [] }
      return reply.send({ moved })
    })
  })

  // The Got6 preset: the lead and every project without its own.
  app.put("/api/presets/active", { bodyLimit: 1024 }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = isRecord(request.body) ? request.body.id : undefined
    if (!known(id)) return reply.code(400).send({ error: "bad_value" })
    return deps.withFreshSnapshot(reply, async (fresh) => {
      try {
        await store.change((state) => (state.active === id ? state : { ...state, active: id }))
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.send({ moved: await moveAgents(fresh, (_agent, presetId) => presetId === id) })
    })
  })

  // A project's own preset: {id} or {id: null} for "Same as Got6".
  app.put("/api/spaces/:workspaceId/preset", { bodyLimit: 1024 }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const raw = isRecord(request.body) ? request.body.id : undefined
    if (raw !== null && !known(raw)) return reply.code(400).send({ error: "bad_value" })
    const spaceId = stringParam(request, "workspaceId")
    return deps.withFreshSnapshot(reply, async (fresh) => {
      if (!fresh.spaces.some((space) => space.id === spaceId) || spaceId === deps.deskId()) return reply.code(404).send({ error: "not_found" })
      try {
        await store.change((state) => {
          const { [spaceId]: _old, ...rest } = state.projects
          if ((raw === null && _old === undefined) || _old === raw) return state
          return { ...state, projects: raw === null ? rest : { ...rest, [spaceId]: raw } }
        })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.send({ moved: await moveAgents(fresh, (agent) => agent.workspaceId === spaceId && !deps.isLead(agent)) })
    })
  })
}
