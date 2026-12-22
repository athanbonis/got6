import { checkSettingValue, type SettingValue } from "../../shared/got6Settings.js"
import { isRecord } from "../../shared/guards.js"
import { agentTarget, type NewDoneEntry } from "../../shared/leadDone.js"
import { dispatchName } from "../../shared/jobName.js"
import { LEAD_DEFAULT_NAME, MAX_NAME_ARG } from "../../shared/leadDesk.js"
import { DEFAULT_ROLE, isRole, ROLES, type Role } from "../../shared/roleModels.js"
import { effortLists, effortOption, modelLists, modelOption } from "../engine/adapters.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { LeadStarted } from "./leadDesk.js"
import type { CleanupChoice } from "../worktrees/worktreeDecision.js"
import { MAX_TASK_TEXT, mineText, type SendLimiter, type SendTaskInput } from "./leadTasks.js"
import { clock, freeOrder, keptLines, type FreeFacts } from "./leadFreeSlot.js"
import { keptRefFor } from "../worktrees/keptRef.js"

// Lead desk, rollout step 4: the lead's start_agent and end_agent. A start calls the page's own start route ($new); an end runs
// $end's own steps under the shared guard, after its checks on the same fresh snapshot. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface EndInput {
  paneId: string
  expectName: string | null
  choice: CleanupChoice
}

export type EndOutcome = { ok: true } | { ok: false; status: number; error: string }

// The page's end and rename steps, which spaces/manageRoutes.ts makes, for the lead to run itself.
export interface ManageApi {
  // $end's own steps, for a caller already under the shared guard with a fresh snapshot.
  endAgent: (fresh: EngineSnapshot, input: EndInput) => Promise<EndOutcome>
  // The same rename as the owner's, for a caller under the shared guard that already checked the name.
  renameAgent: (agent: SnapshotAgent, name: string) => Promise<{ ok: true } | { ok: false; error: string }>
}

// The lead never decides what happens to a worktree: ending saves it and removes it (agents marked mine are never ended by the lead).
const RETIRE_CHOICE: CleanupChoice = { remove: true, anyway: false }

// Live agents the lead started, at most, at once: the "leadMaxAgents" setting, read at each call.
export const LEAD_AGENT_CAP_DEFAULT: number = 6

// The cap from a setting value; the default when it is not a whole number in range.
export function leadAgentCap(value: SettingValue | undefined): number {
  const checked = checkSettingValue("leadMaxAgents", value)
  return typeof checked === "number" ? checked : LEAD_AGENT_CAP_DEFAULT
}

export interface StartAgentInput {
  space: string
  task: string
  name: string | null
  kind: string | null
  // A model and effort for this task, as the kind names them; null keeps the agent's own default. Chosen at the start,
  // since switching later starts the run without its prompt cache.
  model?: string | null
  effort?: string | null
  // The role it starts in; the space's model and effort for that role apply when none is named. builder when absent.
  role?: Role
  // The plan step's title: the shown name follows it unless a name was given.
  title?: string | null
  // A kept worktree ref (an agent name or refs/got6/kept/<name>): the worktree starts from that saved state.
  fromKept?: string | null
  // Research first: the task adds a new feature (not a fix, tweak or chore), and a short topic for its notes.
  newFeature?: boolean
  topic?: string
}

type Check<T> = { ok: true; input: T } | { ok: false; error: string }

function shortName(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  if (typeof value !== "string") return undefined
  const text = value.trim()
  return text === "" ? null : text.length > MAX_NAME_ARG ? undefined : text
}

export function checkStartAgentInput(args: unknown): Check<StartAgentInput> {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const space = shortName(args.space)
  if (space === null || space === undefined) return { ok: false, error: "space: the space's name, from status." }
  const task = args.task === undefined || args.task === null ? "" : typeof args.task === "string" ? args.task.trim() : null
  if (task === null || task.length > MAX_TASK_TEXT) return { ok: false, error: `task: its first message, up to ${MAX_TASK_TEXT} characters.` }
  const name = shortName(args.name)
  if (name === undefined) return { ok: false, error: `name: at most ${MAX_NAME_ARG} characters.` }
  const kind = shortName(args.kind)
  if (kind === undefined) return { ok: false, error: "kind: an agent kind, like claude." }
  const model = shortName(args.model)
  if (model === undefined) return { ok: false, error: "model: a model name, like sonnet." }
  const effort = shortName(args.effort)
  if (effort === undefined) return { ok: false, error: "effort: an effort level, like medium." }
  const role = shortName(args.role)
  if (role === undefined || (role !== null && !isRole(role))) return { ok: false, error: `role: one of ${ROLES.join(", ")}.` }
  const title = shortName(args.title)
  if (title === undefined) return { ok: false, error: `title: at most ${MAX_NAME_ARG} characters.` }
  const fromKept = shortName(args.from_kept)
  if (fromKept === undefined) return { ok: false, error: "from_kept: a kept ref, like an agent name from an earlier end." }
  if (args.new_feature !== undefined && typeof args.new_feature !== "boolean") return { ok: false, error: "new_feature: true or false." }
  const topic = shortName(args.topic)
  if (topic === undefined) return { ok: false, error: `topic: at most ${MAX_NAME_ARG} characters.` }
  return { ok: true, input: { space, task, name, kind, model, effort, ...(role === null ? {} : { role: role as Role }), ...(title === null ? {} : { title }), ...(fromKept === null ? {} : { fromKept }), ...(args.new_feature === true ? { newFeature: true } : {}), ...(topic === null ? {} : { topic }) } }
}

// The model and effort asked for, as the kind's own ids; refused with the kind's choices when it doesn't have them.
export function pickRun(kind: string, model: string | null, effort: string | null): { ok: true; model: string | null; effort: string | null } | { ok: false; error: string } {
  const chosenModel = model === null ? null : modelOption(kind, model)
  if (model !== null && chosenModel === null) {
    const list = modelLists()[kind] ?? []
    return { ok: false, error: list.length === 0 ? `${kind} agents take no model choice; leave model out.` : `Model "${model}" isn't one ${kind} has. Models: ${list.map((option) => option.id).join(", ")}.` }
  }
  const chosenEffort = effort === null ? null : effortOption(kind, effort)
  if (effort !== null && chosenEffort === null) {
    const list = effortLists()[kind] ?? []
    return { ok: false, error: list.length === 0 ? `${kind} agents take no effort level; leave effort out.` : `Effort "${effort}" isn't one ${kind} has. Levels: ${list.map((option) => option.id).join(", ")}.` }
  }
  return { ok: true, model: chosenModel?.id ?? null, effort: chosenEffort?.id ?? null }
}

// Still listed, in the same space: pane ids can be reused, so a record is dropped once its pane is gone.
// A start recorded this recently counts toward the cap even before a poll shows it.
const RECENT_START_MS = 2 * 60_000

// The name is the agent's current one from the snapshot (matched by pane), not the name it had at start: a rename shows at once.
export function liveStarted(started: readonly LeadStarted[], snapshot: EngineSnapshot): LeadStarted[] {
  return started.flatMap((entry) => {
    const agent = snapshot.agents.find((candidate) => candidate.paneId === entry.paneId && candidate.workspaceId === entry.workspaceId)
    return agent === undefined ? [] : [{ ...entry, name: agent.name }]
  })
}

// The kind asked for, else the space's newest agent's, else the first that can start here.
export function pickKind(asked: string | null, spaceKinds: readonly string[], startable: readonly string[]): { ok: true; kind: string } | { ok: false; error: string } {
  if (asked !== null) return startable.includes(asked) ? { ok: true, kind: asked } : { ok: false, error: `Kind "${asked}" can't start here. Kinds: ${startable.join(", ") || "none"}.` }
  const kind = [...spaceKinds].reverse().find((candidate) => startable.includes(candidate)) ?? startable[0]
  return kind === undefined ? { ok: false, error: "No agent kind can start here." } : { ok: true, kind }
}

function sharesTab(snapshot: EngineSnapshot, agent: SnapshotAgent): boolean {
  return agent.tabId !== "" && snapshot.agents.some((other) => other.tabId === agent.tabId && other.paneId !== agent.paneId)
}

export function capRefusal(live: readonly LeadStarted[], cap: number): string {
  return `You already have ${cap} agents you started (${live.map((entry) => entry.name).join(", ")}). End one with end_agent, task one with send_task, or put it on Decisions.`
}

const START_ERRORS: Readonly<Record<string, (name: string) => string>> = {
  name_taken: (name) => `An agent named ${name} is already in that space. Give another name.`,
  bad_name: (name) => `"${name}" can't be an agent name: letters, digits, dots, dashes, up to 40.`,
  busy: () => "Got6 is busy. Try again in a moment.",
  not_found: () => "That space is gone. Call status.",
  unsupported_agent: () => "That kind can't start here.",
  no_folder: () => "That space has no folder yet. Put it on Decisions.",
  bad_folder: () => "That space's folder is missing. Put it on Decisions.",
}

const START_ERROR_MORE: Readonly<Record<string, string>> = {
  create_failed: "The engine could not make a tab for it.",
  worktree_failed: "The worktree could not be made (git failed).",
  job_failed: "Its job limits could not be saved.",
  grant_space: "That folder is not this space's own.",
  start_failed: "The engine could not start it.",
}

// The route's reason (the engine's own text, e.g. the agent limit) is shown when it gave one.
export function startErrorText(code: string, name: string, reason?: string): string {
  const known = START_ERRORS[code]
  if (known) return known(name)
  const why = reason !== undefined && reason !== "" ? reason : (START_ERROR_MORE[code] ?? "")
  return `It did not start (${code}${why === "" ? "" : `: ${why}`}). Don't retry at once; tell the owner.`
}

// "claude", or "claude, claude-sonnet-5-5, effort low" when a model or effort was chosen.
function runLabel(kind: string, run: { model: string | null; effort: string | null }): string {
  return [kind, ...(run.model === null ? [] : [run.model]), ...(run.effort === null ? [] : [`effort ${run.effort}`])].join(", ")
}

// The line a fresh agent gets about the agent whose slot it took.
export function handoffPointer(oldName: string, notes: string): string {
  return `${oldName} had this slot before you and left handoff notes at ${notes}. Read them if they help.`
}

export type RouteCall = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body: unknown) => Promise<{ status: number; body: unknown }>

function errorReason(body: unknown): string | undefined {
  return isRecord(body) && typeof body.reason === "string" ? body.reason : undefined
}

function errorCode(body: unknown): string {
  return isRecord(body) && typeof body.error === "string" ? body.error : "unknown"
}

// started: the agent a start made (start_agent only).
export type LeadAgentResult = { ok: true; text: string; started?: { paneId: string; name: string } } | { ok: false; error: string }

export interface LeadAgentsDeps {
  // The most agents the lead may have started at once; read at each call. The default when left out.
  cap?: () => number
  leadPaneId: () => string | null
  deskWorkspaceId: () => string | null
  started: () => readonly LeadStarted[]
  addStarted: (entry: LeadStarted) => Promise<void>
  forgetStarted: (paneIds: readonly string[]) => Promise<void>
  isMine: (agent: SnapshotAgent) => boolean
  isIdle: (agent: SnapshotAgent) => boolean
  limiter: SendLimiter
  startable: () => readonly string[]
  // Where the space's preset runs the role; a start that names no kind goes there when that kind can start. null: no kind set.
  presetPlace?: (spaceId: string, role: Role) => { kind: string; provider: string | null } | null
  // The page's own start route, which takes the shared guard itself.
  route: RouteCall
  // The shared guard with a fresh snapshot, and $end's own steps run inside it.
  run: RunFresh
  endAgent: ManageApi["endAgent"]
  // A refusal when the lead is paused or replaced; null when it may act.
  active: () => string | null
  find: (snapshot: EngineSnapshot, target: { agent: string; space: string | null }) => { ok: true; agent: SnapshotAgent; space: string } | { ok: false; error: string }
  // Repos being cloned into a space right now; a start waits for them.
  cloning?: (spaceId: string) => readonly string[]
  // The task as the first message, through send_task's rules.
  sendTask?: (input: SendTaskInput) => Promise<LeadAgentResult>
  note: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  now: () => number
  // The Done feed; awaited in the same step as the start or end.
  done?: (entry: NewDoneEntry) => Promise<void>
  // For freeing a slot at the cap; without it, start_agent refuses at the cap.
  // What keeps an agent for the owner or the lead, and when its last message was (ms).
  waitFacts?: (agent: SnapshotAgent) => { needsOwner: string | null; card: boolean; queued: boolean; lastAt: number | null }
  // It finished its last task: it may be freed at once, without the idle wait.
  finished?: (agent: SnapshotAgent) => boolean
  // Where the ended agent's handoff notes are, or null when it left none; a fresh agent that takes its slot is told.
  // A research agent whose notes the builder does not have yet: never ended by the lead or to free a slot.
  researching?: (paneId: string) => boolean
  handoffNotes?: (agent: { paneId: string; name: string }) => Promise<string | null>
}

export interface LeadAgents {
  start(input: StartAgentInput, snapshot: EngineSnapshot): Promise<LeadAgentResult>
  end(target: { agent: string; space: string | null }): Promise<LeadAgentResult>
  // Drops records whose agent is gone.
  prune(snapshot: EngineSnapshot): Promise<void>
  // Pane ids of agents the lead started that a start at the cap would end now; empty below the cap or without waitFacts.
  freeable(snapshot: EngineSnapshot): Promise<ReadonlySet<string>>
}

// One for all the lead's runs, so a second start can't slip past the cap while the first is under way.
export function createLeadAgents(deps: LeadAgentsDeps): LeadAgents {
  let starting = 0
  const capNow = (): number => deps.cap?.() ?? LEAD_AGENT_CAP_DEFAULT
  const leadName = (snapshot: EngineSnapshot): string => snapshot.agents.find((agent) => agent.paneId === deps.leadPaneId())?.name ?? LEAD_DEFAULT_NAME
  const deskNote = async (snapshot: EngineSnapshot, text: string): Promise<void> => {
    const desk = deps.deskWorkspaceId()
    if (desk !== null) await deps.note({ workspaceId: desk, paneId: deps.leadPaneId() ?? "", name: leadName(snapshot) }, text).catch(() => undefined)
  }

  const start = async (input: StartAgentInput, snapshot: EngineSnapshot): Promise<LeadAgentResult> => {
    const wanted = input.space.toLowerCase()
    const space = snapshot.spaces.find((candidate) => candidate.id !== deps.deskWorkspaceId() && candidate.label.toLowerCase() === wanted)
    if (!space) return { ok: false, error: `No space "${input.space}". Call status for the names.` }
    const cloning = deps.cloning?.(space.id) ?? []
    if (cloning.length > 0) return { ok: false, error: `${space.label} is still cloning ${cloning.join(", ")}. Try again when the clone is done (status shows it).` }
    let live = liveStarted(deps.started(), snapshot)
    // Just started but not in this snapshot yet: still counts, so the cap can't be passed between polls.
    const fresh = deps.started().filter((entry) => !live.some((seen) => seen.paneId === entry.paneId && seen.workspaceId === entry.workspaceId) && deps.now() - Date.parse(entry.at) < RECENT_START_MS).length
    let freedLine = ""
    let freedAgent: { paneId: string; name: string } | null = null
    const cap = capNow()
    if (live.length + fresh + starting >= cap) {
      const freed = await freeSlot()
      if (!freed.ok) return { ok: false, error: `${capRefusal(live, cap)}${freed.kept === "" ? "" : ` None could be freed:\n${freed.kept}`}` }
      freedLine = `${freed.line} `
      freedAgent = freed.agent
      live = liveStarted(deps.started(), snapshot)
      if (live.length + fresh + starting >= cap) return { ok: false, error: `${freed.line} ${capRefusal(live, cap)}` }
    }
    const limit = deps.limiter.check("")
    if (!limit.ok) return limit
    const inSpace = snapshot.agents.filter((agent) => agent.workspaceId === space.id)
    const preset = input.kind === null ? (deps.presetPlace?.(space.id, input.role ?? DEFAULT_ROLE) ?? null) : null
    const fromPreset = preset !== null && deps.startable().includes(preset.kind) ? preset : null
    const kind = pickKind(fromPreset?.kind ?? input.kind, inSpace.map((agent) => agent.agentType), deps.startable())
    if (!kind.ok) return kind
    const run = pickRun(kind.kind, input.model ?? null, input.effort ?? null)
    if (!run.ok) return run
    // Only what was asked for: the start route keeps the kind's defaults (or the preset's) otherwise.
    const runBody = { ...(fromPreset?.provider ? { provider: fromPreset.provider } : {}), ...(input.fromKept === undefined || input.fromKept === null ? {} : { fromKept: input.fromKept }), ...(input.role === undefined ? {} : { role: input.role }), ...(run.model === null ? {} : { model: run.model }), ...(run.effort === null ? {} : { effort: run.effort }) }
    // A name given stays; else the shown name follows the plan step's title, then the task.
    const nameFrom = input.title ?? input.task
    const name = input.name ?? dispatchName(nameFrom === "" ? "job" : nameFrom, inSpace.map((agent) => agent.name))
    const url = `/api/spaces/${encodeURIComponent(space.id)}/agents`
    // Counted until it is recorded as started, so a second start can't slip in between.
    starting++
    let paneId: string | null
    try {
      let made = await deps.route("POST", url, { name, kind: kind.kind, worktree: true, ...runBody })
      // No repo there: it starts in the space's folder, as $new would.
      const code = errorCode(made.body)
      if (made.status !== 201 && (code === "not_a_repo" || code === "no_worktree_support")) made = await deps.route("POST", url, { name, kind: kind.kind, worktree: false, ...runBody })
      if (made.status !== 201) return { ok: false, error: startErrorText(errorCode(made.body), name, errorReason(made.body)) }
      paneId = isRecord(made.body) && typeof made.body.paneId === "string" ? made.body.paneId : null
      if (paneId === null) return { ok: false, error: "It may have started; call status before trying again." }
      await deps.addStarted({ paneId, workspaceId: space.id, name, at: new Date(deps.now()).toISOString() }).catch(() => undefined)
      await deps.done?.({ tool: "start_agent", targets: [agentTarget({ paneId, name, workspaceId: space.id })], summary: `Started ${name} in ${space.label} (${runLabel(kind.kind, run)})${input.task === "" ? "" : `: ${input.task}`}`, result: "started", undo: `end_agent ${name}` })
    } finally {
      starting--
    }
    deps.limiter.record(paneId)
    await deskNote(snapshot, `Started ${name} in ${space.label}.`)
    await deps.note({ workspaceId: space.id, paneId, name }, `${leadName(snapshot)} (lead) started ${name}.`).catch(() => undefined)
    const head = `${freedLine}Started ${name} [${paneId}] in ${space.label} (${runLabel(kind.kind, run)}). ${live.length + 1} of ${cap} agents you started.`
    const started = { paneId, name }
    if (input.task === "") return { ok: true, text: `${head} Give it a task with send_task.`, started }
    if (!deps.sendTask) return { ok: true, text: `${head} The task was not sent; sending is not available here.`, started }
    // A fresh agent that takes a freed one's slot is pointed to that agent's handoff notes in its first message.
    const notes = freedAgent === null ? null : await deps.handoffNotes?.(freedAgent).catch(() => null)
    const first = freedAgent === null || notes === null || notes === undefined ? input.task : `${input.task}\n\n${handoffPointer(freedAgent.name, notes)}`
    const sent = await deps.sendTask({ agent: paneId, space: null, text: first })
    return { ok: true, text: sent.ok ? `${head} ${sent.text}` : `${head} The task was not sent: ${sent.error}`, started }
  }

  // Why the lead may not end it (the tab, "mine", busy), or null. On the same fresh snapshot as the end.
  const endRefusal = (fresh: EngineSnapshot, agent: SnapshotAgent): string | null => {
    if (agent.paneId === deps.leadPaneId()) return "That is you."
    // Ending closes the whole tab, so another pane in it (split in by the owner) must not go with it.
    if (sharesTab(fresh, agent)) return `${agent.name} shares its tab with another agent, so ending it would close that one too. Put it on Decisions.`
    // Any idle agent the owner didn't mark "mine", whoever started it.
    if (deps.isMine(agent)) return mineText(agent.name)
    if (deps.researching?.(agent.paneId) === true) return `${agent.name} is researching for a builder that doesn't have its notes yet. Not ended.`
    if (!deps.isIdle(agent)) return `${agent.name} is working or waiting for the owner. Not ended; try after its reply.`
    return null
  }

  // $end's own steps and the records after; a worktree is saved to refs/got6/kept/<name> and removed, a failed save keeps it with a note in its space.
  const endNow = async (fresh: EngineSnapshot, agent: SnapshotAgent, space: string, why: string | null): Promise<LeadAgentResult> => {
    const ended = await deps.endAgent(fresh, { paneId: agent.paneId, expectName: agent.name, choice: RETIRE_CHOICE })
    if (!ended.ok && ended.status === 404) {
      await deps.forgetStarted([agent.paneId]).catch(() => undefined)
      return { ok: false, error: `${agent.name} is already gone.` }
    }
    if (!ended.ok) return { ok: false, error: `${agent.name} was not ended (${ended.error}). Tell the owner.` }
    await deps.forgetStarted([agent.paneId]).catch(() => undefined)
    deps.limiter.record(agent.paneId)
    const summary = why === null ? `Ended ${agent.name} in ${space}.` : `Ended ${agent.name} in ${space} to free a slot: ${why}.`
    await deps.done?.({ tool: "end_agent", targets: [agentTarget(agent)], summary, result: "ended" })
    await deskNote(fresh, why === null ? `Ended ${agent.name} in ${space}.` : `Ended ${agent.name} in ${space} to free a slot (${why}).`)
    return { ok: true, text: `Ended ${agent.name} in ${space}. Its worktree state is saved to ${keptRefFor(agent.name)} (or -2, -3... if taken) and the folder removed; the branch stays. Only a failed save keeps the folder, and its space says so. Start from it with start_agent from_kept.` }
  }

  // Every check and the end itself on one fresh snapshot under the shared guard, so a "mine" mark or a new turn is never missed.
  const endOn = async (fresh: EngineSnapshot, target: { agent: string; space: string | null }): Promise<LeadAgentResult> => {
    const inactive = deps.active()
    if (inactive !== null) return { ok: false, error: inactive }
    const found = deps.find(fresh, target)
    if (!found.ok) return found
    const { agent, space } = found
    const refused = endRefusal(fresh, agent)
    if (refused !== null) return { ok: false, error: refused }
    const limit = deps.limiter.check(agent.paneId)
    if (!limit.ok) return limit
    return endNow(fresh, agent, space, null)
  }

  type Facts = FreeFacts & { agent: SnapshotAgent }
  // The live agents the lead started, with what keeps each; null without waitFacts and workLeft.
  const factsOn = (snapshot: EngineSnapshot): Facts[] | null => {
    const waitFacts = deps.waitFacts
    if (!waitFacts) return null
    const facts: Facts[] = []
    for (const entry of liveStarted(deps.started(), snapshot)) {
      const agent = snapshot.agents.find((candidate) => candidate.paneId === entry.paneId)
      if (!agent || agent.paneId === deps.leadPaneId()) continue
      const wait = waitFacts(agent)
      const startedAt = Date.parse(entry.at)
      const known = [wait.lastAt, Number.isFinite(startedAt) ? startedAt : null].filter((at): at is number => at !== null)
      facts.push({ agent, name: agent.name, mine: deps.isMine(agent), sharesTab: sharesTab(snapshot, agent), idle: deps.isIdle(agent), finished: deps.finished?.(agent) === true, researching: deps.researching?.(agent.paneId) === true, needsOwner: wait.needsOwner, card: wait.card, queued: wait.queued, idleSince: known.length === 0 ? null : Math.max(...known) })
    }
    return facts
  }

  // The most idle agent the lead started that is safe to end, ended under the shared guard; else why each was kept.
  type Freed = { ok: true; line: string; agent: { paneId: string; name: string } } | { ok: false; kept: string }
  const freeOn = async (fresh: EngineSnapshot): Promise<Freed> => {
    if (deps.active() !== null) return { ok: false, kept: "" }
    const all = factsOn(fresh)
    if (all === null) return { ok: false, kept: "" }
    const { candidates, kept } = freeOrder(all, deps.now())
    for (const facts of candidates) {
      if (!deps.limiter.check(facts.agent.paneId).ok) {
        kept.push({ facts, reason: "sent to too often just now" })
        continue
      }
      const space = fresh.spaces.find((candidate) => candidate.id === facts.agent.workspaceId)?.label ?? ""
      const why = facts.finished === true ? "finished its task" : `idle since ${clock(facts.idleSince ?? 0)}`
      const ended = await endNow(fresh, facts.agent, space, why)
      if (ended.ok) return { ok: true, line: `Ended ${facts.agent.name} in ${space} to free a slot (${why}).`, agent: { paneId: facts.agent.paneId, name: facts.agent.name } }
      kept.push({ facts, reason: ended.error })
    }
    return { ok: false, kept: keptLines(kept) }
  }

  const freeSlot = async (): Promise<Freed> => {
    const ran = await deps.run(freeOn)
    return ran.ok ? ran.value : { ok: false, kept: "" }
  }

  const end = async (target: { agent: string; space: string | null }): Promise<LeadAgentResult> => {
    const ran = await deps.run((fresh) => endOn(fresh, target))
    return ran.ok ? ran.value : { ok: false, error: ran.error === "busy" ? "Got6 is busy. Try again in a moment." : "Got6 can't see the agents right now. Try again in a minute." }
  }

  return {
    start,
    end,
    prune: async (snapshot) => {
      const all = deps.started()
      const live = liveStarted(all, snapshot)
      if (live.length !== all.length) await deps.forgetStarted(all.filter((entry) => !live.includes(entry)).map((entry) => entry.paneId)).catch(() => undefined)
    },
    // Read-only, for status: the same checks without the guard, so it may differ from what a start finds a moment later.
    freeable: async (snapshot) => {
      const free = new Set<string>()
      if (liveStarted(deps.started(), snapshot).length < capNow()) return free
      const all = factsOn(snapshot)
      if (all === null) return free
      for (const facts of freeOrder(all, deps.now()).candidates) free.add(facts.agent.paneId)
      return free
    },
  }
}
