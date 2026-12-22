import { randomUUID } from "node:crypto"
import path from "node:path"
import { priceOfAlias } from "../../shared/prices.js"
import { MAX_NOTES_INLINE, MORE_USD, NO_SPEND, budgetText, builderTask, capReached, capText, decideResearch, liveStep, notesFile, notesUpdatedTask, researchPrompt, resumeResearchPrompt, settleTurn, topicOf, type ResearchBudget, type ResearchEnd, type ResearchModelChoice, type ResearchSetting, type ResearchView } from "../../shared/research.js"
import type { EngineEvent } from "../engine/engineEvents.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { checkStartAgentInput, type LeadAgentResult, type StartAgentInput } from "./leadAgents.js"
import type { SendTaskInput } from "./leadTasks.js"
import type { ResearchRun, ResearchStore } from "./researchStore.js"

// Research first: a start_agent for a new feature (or any task while the owner's switch is on) may first run a capped
// research agent that writes notes to research/<topic>.md; the builder's start is held and made by Got6 from those notes.
// At the dollar (or, on a login, token) cap or the time limit the research agent is stopped and the builder starts on the
// partial notes; "$1 more" lets it go on and tells the builder when the notes change. Which tasks: shared/research.ts
// decideResearch. Agent-neutral: kinds and models are names.

export interface LeadResearchDeps {
  store: ResearchStore
  // leadAgents.start: the owner's own start route, under the shared guard; it sends the task once.
  start: (input: StartAgentInput, snapshot: EngineSnapshot) => Promise<LeadAgentResult>
  // send_task's rules and path, marked as from the lead.
  sendTask: (input: SendTaskInput) => Promise<LeadAgentResult>
  current: () => EngineSnapshot | null
  // What the space's preset does about research, with the owner's default cap.
  setting: (spaceId: string, budget: ResearchBudget) => ResearchSetting
  // Where the builder would run: the kind asked for, else the preset's, else the first that starts; provider null is the kind's own login.
  place: (spaceId: string, asked: string | null) => { kind: string; provider: string | null } | null
  // The research models a kind offers, with labels; the first is its default. Empty: the builder's model only.
  models: (kind: string) => ResearchModelChoice[]
  // Ends the research agent's run (its session stays), after checking on a fresh snapshot it is still that agent.
  stop: (agent: { paneId: string; name: string }) => Promise<boolean>
  // The notes file's text, bounded; null when it is not there.
  readNotes: (file: string) => Promise<string | null>
  // The page should look again.
  changed?: () => void
  now?: () => number
}

export type ChoiceOutcome = { ok: true } | { ok: false; error: "not_found" | "changed" | "failed"; text?: string }

export interface LeadResearch {
  // start_agent through research: runs, asks or passes straight on.
  start(input: StartAgentInput, snapshot: EngineSnapshot): Promise<LeadAgentResult>
  event(event: EngineEvent): void
  // Each poll: the time limit.
  tick(): void
  choose(id: string, choice: "research" | "build"): Promise<ChoiceOutcome>
  stopNow(id: string): Promise<ChoiceOutcome>
  more(id: string): Promise<ChoiceOutcome>
  arm(budget: ResearchBudget | null): Promise<void>
  setDefault(budget: ResearchBudget): Promise<void>
  views(): ResearchView[]
  // This agent's notes are not with the builder yet, so it is not ended to free a slot.
  holds(paneId: string): boolean
  armed(): ResearchBudget | null
  budget(): ResearchBudget
}

// Whether a run still needs its research agent: still researching, or on a "$1 more" the builder has not heard about.
// Once the notes are read for the builder it may go, so a full limit can free it for the builder's own start.
export function researcherHeld(run: Pick<ResearchRun, "phase" | "more">): boolean {
  return run.phase === "researching" || (run.phase === "building" && run.more)
}

// The held start as start_agent arguments, so it is checked again when read back from disk.
function heldArgs(input: StartAgentInput): Record<string, unknown> {
  return { space: input.space, task: input.task, name: input.name, kind: input.kind, model: input.model ?? null, effort: input.effort ?? null, role: input.role ?? null, title: input.title ?? null, from_kept: input.fromKept ?? null }
}

export function createLeadResearch(deps: LeadResearchDeps): LeadResearch {
  const now = deps.now ?? Date.now
  // Runs a step is under way for, so an event, a tick and a tap never act twice.
  const busy = new Set<string>()
  // The research agent's context size at its last model call, for the live estimate.
  const context = new Map<string, number>()
  // The estimate of the turn running now, per run; replaced at the turn's end.
  const live = new Map<string, { usd: number; tokens: number }>()

  const runs = (): ResearchRun[] => deps.store.data().runs
  const byId = (id: string): ResearchRun | undefined => runs().find((run) => run.id === id)
  const update = async (id: string, edit: (run: ResearchRun) => ResearchRun): Promise<ResearchRun | undefined> => {
    const data = await deps.store.change((data) => ({ ...data, runs: data.runs.map((run) => (run.id === id ? edit(run) : run)) }))
    deps.changed?.()
    return data.runs.find((run) => run.id === id)
  }
  const modelLabel = (run: { kind: string; budget: ResearchBudget }): string => {
    const choices = deps.models(run.kind)
    return choices.find((one) => one.id === run.budget.model)?.label ?? (run.budget.model === null ? "builder's model" : run.budget.model)
  }
  const capLine = (run: ResearchRun): string => capText(run.capUsd, run.budget.model, run.login)
  const heldInput = (run: ResearchRun): StartAgentInput | null => {
    const checked = checkStartAgentInput(run.held)
    return checked.ok ? checked.input : null
  }
  const builderName = (run: ResearchRun): string => {
    const input = heldInput(run)
    return input?.name ?? input?.title ?? "the builder"
  }
  // A run on the research agent: the one researching, or a "$1 more" after it.
  const watching = (paneId: string): ResearchRun | undefined => runs().find((run) => run.researcher?.paneId === paneId && (run.phase === "researching" || (run.phase === "building" && run.more)))

  const launch = async (run: ResearchRun, snapshot: EngineSnapshot): Promise<LeadAgentResult> => {
    const input = heldInput(run)
    if (input === null) return { ok: false, error: "The held start could not be read." }
    const started = await deps.start({ space: run.spaceLabel, task: researchPrompt(input.task, run.topic, run.budget, capLine(run)), name: null, kind: run.kind, model: run.budget.model, effort: null, role: "quiet", title: `research ${run.topic}` }, snapshot)
    if (!started.ok || started.started === undefined) {
      await update(run.id, (one) => ({ ...one, phase: "failed", error: started.ok ? "It may have started; call status." : started.error }))
      return started.ok ? { ok: false, error: "The research agent may have started; call status before trying again." } : started
    }
    const at = now()
    await update(run.id, (one) => ({ ...one, phase: "researching", researcher: started.started ?? null, startedAt: at, clockFrom: at }))
    return started
  }

  // The notes file: the path the agent wrote, else research/<topic>.md in its folder now.
  const notesPath = (run: ResearchRun): string | null => {
    if (run.notes !== null) return run.notes
    const agent = deps.current()?.agents.find((one) => one.paneId === run.researcher?.paneId)
    return agent === undefined ? null : path.join(agent.cwd, notesFile(run.topic))
  }

  // phase: what the run says once the builder started ("skipped" after Build now).
  const startBuilder = async (run: ResearchRun, notes: { path: string; text: string | null; partial: boolean } | null, phase: "building" | "skipped" = "building"): Promise<void> => {
    const input = heldInput(run)
    const snapshot = deps.current()
    if (input === null || snapshot === null) {
      await update(run.id, (one) => ({ ...one, phase: "failed", error: "The builder could not be started: Got6 can't see the agents." }))
      return
    }
    const task = notes === null ? input.task : builderTask(input.task, notes)
    const started = await deps.start({ ...input, task }, snapshot)
    await update(run.id, (one) => ({ ...one, phase: started.ok ? phase : "failed", builder: started.ok ? (started.started ?? null) : null, error: started.ok ? null : started.error }))
  }

  // The research step ended: stopped at a cap or by the owner, or its turn ended. The builder starts once.
  const finish = async (id: string, end: Exclude<ResearchEnd, null>): Promise<void> => {
    if (busy.has(id)) return
    busy.add(id)
    try {
      const run = byId(id)
      if (run === undefined || run.phase !== "researching" || run.researcher === null) return
      if (end !== "done") await deps.stop(run.researcher).catch(() => false)
      const file = notesPath(run)
      const text = file === null ? null : await deps.readNotes(file).catch(() => null)
      const spent = settled(run)
      // Recorded before the start, so a restart or a second event never starts it again.
      const marked = await update(id, (one) => ({ ...one, phase: "building", end, endedAt: now(), notes: file, saved: kept(text) ?? one.saved, spent }))
      if (marked === undefined) return
      await startBuilder(marked, file === null ? null : { path: file, text, partial: end !== "done" })
    } finally {
      busy.delete(id)
    }
  }

  const kept = (text: string | null): string | null => (text === null ? null : text.slice(0, MAX_NOTES_INLINE))

  // A "$1 more" ended: the builder hears the notes changed.
  const finishMore = async (id: string, stopped: boolean): Promise<void> => {
    if (busy.has(id)) return
    busy.add(id)
    try {
      const run = byId(id)
      if (run === undefined || !run.more || run.researcher === null) return
      if (stopped) await deps.stop(run.researcher).catch(() => false)
      const file = notesPath(run)
      const text = file === null ? null : await deps.readNotes(file).catch(() => null)
      await update(id, (one) => ({ ...one, more: false, end: stopped ? "cap" : "done", endedAt: now(), notes: file ?? one.notes, saved: kept(text) ?? one.saved, spent: settled(one) }))
      if (run.builder !== null && file !== null) await deps.sendTask({ agent: run.builder.paneId, space: null, text: notesUpdatedTask(file), workspaceId: run.spaceId, followUp: true }).catch(() => undefined)
    } finally {
      busy.delete(id)
    }
  }

  const settled = (run: ResearchRun): { usd: number; tokens: number } => {
    const estimate = live.get(run.id)
    return estimate === undefined ? run.spent : { usd: run.spent.usd + estimate.usd, tokens: run.spent.tokens + estimate.tokens }
  }

  const overCap = (run: ResearchRun): "cap" | "time" | null => capReached(settled(run), run.capUsd, run.budget.model, run.login, run.clockFrom ?? run.at, run.budget.minutes, now())

  const check = (run: ResearchRun): void => {
    const over = overCap(run)
    if (over === null) return
    if (run.phase === "researching") void finish(run.id, over)
    else void finishMore(run.id, true)
  }

  const start = async (input: StartAgentInput, snapshot: EngineSnapshot): Promise<LeadAgentResult> => {
    const space = snapshot.spaces.find((one) => one.label.toLowerCase() === input.space.toLowerCase())
    const data = deps.store.data()
    if (space === undefined || input.task === "" || input.fromKept) return deps.start(input, snapshot)
    const decision = decideResearch({ armed: data.armed, setting: deps.setting(space.id, data.budget), newFeature: input.newFeature === true })
    if (decision.kind === "none") return deps.start(input, snapshot)
    const place = deps.place(space.id, input.kind)
    if (place === null) return deps.start(input, snapshot)
    const choices = deps.models(place.kind)
    // A model the kind doesn't offer for research runs on the builder's own.
    const model = decision.budget.model !== null && choices.some((one) => one.id === decision.budget.model) ? decision.budget.model : (choices[0]?.id ?? null)
    const budget = { ...decision.budget, model }
    const topic = input.topic ?? topicOf(input.title ?? input.task)
    const run: ResearchRun = { id: randomUUID(), at: now(), spaceId: space.id, spaceLabel: space.label, topic, held: heldArgs(input), budget, by: decision.kind === "run" ? decision.by : "preset", phase: "asked", end: null, kind: place.kind, login: place.provider === null, researcher: null, builder: null, startedAt: null, endedAt: null, capUsd: budget.usd, clockFrom: null, spent: NO_SPEND, notes: null, saved: null, more: false, error: null }
    // The switch is for one task: taken off as this start takes it.
    await deps.store.change((one) => ({ ...one, armed: decision.kind === "run" && decision.by === "owner" ? null : one.armed, runs: [...one.runs, run] }))
    deps.changed?.()
    const builder = input.name ?? "the builder"
    const cap = budgetText(budget, modelLabel(run), run.login)
    if (decision.kind === "ask")
      return { ok: true, text: `Not started yet: this is a new feature, so the owner sees a one-tap card in your chat, "Research first?" (${cap}) with Research first / Build now. Got6 starts ${builder} either way once they tap; don't start it yourself. Say in one line why a look first could help.` }
    const launched = await launch(run, snapshot)
    if (!launched.ok) return { ok: false, error: `Research first: the research agent did not start (${launched.error}). Start ${builder} again without new_feature, or tell the owner.` }
    const who = decision.by === "owner" ? "The owner turned Research first on for this task" : "The preset runs Research first for new features"
    return { ok: true, text: `${who}: ${launched.started?.name ?? "a research agent"} looks at how others solved it (${cap}) and writes ${notesFile(topic)}. Got6 then starts ${builder} with the notes in its first message; don't start it yourself. Tell the owner in one line, e.g. "Researching first, on ${modelLabel(run)}. Then ${builder} builds from the notes."` }
  }

  return {
    start,
    event(event) {
      if (event.kind === "contextLive") {
        const run = watching(event.paneId)
        if (run === undefined) return
        const before = context.get(event.paneId) ?? event.tokens
        context.set(event.paneId, event.tokens)
        live.set(run.id, liveStep(live.get(run.id) ?? NO_SPEND, before, event.tokens, priceOfAlias(run.budget.model)))
        check(run)
        return
      }
      if (event.kind === "reply") {
        const run = runs().find((one) => one.researcher?.paneId === event.paneId && one.notes === null)
        const wrote = event.wrote?.find((file) => file.replaceAll("\\", "/").endsWith(notesFile(run?.topic ?? "")))
        if (run !== undefined && wrote !== undefined) void update(run.id, (one) => ({ ...one, notes: wrote }))
        return
      }
      if (event.kind !== "usage") return
      const run = watching(event.paneId)
      if (run === undefined) return
      context.delete(event.paneId)
      const estimate = live.get(run.id) ?? NO_SPEND
      live.delete(run.id)
      const spent = settleTurn(run.spent, estimate, { costUsd: event.costUsd, tokens: event.spentTokens ?? null }, priceOfAlias(event.modelId ?? run.budget.model))
      void update(run.id, (one) => ({ ...one, spent })).then((fresh) => {
        if (fresh === undefined) return
        if (fresh.phase === "researching") void finish(fresh.id, "done")
        else if (fresh.more) void finishMore(fresh.id, false)
      })
    },
    tick() {
      for (const run of runs()) if (!busy.has(run.id) && (run.phase === "researching" || (run.phase === "building" && run.more))) check(run)
    },
    async choose(id, choice) {
      if (busy.has(id)) return { ok: false, error: "changed" }
      const run = byId(id)
      if (run === undefined) return { ok: false, error: "not_found" }
      if (run.phase !== "asked") return { ok: false, error: "changed" }
      const snapshot = deps.current()
      if (snapshot === null) return { ok: false, error: "failed", text: "Got6 can't see the agents right now." }
      busy.add(id)
      try {
        if (choice === "build") {
          // Marked before the start, so a second tap never starts it twice.
          const marked = await update(id, (one) => ({ ...one, phase: "skipped" }))
          if (marked !== undefined) await startBuilder(marked, null, "skipped")
          const after = byId(id)
          return after?.phase === "failed" ? { ok: false, error: "failed", text: after.error ?? undefined } : { ok: true }
        }
        const launched = await launch(run, snapshot)
        return launched.ok ? { ok: true } : { ok: false, error: "failed", text: launched.error }
      } finally {
        busy.delete(id)
      }
    },
    async stopNow(id) {
      const run = byId(id)
      if (run === undefined) return { ok: false, error: "not_found" }
      if (run.phase === "researching") await finish(id, "stopped")
      else if (run.more) await finishMore(id, true)
      else return { ok: false, error: "changed" }
      return { ok: true }
    },
    async more(id) {
      if (busy.has(id)) return { ok: false, error: "changed" }
      const run = byId(id)
      if (run === undefined) return { ok: false, error: "not_found" }
      if (run.phase !== "building" || run.more || (run.end !== "cap" && run.end !== "time") || run.researcher === null) return { ok: false, error: "changed" }
      const snapshot = deps.current()
      if (snapshot === null) return { ok: false, error: "failed", text: "Got6 can't see the agents right now." }
      const agent = run.researcher
      const here = snapshot.agents.some((one) => one.paneId === agent.paneId && one.name === agent.name)
      busy.add(id)
      try {
        const at = now()
        const next = await update(id, (one) => ({ ...one, more: true, capUsd: Math.round((one.capUsd + MORE_USD) * 100) / 100, clockFrom: at, endedAt: null }))
        if (next === undefined) return { ok: false, error: "not_found" }
        const failed = async (text: string): Promise<ChoiceOutcome> => {
          await update(id, (one) => ({ ...one, more: false, capUsd: run.capUsd, clockFrom: run.clockFrom, endedAt: run.endedAt }))
          return { ok: false, error: "failed", text }
        }
        const extra = capText(MORE_USD, next.budget.model, next.login)
        if (here) {
          const file = next.notes ?? notesFile(next.topic)
          const sent = await deps.sendTask({ agent: agent.paneId, space: null, text: `You have ${extra} more and ${next.budget.minutes} minutes. Go on with the research and update ${file} as you go; the builder already started from it and is told when you end.`, workspaceId: next.spaceId, followUp: true })
          return sent.ok ? { ok: true } : failed(sent.error)
        }
        // Its agent was ended: a fresh quiet one goes on from the notes. Its folder's file is the notes file from now on.
        const text = (next.notes === null ? null : await deps.readNotes(next.notes).catch(() => null)) ?? next.saved
        const task = resumeResearchPrompt(heldInput(next)?.task ?? next.topic, next.topic, next.budget, extra, kept(text))
        const started = await deps.start({ space: next.spaceLabel, task, name: null, kind: next.kind, model: next.budget.model, effort: null, role: "quiet", title: `research ${next.topic}` }, snapshot)
        if (!started.ok || started.started === undefined) return failed(started.ok ? "It may have started; call status." : started.error)
        await update(id, (one) => ({ ...one, researcher: started.started ?? null, notes: null, saved: kept(text) }))
        return { ok: true }
      } finally {
        busy.delete(id)
      }
    },
    async arm(budget) {
      await deps.store.change((data) => ({ ...data, armed: budget }))
      deps.changed?.()
    },
    async setDefault(budget) {
      await deps.store.change((data) => ({ ...data, budget }))
      deps.changed?.()
    },
    views: () =>
      runs().map((run) => ({
        id: run.id,
        topic: run.topic,
        space: run.spaceLabel,
        builder: run.builder?.name ?? builderName(run),
        phase: run.phase,
        end: run.end,
        budget: { ...run.budget, usd: run.capUsd },
        modelLabel: modelLabel(run),
        login: run.login,
        spent: settled(run),
        at: run.at,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        notes: run.notes ?? (run.phase === "researching" || run.more ? notesPath(run) : null),
        more: run.more,
        error: run.error,
      })),
    holds: (paneId) => runs().some((run) => run.researcher?.paneId === paneId && researcherHeld(run)),
    armed: () => deps.store.data().armed,
    budget: () => deps.store.data().budget,
  }
}
