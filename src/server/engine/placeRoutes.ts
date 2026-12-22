import type { FastifyInstance } from "fastify"
import { pickToSave, type AccountChoiceView } from "../../shared/accounts.js"
import { isRecord } from "../../shared/guards.js"
import { placeKey, samePlace, type Place, type PlacePick, type SwitchDone } from "../../shared/place.js"
import { fromLead } from "../core/leadHeader.js"
import { stringField, stringParam } from "../core/requestParams.js"
import type { HandoverResult, PlaceSwitch } from "../handover/handover.js"
import { adapterFor, checkModelId, defaultLabel, effortOption, modelOption, PROVIDER_PLACE, providerHidden, type ProviderType } from "./adapters.js"
import type { AgentSettings } from "./agentSettings.js"
import { effortText, switchedNoteText } from "./agentRoutes.js"
import type { EngineSnapshot } from "./engine.js"
import type { Shift } from "./engineSessions.js"
import type { RunFresh, WithFreshSnapshot } from "./freshGuard.js"
import { checkPick, placeFailedNoteText, placeFreshNoteText, placeQueuedNoteText, placeResumeNoteText, planSwitch, switchGate, type SwitchWhen } from "./placeSwitch.js"

// The model picker's server side: where each agent can run (GET /api/places) and the switch itself (PUT .../place).
// Same place: the model or effort is saved and the idle agent's process ends, so its next message resumes the session with
// them (as PUT .../model). Another place: a handover (built note, fresh session) or a resume of its earlier session there.
// Mid-turn, "after-turn" queues it: the poll does it once the turn ended. Every decision is on a fresh snapshot under the guard.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface PlaceProvider {
  id: string
  shown: string
  type: ProviderType
  enabled: boolean
  ready: boolean
  // A local entry's own model; "" when none.
  model: string
}

export interface PlaceDeps {
  settings: AgentSettings
  poller: { tick(): Promise<EngineSnapshot | null> }
  withFreshSnapshot: WithFreshSnapshot
  run: RunFresh
  isIdle: (agent: SnapshotAgent) => boolean
  switching: Set<string>
  stopRun: (paneId: string) => Promise<void>
  addNote: (agent: SnapshotAgent, text: string) => Promise<void>
  handovers: { switchPlace(fresh: EngineSnapshot, paneId: string, expectName: string, plan: PlaceSwitch): Promise<HandoverResult>; active(paneId: string): boolean }
  shiftsOf: (paneId: string) => readonly Shift[]
  // API providers; absent when not wired (then every place is a kind's own login).
  providers?: {
    list: () => PlaceProvider[]
    startedProvider: (agent: SnapshotAgent) => string | null
    agentModel: (agent: SnapshotAgent) => string | null
    switchAgent: (agent: SnapshotAgent, id: string | null, model: string | null) => Promise<boolean>
  }
  // Kinds a new agent can start as, in order.
  kinds: () => readonly string[]
  // Every kind that could run here once installed; the ones kinds() lacks show as not installed. Absent: none shown.
  allKinds?: () => readonly string[]
  // false only when the kind's own login is known to be missing.
  loginWorks: (kind: string) => Promise<boolean | null>
  isLead: (agent: SnapshotAgent) => boolean
  // The lead's saved choice follows a switch of its own, so its next start keeps it. Absent: no lead.
  leadPicked?: (pick: PlacePick) => Promise<void>
  // The agent's account row on its kind's own login; null when there are fewer than 2 accounts. Absent: no accounts.
  accounts?: (agent: SnapshotAgent, lead: boolean) => AccountChoiceView | null
}

export type PlaceState = "ready" | "signed-out" | "off" | "not-set-up" | "not-installed"

export interface PlaceView extends Place {
  key: string
  label: string
  chip: string
  // The program underneath and who pays: "Runs with Claude Code · your Claude plan".
  detail: string
  state: PlaceState
  // Where the model list comes from: the kind's own list, the provider's live list, or the entry's one model.
  models: "kind" | "live" | "fixed"
  fixedModels?: string[]
  // A model not made by Anthropic, run through Claude Code: not tried on a real install.
  untried?: true
}

const runnerOf = (kind: string): string => adapterFor(kind)?.setup?.label ?? adapterFor(kind)?.label ?? kind
const canProvider = (kind: string): boolean => adapterFor(kind)?.headless?.apiProviders === true

export function kindPlaceLabel(kind: string): string {
  const label = adapterFor(kind)?.label ?? kind
  return canProvider(kind) ? `${label} login` : label
}

// Every place on this computer, ready or not: each installed kind's own login, then each provider entry on each kind that takes one.
// A kind that isn't installed shows last, so it is never a mystery; it can't be picked.
export async function placesView(deps: Pick<PlaceDeps, "providers" | "kinds" | "loginWorks" | "allKinds">): Promise<PlaceView[]> {
  const own = await Promise.all(
    deps.kinds().map(async (kind): Promise<PlaceView> => {
      const adapter = adapterFor(kind)
      const label = adapter?.label ?? kind
      // kinds() holds only installed kinds, so a kind here is installed.
      const login = await deps.loginWorks(kind).catch(() => null)
      return { key: kind, kind, provider: null, label: kindPlaceLabel(kind), chip: label, detail: `Runs with ${runnerOf(kind)} · your ${label} plan`, state: login === false ? "signed-out" : "ready", models: "kind" }
    }),
  )
  const via = deps.kinds().filter(canProvider).flatMap((kind) =>
    (deps.providers?.list() ?? []).filter((entry) => !providerHidden(entry.type)).map((entry): PlaceView => {
      const place = PROVIDER_PLACE[entry.type]
      const named = entry.shown !== defaultLabel(entry.type)
      const state: PlaceState = !entry.enabled ? "off" : entry.ready ? "ready" : "not-set-up"
      const models = entry.type === "openrouter" ? "live" : entry.type === "local" ? "fixed" : "kind"
      return {
        key: placeKey({ kind, provider: entry.id }),
        kind,
        provider: entry.id,
        label: named ? entry.shown : place.label,
        chip: named ? entry.shown : place.chip,
        detail: `Runs with ${runnerOf(kind)} · ${place.bill}`,
        state,
        models,
        ...(models === "fixed" ? { fixedModels: entry.model === "" ? [] : [entry.model] } : {}),
        ...(entry.type === "local" || entry.type === "openrouter" ? { untried: true as const } : {}),
      }
    }),
  )
  const installed = new Set(deps.kinds())
  const missing = (deps.allKinds?.() ?? []).filter((kind) => !installed.has(kind)).map((kind): PlaceView => {
    const label = adapterFor(kind)?.label ?? kind
    return { key: kind, kind, provider: null, label: kindPlaceLabel(kind), chip: label, detail: `Needs ${runnerOf(kind)} on this computer`, state: "not-installed", models: "kind" }
  })
  return [...own, ...via, ...missing]
}

export interface PlaceSwitchView {
  // What the switch did; for queued, it happens when the turn ends.
  done: SwitchDone
}

export interface AgentPlaceView {
  current: PlacePick
  // The current model's name when the kind's list may not have it (an older model it is pinned to); null: none or unknown.
  modelLabel: string | null
  queued: PlacePick | null
  // The account a queued switch moves to; null when none.
  queuedAccount: string | null
  lead: boolean
  busy: boolean
  // The account row; null when not shown.
  accounts: AccountChoiceView | null
}

export type ApplyResult = { ok: true; done: SwitchDone } | { ok: false; status: number; error: string; note?: string }

export interface PlaceSwitches {
  register(app: FastifyInstance): void
  // Each poll: a queued switch whose agent's turn ended goes now; one whose agent is gone or changed is dropped.
  check(snapshot: EngineSnapshot | null): Promise<void>
  queued(paneId: string): PlacePick | undefined
  // Where the agent runs now.
  current(agent: SnapshotAgent): PlacePick
  // A preset's move: now when idle, else once its turn ends. Under the guard on a fresh snapshot.
  moveIdle(fresh: EngineSnapshot, paneId: string, expectName: string, pick: PlacePick): Promise<ApplyResult>
}

export function createPlaceSwitches(deps: PlaceDeps): PlaceSwitches {
  const queue = new Map<string, { name: string; pick: PlacePick; account?: string }>()

  const currentOf = (agent: SnapshotAgent): PlacePick => {
    const provider = deps.providers?.startedProvider(agent) ?? null
    return { kind: agent.agentType, provider, model: provider === null ? deps.settings.model(agent) : (deps.providers?.agentModel(agent) ?? null), effort: deps.settings.effort(agent) }
  }

  const labelOf = (place: Place): string => {
    if (place.provider === null) return kindPlaceLabel(place.kind)
    const entry = deps.providers?.list().find((one) => one.id === place.provider)
    return entry === undefined ? "a removed provider" : entry.shown !== defaultLabel(entry.type) ? entry.shown : PROVIDER_PLACE[entry.type].label
  }

  // The pick with its model and effort checked for its place; a string names what is wrong.
  const checked = (pick: PlacePick): PlacePick | "bad_model" | "bad_effort" | "bad_value" => {
    if (!adapterFor(pick.kind)?.headless || !deps.kinds().includes(pick.kind)) return "bad_value"
    if (pick.provider !== null && (!canProvider(pick.kind) || deps.providers?.list().some((one) => one.id === pick.provider) !== true)) return "bad_value"
    const model = pick.model === null ? null : pick.provider === null ? (modelOption(pick.kind, pick.model)?.id ?? undefined) : (checkModelId(pick.model) ?? undefined)
    if (model === undefined) return "bad_model"
    const effort = pick.effort === null ? null : (effortOption(pick.kind, pick.effort)?.id ?? undefined)
    if (effort === undefined) return "bad_effort"
    return { ...pick, model, effort }
  }

  const readyNote = async (place: Place): Promise<string | null> => {
    const view = (await placesView(deps)).find((one) => one.key === placeKey(place))
    if (view === undefined) return `${labelOf(place)} can't run agents here.`
    if (view.state === "ready") return null
    if (view.state === "signed-out") return `${view.label} isn't signed in.`
    if (view.state === "not-installed") return `${view.label} isn't installed.`
    return `${view.label} isn't set up yet.`
  }

  const sameNoteParts = (agent: SnapshotAgent, current: PlacePick, target: PlacePick): string => {
    const parts: string[] = []
    if (current.model !== target.model && target.model !== null) parts.push(target.provider === null ? (modelOption(target.kind, target.model)?.label ?? target.model) : target.model)
    if (current.effort !== target.effort) parts.push(effortText(effortOption(agent.agentType, target.effort)?.label ?? null))
    return parts.length === 0 ? "its default model" : parts.join(" and ")
  }

  // A move to another account of the kind's own login: null when it is the account it runs on now, "bad" when it can't be.
  const accountMove = (agent: SnapshotAgent, lead: boolean, target: PlacePick, account: string): { to: string; pick: string | null; fromLabel: string; toLabel: string } | null | "bad" => {
    const view = deps.accounts?.(agent, lead) ?? null
    if (view === null || target.provider !== null || target.kind !== agent.agentType || !view.list.some((one) => one.id === account)) return "bad"
    if (account === view.current) return null
    const label = (id: string): string => view.list.find((one) => one.id === id)?.label ?? "a removed account"
    return { to: account, pick: pickToSave(view, account), fromLabel: label(view.current), toLabel: label(account) }
  }

  // Under the guard on a fresh snapshot.
  // account: the account to move to on the kind's own login (an id or "usual"); undefined keeps the account.
  const apply = async (fresh: EngineSnapshot, paneId: string, expectName: string, raw: PlacePick, when: SwitchWhen, account?: string): Promise<ApplyResult> => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    if (!agent) return { ok: false, status: 404, error: "not_found" }
    if (expectName.toLowerCase() !== agent.name.toLowerCase()) return { ok: false, status: 409, error: "changed" }
    const target = checked(raw)
    if (typeof target === "string") return { ok: false, status: 400, error: target }
    if (deps.handovers.active(agent.paneId)) return { ok: false, status: 409, error: "already" }
    const current = currentOf(agent)
    const lead = deps.isLead(agent)
    const move = account === undefined ? null : accountMove(agent, lead, target, account)
    if (move === "bad") return { ok: false, status: 400, error: "bad_account" }
    // Each login keeps its own history, so another account is always a fresh session with a handover note.
    const plan = move !== null ? { step: "fresh" as const } : planSwitch({ current, target, shifts: deps.shiftsOf(agent.paneId), targetResumes: adapterFor(target.kind)?.headless?.resumes === true, lead })
    if (plan.step !== "none" && plan.step !== "same") {
      const note = await readyNote(target)
      if (note !== null) return { ok: false, status: 422, error: "not_ready", note }
    }
    const gate = switchGate(plan, deps.isIdle(agent) && !deps.switching.has(agent.paneId), when)
    if (gate === "busy") return { ok: false, status: 409, error: "agent_busy" }
    if (gate === "queue") {
      const replaced = queue.has(agent.paneId)
      queue.set(agent.paneId, { name: agent.name, pick: target, ...(move === null ? {} : { account: move.to }) })
      if (!replaced) await deps.addNote(agent, placeQueuedNoteText(agent.name, move !== null ? move.toLabel : samePlace(current, target) ? sameNoteParts(agent, current, target) : labelOf(target)))
      return { ok: true, done: "queued" }
    }
    queue.delete(agent.paneId)
    if (plan.step === "none") return { ok: true, done: "none" }
    if (plan.step === "same") {
      // Claimed before the first await, so no send slips in between the check and the stop.
      deps.switching.add(agent.paneId)
      try {
        if (target.provider !== null) {
          if (target.model !== current.model && !(await deps.providers?.switchAgent(agent, target.provider, target.model))) return { ok: false, status: 409, error: "off" }
        } else if (target.model !== current.model) await deps.settings.setModel(agent, target.model)
        if (target.effort !== current.effort) await deps.settings.setEffort(agent, target.effort)
        await deps.stopRun(agent.paneId)
      } finally {
        deps.switching.delete(agent.paneId)
      }
      if (lead) await deps.leadPicked?.(target).catch(() => undefined)
      await deps.addNote(agent, switchedNoteText(agent.name, sameNoteParts(agent, current, target)))
      return { ok: true, done: "same" }
    }
    const from = move !== null ? move.fromLabel : labelOf(current)
    const to = move !== null ? move.toLabel : labelOf(target)
    const resumeId = plan.step === "resume" ? plan.sessionId : null
    const started = await deps.handovers.switchPlace(fresh, agent.paneId, agent.name, {
      kind: target.kind,
      provider: target.provider,
      model: target.model,
      effort: target.effort,
      fromProvider: current.provider,
      resumeId,
      ...(plan.step === "resume" ? { away: { label: from, since: plan.endedAt } } : {}),
      note: resumeId === null ? placeFreshNoteText(agent.name, from, to) : placeResumeNoteText(agent.name, to),
      failNote: placeFailedNoteText(agent.name, from, to),
      ...(move === null ? {} : { account: { pick: move.pick } }),
    })
    if (!started.ok) return started
    return { ok: true, done: resumeId === null ? "fresh" : "resume" }
  }

  let checking = false
  return {
    queued: (paneId) => queue.get(paneId)?.pick,
    current: (agent) => currentOf(agent),
    moveIdle: (fresh, paneId, expectName, pick) => apply(fresh, paneId, expectName, pick, "after-turn"),
    async check(snapshot) {
      if (checking || queue.size === 0 || snapshot === null) return
      checking = true
      try {
        for (const [paneId, item] of [...queue]) {
          const agent = snapshot.agents.find((candidate) => candidate.paneId === paneId)
          if (!agent || agent.name.toLowerCase() !== item.name.toLowerCase()) {
            queue.delete(paneId)
            continue
          }
          if (!deps.isIdle(agent) || deps.switching.has(paneId)) continue
          await deps.run(async (fresh) => {
            if (queue.get(paneId) !== item) return
            const result = await apply(fresh, paneId, item.name, item.pick, "after-turn", item.account)
            if (!result.ok) {
              queue.delete(paneId)
              const live = fresh.agents.find((candidate) => candidate.paneId === paneId)
              if (live) await deps.addNote(live, placeFailedNoteText(live.name, labelOf(currentOf(live)), labelOf(item.pick))).catch(() => undefined)
            }
          })
        }
      } finally {
        checking = false
      }
    },
    register(app) {
      app.get("/api/places", async () => ({ places: await placesView(deps) }))

      // Where the agent runs now, a switch queued for after its turn, and whether it is the lead or mid-turn.
      app.get("/api/agents/:paneId/place", async (request, reply) => {
        const paneId = stringParam(request, "paneId")
        const snapshot = await deps.poller.tick()
        const agent = snapshot?.agents.find((candidate) => candidate.paneId === paneId)
        if (!agent) return reply.code(404).send({ error: "not_found" })
        const current = currentOf(agent)
        const modelLabel = current.provider === null && current.model !== null ? (modelOption(current.kind, current.model)?.label ?? null) : null
        const lead = deps.isLead(agent)
        const item = queue.get(paneId)
        return reply.send({ current, modelLabel, queued: item?.pick ?? null, queuedAccount: item?.account ?? null, lead, busy: !deps.isIdle(agent), accounts: deps.accounts?.(agent, lead) ?? null } satisfies AgentPlaceView)
      })

      // body: {expectName, kind, provider, model, effort, when?: "now" | "after-turn", account?: an id or "usual" on the kind's own login}. The owner's own (never the lead's tools,
      // which keep PUT .../model and start_agent).
      app.put("/api/agents/:paneId/place", { bodyLimit: 2048 }, async (request, reply) => {
        if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
        const expectName = stringField(request.body, "expectName")
        const pick = checkPick(request.body)
        const whenRaw = isRecord(request.body) ? request.body.when : undefined
        const when: SwitchWhen | null = whenRaw === undefined || whenRaw === "now" ? "now" : whenRaw === "after-turn" ? "after-turn" : null
        const accountRaw = isRecord(request.body) ? request.body.account : undefined
        const account = accountRaw === undefined || accountRaw === null ? undefined : typeof accountRaw === "string" && accountRaw.length <= 64 ? accountRaw : null
        if (expectName === null || pick === null || when === null || account === null) return reply.code(400).send({ error: "invalid_body" })
        const paneId = stringParam(request, "paneId")
        return deps.withFreshSnapshot(reply, async (fresh) => {
          const result = await apply(fresh, paneId, expectName, pick, when, account)
          if (!result.ok) return reply.code(result.status).send({ error: result.error, ...(result.note === undefined ? {} : { note: result.note }) })
          return reply.send({ done: result.done } satisfies PlaceSwitchView)
        })
      })
    },
  }
}
