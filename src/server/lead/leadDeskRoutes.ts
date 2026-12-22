import type { Role } from "../../shared/roleModels.js"
import type { RestartOutcome } from "../updates/selfUpdate.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { createTurnSpaces } from "./leadTurnSpaces.js"
import { createTurnChecks } from "./turnChecks.js"
import path from "node:path"
import { failedCheck, type RecordCheck } from "../../shared/recordCheck.js"
import { recordBlock, searchRecord, TOOL_MS, type RecordDeps } from "./recordSearch.js"
import { notebookFileName } from "../handover/notebooks.js"
import { checkAgentName } from "../../shared/agentName.js"
import type { AvatarChoice } from "../../shared/avatars.js"
import type { Got6Tag } from "../../shared/got6Notes.js"
import { withoutReplyTemplate } from "../../shared/replyTemplate.js"
import { isLeadReactionEmoji, isRecord } from "../../shared/guards.js"
import { leadReactTarget } from "../../shared/leadReact.js"
import { QUIET_MARKER } from "../../shared/quietReply.js"
import { answerNoteText, discussedCard, answerText, answerWords, chosenText, cleanAnswerText, dismissText, leadQuestionLine, MAX_ANSWER_TEXT, LEAD_DEFAULT_NAME, LEAD_SPACE_LABEL, ASKS_PER_AGENT, MAX_JOB_TEXT, MAX_OPEN_PER_AGENT, sortDecisions, tellsRaiser, toLeadText, waitsForLead, type Decision, type DecisionClosed, type DecisionDelivery, type HeldJob, type LeadDeskView } from "../../shared/leadDesk.js"
import { LEAD_REACTION_EMOJIS, type LeadReactionEmoji, type Message, type Note, type NoteHandover, type NoteJob } from "../../shared/types.js"
import type { Engine, EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { createSpaceFolder } from "../spaces/folderSpaces.js"
import { busyBody, type OneAtATime, type RunFresh, type WithFreshSnapshot } from "../engine/freshGuard.js"
import type { CloseDecision, LeadDesk } from "./leadDesk.js"
import type { LeadDone } from "./leadDone.js"
import { agentTarget, cardTargets, type DoneEntry, type DoneTarget, type NewDoneEntry } from "../../shared/leadDone.js"
import { attachRepoTool } from "../agentTools/attachRepoTool.js"
import { agentCard, askOwnerTool, createAskLimiter, questionCardChanges } from "../agentTools/agentCards.js"
import { fromLead } from "../core/leadHeader.js"
import { isLeadCard, phoneMayPick } from "../../shared/phone.js"
import { applyCardAction, type CardActionSetters } from "../spaces/cardActionApply.js"
import { cardActionLabel, type CardAction } from "../../shared/cardActions.js"
import { createAnswerDelivery, fateDelivery, type AnswerDelivery } from "./leadAnswers.js"
import { isOpenSet, leadSetText, type CardSet, type SetRecipient } from "../../shared/cardSets.js"
import { agentState, askingPanes } from "../../shared/agentState.js"
import type { LeadPlans } from "./leadPlans.js"
import { isPlanAction, planActionLine, planGateLine } from "./planActions.js"
import { createLeadQueue, withLeadQueued, type QueuedTask, type LeadQueueStore } from "./leadQueue.js"
import { createLeadSender, type LeadSender } from "./leadSend.js"
import { taskFinished } from "./unfinishedTasks.js"
import { createLeadWake, type WakeState } from "./leadWake.js"
import { createLeadReminder, toneReminder } from "./leadReminder.js"
import { createToneWatch } from "./leadTone.js"
import { createReplyTraffic, type ReplyTrafficCounts } from "./replyTraffic.js"
import { agentAsks, createStallWatch, leadNoticeText } from "../agentTools/stallWatch.js"
import { createLeadAgents, type RouteCall, type ManageApi } from "./leadAgents.js"
import { createLeadResearch, type LeadResearch, type LeadResearchDeps } from "./leadResearch.js"
import { waitFacts } from "./leadFreeSlot.js"
import { deliverHeldJob, removeHeldJob, type JobDelivery, type RemoveHeld } from "./leadJobs.js"
import { createSendLimiter, SENDS_PER_LEAD, type SendLimiter } from "./leadTasks.js"
import { statusMemories, type StatusMemory } from "./statusDigest.js"
import { findAgent, leadIntroText, leadMcpTools, leadStatusText, PAUSED_TEXT, type AgentInfo, type LeadToolDeps, type SpaceInfo } from "./leadTools.js"
import { LEAD_FOLLOW_UP_TOOL, LEAD_SCHEDULE_TOOL, LEAD_SCHEDULED_JOBS_TOOL } from "../engine/toolNames.js"
import { scheduledJobs, type ScheduledJobsApi } from "./leadScheduledJobs.js"
import { followUpLine, LEAD_PAUSED_REASON, type FollowAgent, type FollowUp, type FollowUpInput, type LeadNotice } from "../../shared/followUp.js"
import { describeSchedule, type Job } from "../../shared/schedule.js"
import type { CustomThemes } from "../settings/customThemes.js"
import { createNoteLimiter, noteStyle, type StyleNotes } from "../settings/styleNotes.js"
import { setOwnerProfile, type OwnerProfileStore } from "../settings/ownerProfileStore.js"
import { ownerProfileLines } from "../../shared/ownerProfile.js"
import { leadListFilesTool, leadSearchFilesTool } from "./leadFindFiles.js"
import { leadReadFileTool } from "./leadReadFile.js"
import type { Standing } from "./repoStanding.js"
import { createCommandSlot, leadRunCommandTool, type RunCommandDeps } from "./leadRunCommand.js"
import type { SearchRunner } from "./searchRunner.js"
import { leadWebSearchTool, type WebSearchDeps } from "./leadWebSearch.js"
import { leadWriteNote, type LeadNoteDeps } from "./leadNotes.js"
import { draftTheme } from "../settings/themeDraft.js"
import { createLeadSettings, type AgentSettingsNow } from "./leadSettings.js"
import { createLeadSpaces, type AttachedRepo, type LeadSpacesDeps } from "./leadSpaces.js"
import type { BugReports } from "../core/bugReport.js"
import type { CloneApprovals } from "../repos/repoTrust.js"
import { createStructural, createStructuralLimiter } from "./leadStructural.js"
import type { SpaceAbout } from "../../shared/spaceAbout.js"
import type { SpaceGroup } from "../../shared/spaceGroups.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { leadNotesFolder, newLeadId } from "./leadMemory.js"
import type { LeadResolved, ProviderId } from "../settings/leadEngine.js"
import { stringParam } from "../core/requestParams.js"
import type { SendOutcome, StartContext } from "../engine/sendPath.js"

// Lead desk: the desk space, its lead, the lead's tools and the Decisions list. Always there; the desk and the lead
// are made, and the lead started, only when the owner first opens the desk.

type SnapshotAgent = EngineSnapshot["agents"][number]

export const LEAD_AVATAR: AvatarChoice = "star"

export interface LeadDeskRuntimeDeps {
  // A held lead (no shell of its own) gets read_file, list_files and search_files: the folders it may read, and which agent kinds are held.
  fileReads?: { roots: () => readonly string[]; held: (kind: string) => boolean }
  // A held lead also gets run_command, in the same folders: what runs it, and the owner's card. mode: the lead's permission
  // mode for the space it sits in (Settings' lead mode, or the space's if that is stricter); a command that surely only reads has no card.
  runCommands?: Pick<RunCommandDeps, "runner" | "program" | "env" | "secrets"> & { mode: (space: EngineSpace | null) => unknown; standing: (top: string) => Promise<Standing | null> } & { ask: (paneId: string, ask: Parameters<RunCommandDeps["ask"]>[0], options: Parameters<RunCommandDeps["ask"]>[1]) => ReturnType<RunCommandDeps["ask"]> }
  // A held lead also gets web_search, when its kind can search this way: what runs it, the lead's model arguments and the
  // owner's card. Its own start shows it the tool only in the modes that need it (heldLeadToolNames).
  webSearches?: { runner: SearchRunner; args: (agent: SnapshotAgent) => readonly string[]; accountFolder: (paneId: string) => string | null | undefined; secrets: () => readonly string[]; ask: (paneId: string, ask: Parameters<WebSearchDeps["ask"]>[0], options: Parameters<WebSearchDeps["ask"]>[1]) => ReturnType<WebSearchDeps["ask"]> }
  // New spending heads-ups for the lead from this snapshot; each is given once.
  spendingNotices?: (snapshot: EngineSnapshot) => string[]
  // The owner's character mode now; a change is told once to a running lead.
  leadMode?: () => unknown
  desk: LeadDesk
  current: () => EngineSnapshot | null
  messages: () => readonly Message[]
  // For read_conversation: chat notes, and Got6's own secrets to hide.
  notes?: () => readonly Note[]
  secrets?: () => readonly string[]
  // Replies the owner gave a ✅.
  acknowledged: () => ReadonlySet<string>
  // The lead's reaction on the owner's message; false when that emoji is already there. Without it, no react tool.
  addLeadReaction?: (messageId: string, emoji: LeadReactionEmoji) => Promise<boolean>
  // Allow / Deny cards waiting, with their pane.
  pending: () => readonly { paneId: string }[]
  // A quiet line in a space's chat.
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover, job?: NoteJob) => Promise<void>
  // A line for one of the lead's own actions (sent, queued, started, ended, changed): kept and marked, so the Lead chat
  // leaves it out. addNote when left out.
  leadNote?: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  // For send_task and ask_review; without them those tools refuse.
  sends?: {
    run: RunFresh
    isMine: (agent: SnapshotAgent) => boolean
    // Not in a turn and no helpers running: end_agent waits for this.
    isIdle: (agent: SnapshotAgent) => boolean
    // Not in a turn: sends, queued deliveries and nudges go then, helpers or not. isIdle when left out.
    takesMessage?: (agent: SnapshotAgent) => boolean
    // Takes a lead message now, also mid-turn when its kind queues typed input itself; never on an Allow / Deny.
    // takesMessage when left out.
    leadTakes?: (agent: SnapshotAgent) => boolean
    // Helpers or background jobs still run for the agent.
    background?: (agent: SnapshotAgent) => boolean
    permissionModeOf: (agent: SnapshotAgent, space: EngineSpace) => string
    leadMessagesIn: (space: EngineSpace) => boolean
    send: (agent: SnapshotAgent, text: string, leadName: string) => Promise<SendOutcome>
    workFolder: (agent: SnapshotAgent) => Promise<string>
    // The normal send path to the lead itself, for its nudges.
    wake: (lead: SnapshotAgent, text: string, tag: Got6Tag) => Promise<SendOutcome>
    // The normal send path, as the owner's own message to any agent: a card's answer.
    owner?: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
    // The stall watchdog's nudge: as owner, but not counted as a prompt from the owner.
    watchdog?: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
    now?: () => number
  }
  // For start_agent and end_agent: the page's own start and end routes, and the kinds that can start here.
  // $end's own steps; read when called, as the manage routes are registered after this.
  // handoffNotes: where an ended agent's notebook is, for the fresh agent that takes its slot.
  agents?: { cap?: () => number; route: RouteCall; startable: () => readonly string[]; presetPlace?: (spaceId: string, role: Role) => { kind: string; provider: string | null } | null; endAgent: () => ManageApi["endAgent"]; handoffNotes?: (agent: { paneId: string; name: string }) => Promise<string | null> }
  // For the space and group tools: the sidebar groups and a space's About. Without it (or agents) those tools refuse.
  // clones: the owner's one-time card permissions to clone a GitHub repo; without it the lead clones nothing.
  spaces?: { groups: (snapshot: EngineSnapshot) => readonly SpaceGroup[]; about: (space: EngineSpace) => SpaceAbout; attached: (workspaceId: string) => readonly AttachedRepo[]; clones?: Pick<CloneApprovals, "allowed" | "take">; deletes?: Pick<CloneApprovals, "allowed" | "take" | "allow">; repoSpace?: LeadSpacesDeps["repoSpace"]; background?: Omit<NonNullable<LeadSpacesDeps["background"]>, "notice">; accounts?: LeadSpacesDeps["accounts"] }
  // For agent_setting: an agent's model, effort and delegate now. Without it (or agents) agent_setting and acknowledge refuse.
  settingsOf?: (agent: SnapshotAgent) => AgentSettingsNow
  // Topic, PRs and context % in status.
  status?: { spaceInfo: (space: EngineSpace) => SpaceInfo; prepare?: (snapshot: EngineSnapshot) => Promise<void>; agentInfo: (agent: SnapshotAgent) => AgentInfo; connectors?: () => string; accounts?: () => string }
  // The bug-report drafts: the lead's draft_bug_report tool and its file_bug card; without it the tool refuses.
  bugReports?: Pick<BugReports, "draft" | "draftOf">
  // The lead's schedule_job tool: makes the job (by the lead); without it the tool is not offered.
  // manage: the lead's scheduled_jobs tool (its own jobs and follow-ups); without it that tool is not offered.
  schedule?: { create: (raw: unknown) => { ok: true; job: Job } | { ok: false; error: string }; jobs?: () => readonly Job[]; manage?: ScheduledJobsApi }
  // The lead's restart_got6 tool: restart when idle, not waiting for this lead's own turn; without it the tool is not offered.
  restart?: (paneId: string, force: boolean) => Promise<RestartOutcome>
  // The lead's follow_up_job tool: saves the follow-up; without it the tool is not offered.
  followUp?: { create: (input: FollowUpInput) => { ok: true; followUp: FollowUp } | { ok: false; error: string } }
  // The lead's plans per space (set_plan); without it the tool is not offered.
  plans?: Pick<LeadPlans, "set" | "gates" | "takeGates">
  // The agent's running helpers, as the page shows them; they count as its work.
  helpersOf?: (agent: SnapshotAgent) => readonly unknown[]
  // The lead's make_theme tool: saves a draft theme; without it the tool is not offered.
  themes?: CustomThemes
  // The lead's note_style tool and the style notes in its role text; without it neither is used.
  styleNotes?: StyleNotes
  // The lead's set_owner_profile tool and the profile lines in its role text; without it neither is used.
  ownerProfile?: OwnerProfileStore
  // The lead's write_note tool: the Settings switch and a space's plain folder; without it the tool is not offered.
  spaceNotes?: Pick<LeadNoteDeps, "on" | "plainHome">
  // The lead's search_record tool and the automatic lookup: what to read. dataDir holds the lead's notebook and memory.
  record?: Omit<RecordDeps, "notebookFile" | "memoryFile" | "deskId"> & { dataDir: string }
  // Agents whose runs have Got6's tools ask with ask_owner; for the rest an open question in a reply becomes a card.
  // Without it, no question cards are made.
  hasTools?: (agent: SnapshotAgent) => boolean
  // The Done feed (lead-done.jsonl); without it nothing is logged.
  done?: LeadDone
  // The wake's held state kept on disk; without it a restart forgets it.
  wakeState?: { initial: WakeState | null; save: (state: WakeState) => void }
  // Agents Got6 tells to continue after a stop (restart/cutOff.ts); the restart note leaves them out.
  cutOff?: () => ReadonlySet<string>
  // Steps not done on an agent's own list, for the stall watchdog; without it (or sends) no agent is nudged.
  openSteps?: (agent: SnapshotAgent) => number | null
  // The agent waits on a background job it started itself; the stall watchdog leaves it alone then.
  waitingOnJob?: (agent: SnapshotAgent) => boolean
  // The agent stopped at its usage limit and has not gone on since; the stall watchdog leaves it alone then.
  atLimit?: (paneId: string) => boolean
  // The lead's held messages kept on disk; without it a restart forgets them.
  queueStore?: LeadQueueStore
  // Research first before a new feature's builder (leadResearch.ts); without it (or agents) start_agent starts straight away.
  research?: Omit<LeadResearchDeps, "start" | "sendTask" | "current">
}

export interface LeadDeskRuntime {
  // The lead's role text for its first message; null for any other agent.
  // onProvider: the lead's current session runs on an API provider (a handover may have moved it), so its connectors line differs.
  introOf(paneId: string, onProvider?: boolean): string | null
  setIntro(paneId: string, text: ((onProvider: boolean) => string) | null): void
  // The mode for a lead that starts now (its role text carries it).
  modeForStart(): string
  // The owner's style notes for a lead that starts now; "" when there are none.
  styleNotesForStart(): Promise<string>
  // The owner profile as the lead's lines, at a start; "" when empty or not kept.
  profileForStart(): string
  // The mode reminder for a lead that resumed, once per Got6 run; null for any other agent or once given.
  takeReminder(paneId: string): string | null
  // The spaces this pane's tool calls touched since its last reply; empties them. For the chips on the reply.
  takeSpaces(paneId: string): string[]
  // The automatic lookup for an owner message to the lead: the Record: block (empty when none) and what ran. Never throws.
  // null when there is no lookup here. addCheck keeps a check for the turn's reply; takeChecks gives them merged and empties them.
  lookup(paneId: string, words: string): Promise<{ block: string; check: RecordCheck } | null>
  addCheck(paneId: string, check: RecordCheck): void
  takeChecks(paneId: string): RecordCheck | null
  giveBackReminder(paneId: string): void
  isLead(paneId: string): boolean
  // read_reply's digest reads and re-fetches so far.
  replyTraffic(): ReplyTrafficCounts
  // Only the lead's run gets its tools.
  toolsFor(paneId: string): McpTool[]
  // The status text for a restarted lead's first message, marked with the time; it is also the baseline of the next
  // session's first status call. from: the session that ended. null when off, paused or the agents can't be seen.
  restartStatus(paneId: string, from: string | null): Promise<string | null>
  // Every other agent's run gets ask_owner.
  agentToolsFor(paneId: string): McpTool[]
  // A card on the owner's list for an agent (a decision artifact's buttons answer it); the same checks as ask_owner's.
  raiseAgentCard(paneId: string, card: { title: string; options: string[]; why: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }>
  view(): LeadDeskView
  // Each poll: sends queued messages to agents now idle, and nudges an idle lead when agents it tasked replied.
  check(snapshot: EngineSnapshot): Promise<void>
  // A line for the lead's next nudge; dropped while paused.
  notice(text: string): void
  // A follow-up's message to an agent, through send_task's path (held when the agent can't take it now).
  followUpSend(to: FollowAgent, text: string): Promise<{ ok: true } | { ok: false; reason: string }>
  // The lead's message waiting for this agent, shown in its chat until sent.
  queuedFor(paneId: string): QueuedTask | null
  // All held for this agent, oldest first.
  queuedAll(paneId: string): QueuedTask[]
  // Something waits for this agent that goes by itself once it is free: a lead message, an answer, a job.
  heldFor(paneId: string): boolean
  // Sends the oldest held job to the lead now, if it is there, idle and not paused.
  deliverJobs(): Promise<JobDelivery>
  // The owner takes a held job back, unless it is being sent right now.
  removeHeld(id: string): Promise<RemoveHeld>
  // The owner's answers to the agents cards name; null without the send path.
  answers: AnswerDelivery | null
  // The owner resumed the lead: the send count starts again.
  resumed(): void
  // Research first; null without its deps or start_agent.
  research: LeadResearch | null
  // One line in the Done feed; never throws.
  record(entry: NewDoneEntry): Promise<void>
  // The Done feed, newest first.
  done(): DoneEntry[]
  // The owner's message to the lead went (or waits for it): an open card it is about ("Other…") closes as sent to the lead.
  discussed(text: string): Promise<void>
}

export function createLeadDeskRuntime(deps: LeadDeskRuntimeDeps): LeadDeskRuntime {
  const { desk } = deps
  const turnSpaces = createTurnSpaces()
  const turnChecks = createTurnChecks()
  const recordDeps = (paneId: string): RecordDeps | null => {
    const record = deps.record
    if (!record) return null
    const { dataDir, ...rest } = record
    const personId = desk.data().personId
    const notes = personId === null ? null : leadNotesFolder(dataDir, personId)
    return { ...rest, notebookFile: () => path.join(dataDir, "notebooks", notebookFileName(paneId)), memoryFile: () => (notes === null ? null : path.join(notes, "memory.md")), deskId: () => desk.data().workspaceId }
  }
  const leadNote = deps.leadNote ?? deps.addNote
  const record = async (entry: NewDoneEntry): Promise<void> => {
    await deps.done?.record(entry).catch(() => undefined)
  }
  // read_reply's digest reads and full-text re-fetches, since the app started.
  const replyTraffic = createReplyTraffic()
  const intros = new Map<string, (onProvider: boolean) => string>()
  const tone = createToneWatch(deps.leadMode?.())
  // A resumed lead has no role text; its next message carries the mode. The style notes are kept here as the send path cannot wait.
  let notesNow = ""
  let notesAt = 0
  // At most every 10 seconds.
  const readNotes = async (): Promise<void> => {
    const at = Date.now()
    if (at - notesAt < 10_000) return
    notesAt = at
    notesNow =(await deps.styleNotes?.read().catch(() => "")) ?? ""
  }
  void readNotes()
  const reminder = createLeadReminder(() => toneReminder(deps.leadMode?.(), notesNow))
  const isLead = (paneId: string): boolean => desk.data().paneId === paneId
  // Whether an agent of the space is at work or waits on the owner, by the project panel's own rule.
  const busyIn = (snapshot: EngineSnapshot | null, workspaceId: string) => (paneId: string): boolean => {
    const agent = snapshot?.agents.find((one) => one.paneId === paneId && one.workspaceId === workspaceId)
    if (!agent) return false
    const asking = askingPanes(deps.pending(), desk.data().decisions)
    return agentState({ status: agent.status, subagents: deps.helpersOf?.(agent) ?? [], leadQueued: withLeadQueued(agent, queue.get(paneId)).leadQueued }, asking.has(paneId)) !== "idle"
  }
  const sends = deps.sends
  // One count for the lead across its runs, kept in memory. Its runaway guard pauses the lead and puts a Blocking card up, once.
  const counts = createSendLimiter(deps.sends?.now)
  const runaway = async (): Promise<void> => {
    if (desk.data().paused) return
    await desk.setPaused(true)
    await desk
      .addDecision({
        title: `${LEAD_DEFAULT_NAME} paused: ${SENDS_PER_LEAD} sends in 10 minutes`,
        options: ["Resume the lead", "Keep it paused"],
        actions: [{ kind: "resume_lead" }, null],
        pick: null,
        why: "The runaway guard stopped it. Check Done by the lead first.",
        assumed: [],
        priority: "blocking",
        about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null },
      })
      .catch(() => undefined)
    await record({ tool: "runaway_guard", targets: [], summary: `Paused after ${SENDS_PER_LEAD} sends in 10 minutes`, result: "paused" })
  }
  const limiter: SendLimiter = {
    check: (paneId) => {
      const checked = counts.check(paneId)
      if (!checked.ok && checked.runaway === true) void runaway().catch(() => undefined)
      return checked
    },
    record: counts.record,
    reset: counts.reset,
  }
  const takesMessage = sends?.takesMessage ?? sends?.isIdle ?? ((): boolean => false)
  const wake = sends
    ? createLeadWake({
        ...(deps.wakeState ? { state: deps.wakeState } : {}),
        run: sends.run,
        lead: () => {
          const data = desk.data()
          return { paneId: data.paneId, workspaceId: data.workspaceId, paused: data.paused }
        },
        isIdle: takesMessage,
        messages: deps.messages,
        send: sends.wake,
        now: sends.now ?? Date.now,
        answered: () =>
          desk
            .data()
            .decisions.filter((decision) => decision.answer !== null && decision.about.paneId !== null && (decision.delivery?.state === "sent" || decision.delivery?.state === "unsure"))
            .map((decision) => ({ paneId: decision.about.paneId as string, at: decision.delivery?.at ?? "" }))
            .concat(desk.data().sets.flatMap((set) => set.recipients.flatMap((recipient) => (recipient.about.paneId !== null && (recipient.delivery?.state === "sent" || recipient.delivery?.state === "unsure") ? [{ paneId: recipient.about.paneId, at: recipient.delivery.at }] : [])))),
        ...(sends.background ? { background: sends.background } : {}),
        ...(deps.cutOff ? { cutOff: deps.cutOff } : {}),
        questions: {
          waiting: () =>
            desk
              .data()
              .decisions.filter(waitsForLead)
              .sort((a, b) => a.at.localeCompare(b.at))
              .map((decision) => ({ id: decision.id, line: leadQuestionLine(decision) })),
          mark: (ids, at) => desk.markLeadTold(ids, at),
        },
      })
    : null
  const queue = createLeadQueue(deps.queueStore)
  const owner = sends?.owner
  const answers = sends && owner ? createAnswerDelivery({ desk, run: sends.run, takesMessage, send: owner, notice: wake?.notice, now: sends.now ?? Date.now, done: record }) : null
  const openSteps = deps.openSteps
  const stalls = sends && owner && openSteps
    ? createStallWatch({
        run: sends.run,
        messages: deps.messages,
        openSteps,
        watched: (agent) => agent.workspaceId !== desk.data().workspaceId && !isLead(agent.paneId) && !sends.isMine(agent),
        isIdle: sends.isIdle,
        waiting: (agent) => queue.get(agent.paneId) !== null || answers?.waiting(agent.paneId) === true || deps.atLimit?.(agent.paneId) === true || deps.waitingOnJob?.(agent) === true,
        asks: (agent) => agentAsks(agent, deps.messages(), deps.acknowledged(), desk.data().decisions, deps.pending(), queue.get(agent.paneId)?.at ?? null),
        send: sends.watchdog ?? owner,
        wakeLead: (agent, open) => {
          const data = desk.data()
          if (!wake || data.paneId === null || data.paused) return false
          wake.notice(leadNoticeText(agent.name, open))
          return true
        },
        record: (agent, summary, result) => record({ tool: "stall_watchdog", targets: [agentTarget(agent)], summary, result }),
      })
    : null

  // Checked on each call: the lead may be paused or another lead started since.
  const activeFor = (paneId: string) => (): "ok" | "paused" | "off" => (!isLead(paneId) ? "off" : desk.data().paused ? "paused" : "ok")
  const senderFor = (paneId: string): LeadSender | null =>
    sends
      ? createLeadSender({ leadPaneId: paneId, active: activeFor(paneId), run: sends.run, deskWorkspaceId: () => desk.data().workspaceId, isMine: sends.isMine, isIdle: takesMessage, takesNow: sends.leadTakes ?? takesMessage, permissionModeOf: sends.permissionModeOf, leadMessagesIn: sends.leadMessagesIn, finished: (agent) => taskFinished(deps.messages(), agent.paneId), limiter, send: sends.send, deskNote: leadNote, workFolder: sends.workFolder, tasked: wake?.tasked, queue, notice: wake?.notice, answerWaiting: answers?.waiting, done: record })
      : null
  const agentRoutes = deps.agents
  const leadAgents = agentRoutes && sends
    ? createLeadAgents({
        run: sends.run,
        endAgent: (fresh, input) => agentRoutes.endAgent()(fresh, input),
        active: () => (desk.data().paneId === null ? "You are not the lead any more." : desk.data().paused ? PAUSED_TEXT : null),
        find: (snapshot, target) => findAgent(snapshot, desk.data().workspaceId, target.agent, target.space ?? undefined),
        leadPaneId: () => desk.data().paneId,
        deskWorkspaceId: () => desk.data().workspaceId,
        started: () => desk.data().started,
        ...(agentRoutes.cap === undefined ? {} : { cap: agentRoutes.cap }),
        addStarted: (entry) => desk.addStarted(entry),
        forgetStarted: (paneIds) => desk.forgetStarted(paneIds),
        isMine: (agent) => sends?.isMine(agent) ?? false,
        isIdle: (agent) => sends?.isIdle(agent) ?? false,
        limiter,
        startable: agentRoutes.startable,
        ...(agentRoutes.presetPlace === undefined ? {} : { presetPlace: agentRoutes.presetPlace }),
        ...(deps.spaces?.background === undefined ? {} : { cloning: deps.spaces.background.jobs.forSpace }),
        route: agentRoutes.route,
        sendTask: async (input) => {
          const paneId = desk.data().paneId
          const sender = paneId === null ? null : senderFor(paneId)
          return sender ? sender.sendTask(input) : { ok: false, error: "Sending is not available here." }
        },
        note: leadNote,
        now: sends?.now ?? Date.now,
        done: record,
        waitFacts: (agent) => waitFacts(agent, { messages: deps.messages(), acknowledged: deps.acknowledged(), decisions: desk.data().decisions, pending: deps.pending(), queuedAt: queue.get(agent.paneId)?.at ?? null, answerWaiting: answers?.waiting(agent.paneId) === true }),
        finished: (agent) => taskFinished(deps.messages(), agent.paneId),
        // Read when an agent would be ended; `research` is built just below.
        researching: (paneId) => research?.holds(paneId) === true,
        ...(agentRoutes.handoffNotes === undefined ? {} : { handoffNotes: agentRoutes.handoffNotes }),
      })
    : null
  const research: LeadResearch | null = leadAgents && deps.research
    ? createLeadResearch({
        ...deps.research,
        start: (input, snapshot) => leadAgents.start(input, snapshot),
        sendTask: async (input) => {
          const paneId = desk.data().paneId
          const sender = paneId === null ? null : senderFor(paneId)
          return sender ? sender.sendTask(input) : { ok: false, error: "Sending is not available here." }
        },
        current: deps.current,
      })
    : null

  // Space, group, agent and repo changes: the owner's own routes, one structural count each, logged.
  const structuralCounts = createStructuralLimiter(sends?.now)
  const structuralFor = (paneId: string) =>
    createStructural({
      route: agentRoutes?.route ?? (async () => ({ status: 503, body: { error: "not_ready" } })),
      active: () => (!isLead(paneId) ? "You are not the lead any more." : desk.data().paused ? PAUSED_TEXT : null),
      leadPaneId: () => desk.data().paneId,
      deskWorkspaceId: () => desk.data().workspaceId,
      isMine: (agent) => sends?.isMine(agent) ?? false,
      sends: limiter,
      structural: structuralCounts,
      note: leadNote,
      done: record,
    })
  const spacesFor = (paneId: string) => {
    const spaceDeps = deps.spaces
    if (!agentRoutes || !spaceDeps) return undefined
    return createLeadSpaces({
      route: agentRoutes.route,
      structural: structuralFor(paneId),
      deskWorkspaceId: () => desk.data().workspaceId,
      leadPaneId: () => desk.data().paneId,
      isMine: (agent) => sends?.isMine(agent) ?? true,
      findAgent: (snapshot, agent, space) => findAgent(snapshot, desk.data().workspaceId, agent, space),
      groups: spaceDeps.groups,
      about: spaceDeps.about,
      attached: spaceDeps.attached,
      ...(spaceDeps.clones === undefined ? {} : { clones: spaceDeps.clones }),
      ...(spaceDeps.deletes === undefined ? {} : { deletes: spaceDeps.deletes }),
      isIdle: (agent) => sends?.isIdle(agent) ?? false,
      ...(spaceDeps.repoSpace === undefined ? {} : { repoSpace: spaceDeps.repoSpace }),
      ...(spaceDeps.accounts === undefined ? {} : { accounts: spaceDeps.accounts }),
      ...(spaceDeps.background === undefined || !wake ? {} : { background: { ...spaceDeps.background, notice: wake.notice } }),
    })
  }

  const settingsFor = (paneId: string) => {
    const settingsOf = deps.settingsOf
    if (!agentRoutes || !settingsOf) return undefined
    return createLeadSettings({
      route: agentRoutes.route,
      structural: structuralFor(paneId),
      leadPaneId: () => desk.data().paneId,
      isMine: (agent) => sends?.isMine(agent) ?? true,
      findAgent: (snapshot, agent, space) => findAgent(snapshot, desk.data().workspaceId, agent, space),
      settingsOf,
      messages: deps.messages,
      acknowledged: deps.acknowledged,
    })
  }

  // The lead withdraws a card. One an agent raised tells that agent, once, decided on a fresh snapshot under the guard;
  // when the guard is busy it waits on the card and goes on a later poll.
  const withdrawCard = async (id: string, reason: string): Promise<CloseDecision> => {
    const at = new Date(sends?.now?.() ?? Date.now()).toISOString()
    const closed: DecisionClosed = { how: "withdrawn", at, reason }
    const card = desk.data().decisions.find((candidate) => candidate.id === id)
    const run = sends?.run
    // A set card is left out of the recap; its asker is not told one by one.
    if (!answers || !run || !card || card.setId !== undefined || !tellsRaiser(card, "withdrawn")) return desk.close(id, closed)
    const ran = await run(async (fresh): Promise<CloseDecision> => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === card.about.paneId)
      const done = await desk.close(id, closed, fateDelivery(answers.fate(card.about, agent), at))
      if (!done.ok || done.decision.delivery?.state !== "sending" || !agent) return done
      return { ok: true, decision: { ...done.decision, delivery: await answers.send(done.decision, agent) } }
    })
    return ran.ok ? ran.value : desk.close(id, closed, { state: "queued", at })
  }

  const memoryFor = statusMemories()
  // The lead's follow-up, then a note in the desk's chat and a Done line.
  const followUpFor = (paneId: string, create: NonNullable<LeadDeskRuntimeDeps["followUp"]>["create"]) => async (input: FollowUpInput): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    const made = create(input)
    if (!made.ok) return made
    const line = followUpLine(made.followUp)
    const workspaceId = desk.data().workspaceId
    const name = deps.current()?.agents.find((agent) => agent.paneId === paneId)?.name ?? LEAD_DEFAULT_NAME
    if (workspaceId !== null) await leadNote({ workspaceId, paneId, name }, `${name} set a follow-up: ${line}.`).catch(() => undefined)
    await record({ tool: LEAD_FOLLOW_UP_TOOL, targets: [], summary: `Follow-up: ${line}`, result: "added" })
    return { ok: true, text: `Follow-up saved: ${line}. Got6 sends it once, when that finishes; the owner can cancel it in the Scheduler list.` }
  }

  // The lead's job, then a note in the desk's chat so the owner sees it and a Done line.
  const scheduleFor = (paneId: string, create: NonNullable<LeadDeskRuntimeDeps["schedule"]>["create"]) => async (raw: unknown): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    const made = create(raw)
    if (!made.ok) return made
    const { job } = made
    const when = describeSchedule(job.schedule)
    const workspaceId = desk.data().workspaceId
    const name = deps.current()?.agents.find((agent) => agent.paneId === paneId)?.name ?? LEAD_DEFAULT_NAME
    if (workspaceId !== null) await deps.addNote({ workspaceId, paneId, name }, `${name} scheduled a message to itself: "${job.name}", ${when.toLowerCase()}.`, false, false, undefined, { id: job.id }).catch(() => undefined)
    await record({ tool: LEAD_SCHEDULE_TOOL, targets: [], summary: `Scheduled "${job.name}": ${when}`, result: "added" })
    return { ok: true, text: `Scheduled "${job.name}" (${when}). Got6 will send you: ${job.message}` }
  }

  // The lead's own jobs and follow-ups; a change gets a Done line.
  const scheduledJobsFor = (manage: ScheduledJobsApi) => async (action: unknown, id: unknown): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    const done = scheduledJobs(manage, action, id)
    if (done.ok && done.changed !== undefined) await record({ tool: LEAD_SCHEDULED_JOBS_TOOL, targets: [], summary: done.changed, result: String(action) })
    return done
  }

  // react: the owner's latest message to this lead, or an earlier unanswered one (back), gets the emoji. After 👍 or ✅
  // the lead's reply may be quiet; after 👀 one still follows.
  const reactFor = async (paneId: string, emoji: unknown, back: unknown = 0): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    if (!isLeadReactionEmoji(emoji)) return { ok: false, error: `emoji: one of ${LEAD_REACTION_EMOJIS.join(" ")}.` }
    if (typeof back !== "number" || !Number.isInteger(back) || back < 0) return { ok: false, error: "back: a whole number, 0 for the latest message." }
    const target = leadReactTarget(deps.messages(), paneId, back)
    if (!target.ok) return target
    const added = await deps.addLeadReaction?.(target.message.id, emoji)
    if (added === undefined) return { ok: false, error: "Reactions are not available here." }
    if (!added) return { ok: true, text: `${emoji} is already on that message.` }
    if (emoji === "👀") return { ok: true, text: `Put ${emoji} on the owner's message. Now do the work, then reply as usual.` }
    return { ok: true, text: `Put ${emoji} on the owner's message. If nothing else needs saying, reply with just ${QUIET_MARKER}.` }
  }

  const themeStore = deps.themes
  const styleNotes = deps.styleNotes
  const ownerProfile = deps.ownerProfile
  const spaceNotes = deps.spaceNotes
  const noteLimiter = createNoteLimiter(sends?.now)
  const commandSlot = createCommandSlot()
  const searchSlot = createCommandSlot()
  // The lead tools' inputs for this pane; the status snapshot at a restart uses the same ones.
  const leadDepsFor = (paneId: string, statusMemory: StatusMemory): LeadToolDeps => {
    const leadName = (): string => deps.current()?.agents.find((agent) => agent.paneId === paneId)?.name ?? LEAD_DEFAULT_NAME
    const active = activeFor(paneId)
    const sender = senderFor(paneId)
    return {
      replyTraffic,
      statusMemory,
      active,
      snapshot: deps.current,
      messages: deps.messages,
      notes: deps.notes,
      secrets: deps.secrets,
      acknowledged: deps.acknowledged,
      waiting: () => {
        const counts = new Map<string, number>()
        for (const ask of deps.pending()) counts.set(ask.paneId, (counts.get(ask.paneId) ?? 0) + 1)
        return counts
      },
      deskWorkspaceId: () => desk.data().workspaceId,
      decisions: () => desk.data().decisions,
      addDecision: (decision) => desk.addDecision(decision),
      addSet: (set, cards) => desk.addSet(set, cards),
      refuseDuplicate: (questions, workspaceId) => desk.refuseDuplicate(questions, workspaceId, null),
      added: async (decision) => {
        const workspaceId = decision.about.workspaceId
        if (workspaceId === null) return
        await deps.addNote({ workspaceId, paneId, name: leadName() }, `${leadName()} put "${decision.title}" on Decisions.`)
      },
      withdraw: withdrawCard,
      withdrawn: async (decision) => {
        const workspaceId = decision.about.workspaceId
        if (workspaceId === null) return
        await deps.addNote({ workspaceId, paneId, name: leadName() }, `${leadName()} withdrew "${decision.title}"${decision.closed?.reason ? `: ${decision.closed.reason}` : "."}`)
      },
      mine: sends?.isMine,
      leadMessages: sends?.leadMessagesIn,
      sendTask: sender?.sendTask,
      askReview: sender?.askReview,
      cancelQueued: sender?.cancelQueued,
      queued: sender ? () => queue.list() : undefined,
      started: leadAgents ? () => desk.data().started : undefined,
      agentCap: deps.agents?.cap,
      startAgent: research?.start ?? leadAgents?.start,
      endAgent: leadAgents?.end,
      freeable: leadAgents?.freeable,
      annotate: (id, note) => desk.annotate(id, note),
      done: record,
      touched: (workspaceId) => turnSpaces.touch(paneId, workspaceId),
      searchRecord: deps.record ? (input) => searchForTool(paneId, input) : undefined,
      spaces: spacesFor(paneId),
      settings: settingsFor(paneId),
      spaceInfo: deps.status?.spaceInfo,
      prepareStatus: deps.status?.prepare,
      agentInfo: deps.status?.agentInfo,
      connectors: deps.status?.connectors,
      accounts: deps.status?.accounts,
      bugReports: deps.bugReports,
      scheduleJob: deps.schedule ? scheduleFor(paneId, deps.schedule.create) : undefined,
      setPlan: deps.plans ? (space, items) => deps.plans?.set(space, items, busyIn(deps.current(), space)) : undefined,
      planGates: deps.plans ? (snapshot, space) => deps.plans?.gates(space, busyIn(snapshot, space)).map((step) => step.text) ?? [] : undefined,
      followUpJob: deps.followUp ? followUpFor(paneId, deps.followUp.create) : undefined,
      jobs: deps.schedule?.jobs,
      scheduledJobs: deps.schedule?.manage ? scheduledJobsFor(deps.schedule.manage) : undefined,
      restartGot6: deps.restart ? (force: boolean) => deps.restart?.(paneId, force) ?? Promise.resolve({ ok: false, error: "not_supported" } as const) : undefined,
      makeTheme: themeStore ? (input: unknown) => draftTheme(themeStore, input) : undefined,
      setOwnerProfile: ownerProfile ? (input: unknown) => setOwnerProfile(ownerProfile, input, record) : undefined,
      noteStyle: styleNotes ? (input: unknown) => noteStyle(styleNotes, noteLimiter, input) : undefined,
      react: deps.addLeadReaction ? (emoji, back) => reactFor(paneId, emoji, back) : undefined,
      writeNote: spaceNotes ? (input, snapshot) => leadWriteNote({ ...spaceNotes, deskWorkspaceId: () => desk.data().workspaceId, done: record }, input, snapshot) : undefined,
    }
  }
  const searchForTool = async (paneId: string, input: { words: string[]; space: string | null; repo: string | null }): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    const record = recordDeps(paneId)
    if (record === null) return { ok: false, error: "The record search is not available here." }
    try {
      const found = await searchRecord(record, { ...input, withRepo: true, signal: AbortSignal.timeout(TOOL_MS) })
      turnChecks.add(paneId, found.ok ? found.check : failedCheck())
      return found.ok ? { ok: true, text: found.text } : found
    } catch {
      turnChecks.add(paneId, failedCheck())
      return { ok: false, error: "The record search failed. Say it was not checked." }
    }
  }
  const toolsFor = (paneId: string): McpTool[] => {
    if (!isLead(paneId)) return []
    const sessionId = deps.current()?.agents.find((agent) => agent.paneId === paneId)?.sessionId ?? null
    const leadName = (): string => deps.current()?.agents.find((agent) => agent.paneId === paneId)?.name ?? LEAD_DEFAULT_NAME
    const active = activeFor(paneId)
    const sender = senderFor(paneId)
    const kind = deps.current()?.agents.find((agent) => agent.paneId === paneId)?.agentType
    const held = deps.fileReads !== undefined && kind !== undefined && deps.fileReads.held(kind)
    const fileDeps = deps.fileReads && held ? { roots: deps.fileReads.roots, active } : null
    const fileTools = fileDeps ? [leadReadFileTool(fileDeps), leadListFilesTool(fileDeps), leadSearchFilesTool(fileDeps)] : []
    const commands = deps.runCommands
    // The space the lead sits in now, read at each call.
    const spaceOfLead = (): EngineSpace | null => {
      const snapshot = deps.current()
      const workspaceId = snapshot?.agents.find((candidate) => candidate.paneId === paneId)?.workspaceId
      const space = snapshot?.spaces.find((candidate) => candidate.id === workspaceId)
      return space === undefined ? null : { id: space.id, label: space.label }
    }
    const leadNow = (): SnapshotAgent | undefined => (isLead(paneId) ? deps.current()?.agents.find((candidate) => candidate.paneId === paneId) : undefined)
    const identity = (): string | null => {
      const agent = leadNow()
      return agent === undefined ? null : (agent.sessionId ?? "")
    }
    const commandTool =
      deps.fileReads && commands && held
        ? [
            leadRunCommandTool({
              runner: commands.runner,
              program: commands.program,
              env: commands.env,
              secrets: commands.secrets,
              // Read at each call; no snapshot or no space means Ask.
              mode: () => {
                const space = spaceOfLead()
                return space === null ? "ask" : commands.mode(space)
              },
              // Auto's list needs the repo the command runs in to be trusted, by Got6's records.
              standing: commands.standing,
              roots: deps.fileReads.roots,
              active,
              slot: commandSlot,
              identity,
              ask: (ask, options) => commands.ask(paneId, ask, options),
            }),
          ]
        : []
    const searches = deps.webSearches
    const searchTool =
      searches && held && searches.runner.can(kind)
        ? [
            leadWebSearchTool({
              active,
              identity,
              slot: searchSlot,
              secrets: searches.secrets,
              ask: (ask, options) => searches.ask(paneId, ask, options),
              search: async (run) => {
                const agent = leadNow()
                // The lead's own account, as its running process started on it; not known means no search.
                const accountFolder = searches.accountFolder(paneId)
                return agent === undefined || accountFolder === undefined ? { ok: false, note: "The lead is not running." } : searches.runner.run(kind, { ...run, args: searches.args(agent), accountFolder })
              },
            }),
          ]
        : []
    return [...fileTools, ...commandTool, ...searchTool, ...leadMcpTools(leadDepsFor(paneId, memoryFor(paneId, sessionId)))]
  }

  // Agents' own cards: the lead hears of each new one, and the agent's space gets a line.
  const askLimiter = createAskLimiter(sends?.now)
  const agentAdded = async (decision: Decision): Promise<void> => {
    const raiser = decision.raisedBy
    if (!raiser) return
    wake?.notice(`${raiser.name} asked the owner: "${decision.title}" (card ${decision.id}). annotate it if you can help.`)
    const workspaceId = decision.about.workspaceId
    if (workspaceId !== null) await deps.addNote({ workspaceId, paneId: raiser.paneId, name: raiser.name }, `${raiser.name} put "${decision.title}" on Decisions.`)
  }
  // A question with no options goes to the lead (in its next nudge); the agent's space gets a line.
  const agentHanded = async (decision: Decision): Promise<void> => {
    const raiser = decision.raisedBy
    const workspaceId = decision.about.workspaceId
    if (raiser && workspaceId !== null) await deps.addNote({ workspaceId, paneId: raiser.paneId, name: raiser.name }, `${raiser.name} asked the lead: "${decision.title}"`)
  }
  const agentToolsFor = (paneId: string): McpTool[] =>
    isLead(paneId)
      ? []
      : [
          askOwnerTool({ paneId, snapshot: deps.current, deskWorkspaceId: () => desk.data().workspaceId, limiter: askLimiter, addDecision: (card, perAgent) => desk.addDecision(card, perAgent), addSet: (set, cards, perAgent) => desk.addSet(set, cards, perAgent), refuseDuplicate: (questions, workspaceId, raiser) => desk.refuseDuplicate(questions, workspaceId, raiser), handToLead: (card, perAgent) => desk.handToLead(card, perAgent), added: agentAdded, handed: agentHanded }),
          attachRepoTool({ paneId, snapshot: deps.current, deskWorkspaceId: () => desk.data().workspaceId, limiter: askLimiter, addDecision: (card, perAgent) => desk.addDecision(card, perAgent), added: agentAdded }),
        ]

  const raiseAgentCard: LeadDeskRuntime["raiseAgentCard"] = async (paneId, card) => {
    const snapshot = deps.current()
    const agent = snapshot?.agents.find((candidate) => candidate.paneId === paneId)
    if (!snapshot || !agent || agent.workspaceId === desk.data().workspaceId) return { ok: false, error: "Got6 can't see you right now. Say it in your reply instead." }
    if (!askLimiter.check(paneId)) return { ok: false, error: `At most ${ASKS_PER_AGENT} asks per 10 minutes. Wait, or ask in your reply.` }
    const space = snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)?.label ?? ""
    const added = await desk.addDecision(agentCard(agent, space, { ...card, priority: "blocking" }), MAX_OPEN_PER_AGENT)
    if (!added.ok) return { ok: false, error: added.error === "too_many" ? "The owner's Decisions list is full. Carry on, or ask in your reply." : `You have ${MAX_OPEN_PER_AGENT} open cards already. Wait for the owner to answer one.` }
    askLimiter.record(paneId)
    if (!added.bumped) await agentAdded(added.decision).catch(() => undefined)
    return { ok: true, id: added.decision.id }
  }

  // Questions in replies of agents without Got6's tools go to the lead, and settle once answered in the space.
  const syncQuestions = async (snapshot: EngineSnapshot): Promise<void> => {
    const hasTools = deps.hasTools
    if (!hasTools) return
    const data = desk.data()
    const changes = questionCardChanges({ snapshot, messages: deps.messages(), acknowledged: deps.acknowledged(), decisions: data.decisions, deskWorkspaceId: data.workspaceId, hasTools, queuedAt: (paneId) => queue.get(paneId)?.at ?? null })
    const at = new Date(sends?.now?.() ?? Date.now()).toISOString()
    for (const settled of changes.settle) await desk.close(settled.id, { how: "settled", at, reason: settled.reason }).catch(() => undefined)
    for (const card of changes.add) {
      const handed = await desk.handToLead(card, MAX_OPEN_PER_AGENT).catch(() => null)
      if (handed?.ok && !handed.bumped) await agentHanded(handed.decision).catch(() => undefined)
    }
  }

  // Questions sent to the lead are never on the owner's list.
  const view = (): LeadDeskView => {
    const data = desk.data()
    const decisions = data.decisions.filter((decision) => decision.closed?.how !== "to_lead" && decision.setId === undefined)
    // An open set is one item with its cards; its cards are not in decisions.
    const sets = data.sets.flatMap((set) => {
      const cards = set.cardIds.flatMap((id) => data.decisions.find((decision) => decision.id === id && decision.closed === undefined) ?? [])
      return isOpenSet(set, cards) ? [{ ...set, cards }] : []
    })
    return { workspaceId: data.workspaceId, paneId: data.paneId, paused: data.paused, decisions: sortDecisions(decisions), held: data.held, sets }
  }

  // The held job being sent now; the owner can't remove that one.
  let deliveringJob: string | null = null
  const deliverJobs = async (seen?: EngineSnapshot): Promise<JobDelivery> => {
    if (!sends) return "waiting"
    const jobDeps = {
      run: sends.run,
      held: () => desk.data().held,
      take: (id: string) => desk.takeJob(id),
      putBack: (job: HeldJob) => desk.putBack(job),
      lead: () => {
        const data = desk.data()
        return { paneId: data.paneId, workspaceId: data.workspaceId, paused: data.paused }
      },
      isIdle: takesMessage,
      send: sends.wake,
      delivering: (id: string | null) => {
        deliveringJob = id
      },
    }
    return deliverHeldJob(jobDeps, seen).catch((): JobDelivery => "waiting")
  }

  return {
    modeForStart: () => tone.forStart(deps.leadMode?.()),
    profileForStart: () => (ownerProfile === undefined ? "" : ownerProfileLines(ownerProfile.read().profile)),
    styleNotesForStart: async () => (await deps.styleNotes?.read().catch(() => "")) ?? "",
    takeSpaces: (paneId) => turnSpaces.take(paneId),
    lookup: async (paneId, words) => {
      const record = isLead(paneId) ? recordDeps(paneId) : null
      return record === null ? null : recordBlock(record, words)
    },
    addCheck: (paneId, check) => turnChecks.add(paneId, check),
    takeChecks: (paneId) => turnChecks.take(paneId),
    takeReminder: (paneId) => {
      if (!isLead(paneId)) return null
      const text = reminder.take(paneId)
      // The reminder carries the current mode, so a change before this message needs no extra note.
      if (text !== null) tone.forStart(deps.leadMode?.())
      return text
    },
    giveBackReminder: (paneId) => reminder.giveBack(paneId),
    introOf: (paneId, onProvider = false) => {
      const intro = isLead(paneId) ? intros.get(paneId) : undefined
      return intro === undefined ? null : intro(onProvider)
    },
    setIntro: (paneId, text) => {
      if (text === null) intros.delete(paneId)
      else {
        intros.set(paneId, text)
        reminder.started(paneId)
      }
    },
    isLead,
    toolsFor,
    restartStatus: async (paneId, from) => {
      const snapshot = deps.current()
      if (!isLead(paneId) || activeFor(paneId)() !== "ok" || snapshot === null) return null
      const memory = memoryFor.prime(paneId, from)
      const now = sends?.now?.() ?? Date.now()
      return leadStatusText(leadDepsFor(paneId, memory), memory, snapshot, { restartAt: new Date(now).toISOString(), now }).catch(() => null)
    },
    agentToolsFor,
    raiseAgentCard,
    view,
    check: async (snapshot) => {
      await syncQuestions(snapshot)
      await readNotes()
      const paneId = desk.data().paneId
      // The owner's answers go before the lead's messages.
      await answers?.deliver(snapshot)
      if (paneId !== null) await senderFor(paneId)?.deliver(snapshot)
      // The owner's jobs go before the lead's nudges.
      await deliverJobs(snapshot)
      // Before the lead's nudge, so a second stall goes in it.
      await stalls?.check(snapshot)
      const lead = desk.data()
      if (deps.spendingNotices && wake && lead.paneId !== null && !lead.paused) for (const line of deps.spendingNotices(snapshot)) wake.notice(line)
      if (wake) {
        const state = lead.paneId === null || !snapshot.agents.some((agent) => agent.paneId === lead.paneId) ? "off" : lead.paused ? "paused" : "running"
        const note = tone.check(deps.leadMode?.(), state)
        if (note !== null) wake.notice(note)
      }
      // A plan step that became the owner's to answer, once. Not while the lead is paused or off: it stays untold until then.
      if (deps.plans && wake && lead.paneId !== null && !lead.paused) {
        for (const space of snapshot.spaces) {
          if (space.id === lead.workspaceId) continue
          for (const step of deps.plans.takeGates(space.id, busyIn(snapshot, space.id))) wake.notice(planGateLine(step, space.label))
        }
      }
      await wake?.check(snapshot)
      await leadAgents?.prune(snapshot)
    },
    notice: (text) => wake?.notice(text),
    followUpSend: async (to, text) => {
      const paneId = desk.data().paneId
      const sender = paneId === null ? null : senderFor(paneId)
      if (!sender) return { ok: false, reason: "the lead is not running" }
      const sent = await sender.sendTask({ agent: to.paneId, space: null, text, workspaceId: to.workspaceId, followUp: true })
      if (sent.ok) return { ok: true }
      // Paused meanwhile: nothing went; the follow-up waits for the resume.
      return { ok: false, reason: sent.error === PAUSED_TEXT ? LEAD_PAUSED_REASON : sent.error }
    },
    queuedFor: (paneId) => queue.get(paneId),
    queuedAll: (paneId) => queue.of(paneId),
    heldFor: (paneId) => queue.get(paneId) !== null || answers?.waiting(paneId) === true || (isLead(paneId) && desk.data().held.length > 0),
    answers,
    resumed: () => limiter.reset(),
    research,
    record,
    done: () => deps.done?.recent() ?? [],
    replyTraffic: () => replyTraffic.counts(),
    deliverJobs: () => deliverJobs(),
    removeHeld: (id) => removeHeldJob(id, deliveringJob, (jobId) => desk.takeJob(jobId)),
    discussed: async (text) => {
      const card = discussedCard(desk.data().decisions, text)
      if (card === null) return
      const closed = await desk.close(card.id, { how: "to_lead", at: new Date(sends?.now?.() ?? Date.now()).toISOString(), reason: "owner wrote to the lead" }).catch(() => null)
      if (closed?.ok) await record({ tool: "discussed", targets: cardTargets(closed.decision), summary: `Sent to the lead: ${closed.decision.title}`, result: "closed" })
    },
  }
}

export interface LeadDeskRouteDeps {
  desk: LeadDesk
  runtime: LeadDeskRuntime
  // The lead's own notes by its saved id; "" when there are none.
  memoryOf: (id: string | null) => Promise<string>
  engine: Pick<Engine, "createWorkspace" | "createTab" | "startAgent" | "stopRun">
  withFreshSnapshot: WithFreshSnapshot
  // The same shared guard withFreshSnapshot holds.
  guard: OneAtATime
  // The same guard and fresh snapshot, without an HTTP reply.
  run: RunFresh
  // The latest poll, for a job's space name.
  current: () => EngineSnapshot | null
  // Got6's own folder; the desk's plain folder goes in its spaces folder. Without it, no desk can be made.
  managedRoot?: string
  // The desk's folder once it exists.
  homeFolder: (space: EngineSpace, agents: readonly SnapshotAgent[]) => Promise<string | null>
  rememberHome: (space: EngineSpace, cwd: string) => Promise<unknown>
  // run: what the lead starts on, so its login model and effort are kept for its later runs.
  rememberStart: (agent: { paneId: string; name: string }, run?: { provider: ProviderId | null; model: string | null; effort?: string | null }) => Promise<void>
  // The start arguments for the lead's chosen model and effort; absent or [] for none.
  leadArgs?: (run: { kind: string; provider: ProviderId | null; model: string | null; effort?: string | null }) => string[]
  rememberAvatar: (agent: { paneId: string; name: string }, avatar: AvatarChoice | null) => Promise<void>
  startContext: StartContext
  refreshSnapshot: () => Promise<void>
  // What a lead start runs: the owner's choice or what automatic finds; no quiet fall back from a chosen one.
  leadRun: () => Promise<LeadResolved>
  // Whether the run could start now (a provider that is off or has no key cannot); asked before anything is created.
  leadReady: (run: { provider: ProviderId | null }) => boolean
  // The kind's lead has no shell and reads files only with Got6's file tools; its role text says so.
  leadHeld: (kind: string) => boolean
  // "Lead uses my connectors" is on (default when absent).
  leadConnectors?: () => boolean
  // Remembers the provider and model a new lead starts on, before its first run; false when the provider is off.
  pinLead: (agent: { paneId: string; name: string }, run: { provider: ProviderId | null; model: string | null }) => Promise<boolean>
  // The normal send path to the lead, for Got6's own notes to it.
  send: (agent: SnapshotAgent, text: string, tag: Got6Tag) => Promise<SendOutcome>
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover, job?: NoteJob) => Promise<void>
  // A marked line the Lead chat leaves out (an answer's delivery trace); addNote when left out.
  leadNote?: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  now: () => number
  // The setters a card's action uses, the same as the switch and "mine" routes; without them such an answer fails.
  actions?: CardActionSetters
  // Told once an answer stands, for the space's decisions file.
  answered?: (decision: Decision) => Promise<void>
  // A Lead-only device: it may act on the lead's cards and give the lead jobs, nothing else.
  fromDevice?: (request: FastifyRequest) => boolean
  // The device a request came from, by name ("This PC" on this computer); kept on the answer.
  deviceName?: (request: FastifyRequest) => string
  // The lead's plans: the owner approves and skips steps in the project's progress panel.
  plans?: Pick<LeadPlans, "mark">
}

const SMALL_BODY = 1024
// A typed answer: up to MAX_ANSWER_TEXT characters, JSON escapes and all.
const ANSWER_BODY = 8 * MAX_ANSWER_TEXT + 1024

// What a card's action touched, for the Done feed.
function actionTargets(action: CardAction, fresh: EngineSnapshot): DoneTarget[] {
  if (action.kind === "lead_messages") return [{ kind: "space", id: action.workspaceId, name: action.space, workspaceId: action.workspaceId }]
  if (action.kind === "resume_lead" || action.kind === "clone" || action.kind === "file_bug") return []
  if (action.kind === "delete_space" || action.kind === "attach_repo") return [{ kind: "space", id: action.workspaceId, name: action.space, workspaceId: action.workspaceId }]
  const agent = fresh.agents.find((candidate) => candidate.paneId === action.paneId)
  return [agent ? agentTarget(agent) : { kind: "agent", id: action.paneId, name: action.agent, workspaceId: null }]
}

function readBoolean(body: unknown, key: string): boolean | null {
  const value = isRecord(body) ? body[key] : undefined
  return typeof value === "boolean" ? value : null
}

export interface LeadDeskRoutes {
  // Hands the lead a scheduled job's message through the owner's job path.
  scheduled: (notice: LeadNotice) => Promise<{ ok: true } | { ok: false; reason: string }>
}

export function registerLeadDeskRoutes(app: FastifyInstance, deps: LeadDeskRouteDeps): LeadDeskRoutes {
  const { desk, runtime, engine, withFreshSnapshot } = deps
  // A phone may not touch a card that isn't the lead's, nor pick an option that acts beyond the lead.
  const deviceRefused = (request: FastifyRequest, option: number | null = null): boolean => {
    if (deps.fromDevice?.(request) !== true) return false
    const card = desk.data().decisions.find((candidate) => candidate.id === stringParam(request, "id"))
    return card !== undefined && (!isLeadCard(card, desk.data().paneId) || !phoneMayPick(card, option))
  }

  app.get("/api/lead-desk", async () => ({ view: runtime.view() }))

  // The Done feed: the newest 20 things the lead did.
  app.get("/api/lead-desk/done", async () => ({ entries: runtime.done() }))

  // How often the lead re-reads a digest reply in full: refetchRate = refetches / (digestReads + refetches).
  app.get("/api/lead-desk/reply-traffic", async () => runtime.replyTraffic())

  // Paused, every lead tool refuses and its current run stops; a message from the owner still reaches it.
  // Under the shared guard, so a stop never lands in the middle of a start or a send. No fresh snapshot is needed: it works with the engine down too.
  app.put("/api/lead-desk/paused", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    const paused = readBoolean(request.body, "paused")
    if (paused === null) return reply.code(400).send({ error: "invalid_body" })
    if (deps.guard.busy()) return reply.code(409).send(busyBody(deps.guard))
    deps.guard.hold()
    try {
      await desk.setPaused(paused)
      if (!paused) runtime.resumed()
      const paneId = desk.data().paneId
      if (paused && paneId !== null) await engine.stopRun(paneId).catch(() => undefined)
    } finally {
      deps.guard.release()
    }
    // Resumed: jobs held while it was paused go now, once.
    if (!paused) await runtime.deliverJobs()
    return reply.code(204).send()
  })

  const deskSpace = async (fresh: EngineSnapshot): Promise<{ space: EngineSpace; cwd: string } | { error: string; status: number }> => {
    const known = desk.data().workspaceId
    const found = known === null ? undefined : fresh.spaces.find((space) => space.id === known)
    if (found) {
      const cwd = await deps.homeFolder(found, fresh.agents)
      return cwd === null ? { error: "no_folder", status: 409 } : { space: found, cwd }
    }
    if (deps.managedRoot === undefined) return { error: "no_folder", status: 409 }
    const folder = await createSpaceFolder(deps.managedRoot, LEAD_SPACE_LABEL)
    if (!folder.ok) return { error: "folder_failed", status: 500 }
    const created = await engine.createWorkspace(LEAD_SPACE_LABEL, folder.path)
    if (!created.ok) return { error: "create_failed", status: 502 }
    const space = { id: created.workspaceId, label: LEAD_SPACE_LABEL }
    await deps.rememberHome(space, folder.path)
    await desk.setDesk({ workspaceId: space.id })
    return { space, cwd: folder.path }
  }

  type LeadStart = { ok: true; workspaceId: string; paneId: string } | { ok: false; status: number; error: string; note?: string }
  const failed = (status: number, error: string, note?: string): LeadStart => ({ ok: false, status, error, ...(note === undefined ? {} : { note }) })

  // Makes the desk and its lead when needed and starts the lead; one lead at a time. Under the shared guard, on a fresh snapshot.
  const startLead = async (fresh: EngineSnapshot): Promise<LeadStart> => {
    const running = desk.data().paneId
    if (running !== null && fresh.agents.some((agent) => agent.paneId === running)) return failed(409, "already_running")
    const resolved = await deps.leadRun()
    if (!resolved.ok) return failed(422, resolved.error)
    const { kind } = resolved.run
    if (!deps.leadReady(resolved.run)) return failed(409, "provider_off")
    const place = await deskSpace(fresh)
    if ("error" in place) return failed(place.status, place.error)
    const { space, cwd } = place
    // The saved id names the lead's notes folder; kept as it is, made once.
    const personId = desk.data().personId ?? newLeadId()
    await desk.setDesk({ personId })
    const name = checkAgentName(LEAD_DEFAULT_NAME, fresh.agents.filter((agent) => agent.workspaceId === space.id).map((agent) => agent.name))
    if (!name.ok) return failed(409, name.error)
    const tab = await engine.createTab(space.id, cwd, name.name)
    if (!tab.ok) return failed(502, "create_failed")
    const agent = { paneId: tab.paneId, name: name.name }
    if (!(await deps.pinLead(agent, resolved.run).catch(() => false))) return failed(409, "provider_off")
    // Saved before the start: each run reads whether it is the lead, which is always read-only and asking first.
    await desk.setDesk({ paneId: tab.paneId })
    const [memory, styleNotes, mode] = [await deps.memoryOf(personId), await runtime.styleNotesForStart(), runtime.modeForStart()]
    const profileText = runtime.profileForStart()
    runtime.setIntro(tab.paneId, (onProvider) => leadIntroText(name.name, memory, mode, styleNotes, { held: deps.leadHeld(kind), onProvider, connectors: deps.leadConnectors?.() !== false, profile: profileText }))
    const leadArgs = deps.leadArgs?.(resolved.run) ?? []
    const started = await (leadArgs.length === 0 ? engine.startAgent(name.name, kind, tab.paneId) : engine.startAgent(name.name, kind, tab.paneId, leadArgs))
    if (!started.ok) {
      runtime.setIntro(tab.paneId, null)
      await desk.setDesk({ paneId: null })
      // A provider that cannot start says why in plain words (names only, never a key); other failures keep the generic code.
      return failed(502, "start_failed", started.providerNote)
    }
    deps.startContext.started({ paneId: tab.paneId, workspaceId: space.id })
    await deps.rememberStart(agent, resolved.run)
    await deps.rememberAvatar(agent, LEAD_AVATAR)
    await deps.refreshSnapshot()
    return { ok: true, workspaceId: space.id, paneId: tab.paneId }
  }

  app.post("/api/lead-desk/start", async (_request, reply) => {
    const ran = await deps.run(startLead)
    if (!ran.ok) return ran.error === "busy" ? reply.code(409).send(busyBody(deps.guard)) : reply.code(502).send({ error: ran.error })
    const result = ran.value
    if (!result.ok) return reply.code(result.status).send({ error: result.error, ...(result.note === undefined ? {} : { note: result.note }) })
    // Jobs held for the lead go now, its role text first.
    await runtime.deliverJobs()
    return reply.code(201).send({ workspaceId: result.workspaceId, paneId: result.paneId })
  })

  // The owner takes back a job still held for the lead; one being sent right now is refused.
  app.delete("/api/lead-desk/held/:id", async (request, reply) => {
    const removed = await runtime.removeHeld(stringParam(request, "id")).catch(() => null)
    if (removed === null) return reply.code(500).send({ error: "save_failed" })
    if (!removed.ok) return reply.code(removed.error === "delivering" ? 409 : 404).send({ error: removed.error === "delivering" ? "held_delivering" : "held_gone" })
    return reply.code(204).send()
  })

  type GiveJob = { ok: true; held: boolean; paused: boolean; startError: string | null } | { ok: false; error: "save_failed" | "too_many_held" }

  // Saves the job as held first, so it is never lost; with no lead yet, the lead is made and started as opening the desk
  // does (not while paused); then it goes to the lead once, when it is idle and not paused.
  const giveJob = async (text: string, wanted: string | null, line?: string): Promise<GiveJob> => {
    const deskId = desk.data().workspaceId
    const space = wanted === null || wanted === deskId ? undefined : deps.current()?.spaces.find((candidate) => candidate.id === wanted)
    const held = await desk.holdJob({ text, workspaceId: space?.id ?? null, space: space?.label ?? null, ...(line === undefined ? {} : { line }) }).catch(() => null)
    if (held === null) return { ok: false, error: "save_failed" }
    if (!held.ok) return { ok: false, error: "too_many_held" }
    let startError: string | null = null
    if (!desk.data().paused) {
      const ran = await deps.run(async (fresh): Promise<LeadStart | null> => {
        const data = desk.data()
        return fresh.agents.some((agent) => agent.paneId === data.paneId && agent.workspaceId === data.workspaceId) ? null : startLead(fresh)
      })
      if (!ran.ok) startError = ran.error
      else if (ran.value !== null && !ran.value.ok) startError = ran.value.error
    }
    await runtime.deliverJobs()
    const data = desk.data()
    return { ok: true, held: data.held.some((job) => job.id === held.job.id), paused: data.paused, startError }
  }

  // The owner's job for the lead (Today's job box, New job).
  app.post("/api/lead-desk/job", { bodyLimit: 2 * MAX_JOB_TEXT + 1024 }, async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {}
    const text = typeof body.text === "string" ? withoutReplyTemplate(body.text.trim()) : ""
    if (text === "" || text.length > MAX_JOB_TEXT) return reply.code(400).send({ error: "invalid_body" })
    const wanted = typeof body.workspaceId === "string" ? body.workspaceId : null
    // A phone's job goes to the lead with no space picked.
    if (wanted !== null && deps.fromDevice?.(request) === true) return reply.code(403).send({ error: "forbidden" })
    const given = await giveJob(text, wanted)
    if (!given.ok) return given.error === "save_failed" ? reply.code(500).send({ error: "save_failed" }) : reply.code(409).send({ error: "too_many_held" })
    await runtime.discussed(text)
    return reply.code(200).send({ held: given.held, paused: given.paused, ...(given.startError === null ? {} : { startError: given.startError }) })
  })

  // A scheduled job's or follow-up's message, marked as Got6's: kept as held, so it is sent once; a failure to keep it is the only refusal.
  const scheduled = async (notice: LeadNotice): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const given = await giveJob(notice.text, null, notice.line)
    return given.ok ? { ok: true } : { ok: false, reason: given.error }
  }

  // Tells the lead once about a card the owner just closed, on the fresh snapshot: in its chat, or a desk note when it isn't running.
  // A definite refusal reopens the card unless its answer already went to an agent; a plain failure may still have reached
  // the lead, so the close stands.
  const tellLead = async (reply: FastifyReply, fresh: EngineSnapshot, decision: Decision, text: string, tag: Got6Tag, stands: () => Promise<void>, reopen = true): Promise<FastifyReply> => {
    const data = desk.data()
    const lead = fresh.agents.find((agent) => agent.paneId === data.paneId && agent.workspaceId === data.workspaceId)
    if (!lead) {
      if (data.workspaceId !== null) await deps.addNote({ workspaceId: data.workspaceId, paneId: data.paneId ?? "", name: LEAD_DEFAULT_NAME }, `${text}\nThe lead isn't running, so it wasn't told.`)
      await stands()
      return reply.code(200).send({ decision, told: false })
    }
    const sent = await deps.send(lead, text, tag)
    if (!sent.ok && sent.status !== 502 && reopen) {
      await desk.reopen(decision.id)
      return reply.code(sent.status).send({ error: sent.error })
    }
    await stands()
    if (!reopen) return reply.code(200).send({ decision, told: sent.ok })
    return sent.ok ? reply.code(200).send({ decision, told: true }) : reply.code(sent.status).send({ error: sent.error })
  }

  // The lead hears of a sent set once: marked before it is typed. Not running, or refused: a desk note says so.
  const tellLeadSet = async (fresh: EngineSnapshot, set: CardSet): Promise<boolean> => {
    const data = desk.data()
    const text = leadSetText(set, set.recap ?? "")
    const lead = fresh.agents.find((agent) => agent.paneId === data.paneId && agent.workspaceId === data.workspaceId)
    const note = async (why: string): Promise<void> => {
      if (data.workspaceId !== null) await deps.addNote({ workspaceId: data.workspaceId, paneId: data.paneId ?? "", name: LEAD_DEFAULT_NAME }, `${text}\n${why}`)
    }
    if (!lead) {
      await note("The lead isn't running, so it wasn't told.")
      return false
    }
    await desk.markSetLeadTold(set.id, new Date(deps.now()).toISOString())
    const sent = await deps.send(lead, text, { kind: "answer" })
    if (!sent.ok && sent.status !== 502) {
      await desk.markSetLeadTold(set.id, null)
      await note("The lead could not be told.")
    }
    return sent.ok
  }

  const refusedStatus = (error: string): number => (error === "not_found" ? 404 : error === "bad_option" ? 400 : 409)

  // Records the owner's choice. A card that names an agent sends it there as the owner's words, once (or waits while it is
  // busy); then the lead is told how it went. A note in the target space says what the agent's chat doesn't.
  // A card with no options takes typed text instead ({ text }), cleaned like the lead's send_task text and saved on the card first.
  app.post("/api/lead-desk/decisions/:id/answer", { bodyLimit: ANSWER_BODY }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      // Owner only: the lead's own calls never answer a card (a clone or switch card is the owner's word).
      if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
      const body = isRecord(request.body) ? request.body : {}
      const typed = body.option === undefined || body.option === null
      const option = typed ? null : body.option
      const shown = typed ? cleanAnswerText(body.text) : body.text
      if ((option !== null && (typeof option !== "number" || !Number.isInteger(option))) || typeof shown !== "string") return reply.code(400).send({ error: "invalid_body" })
      if (deviceRefused(request, typeof option === "number" ? option : null)) return reply.code(403).send({ error: "forbidden" })
      const id = stringParam(request, "id")
      const at = new Date(deps.now()).toISOString()
      const card = desk.data().decisions.find((candidate) => candidate.id === id)
      const answers = runtime.answers
      const agent = card?.about.paneId ? fresh.agents.find((candidate) => candidate.paneId === card.about.paneId) : undefined
      const fate = card && card.about.paneId !== null && answers ? answers.fate(card.about, agent) : null
      const answered = await desk.answer(id, option, at, shown, fate === null ? undefined : fateDelivery(fate, at), deps.deviceName?.(request))
      // Answered already, maybe on another device: say where.
      if (!answered.ok) return reply.code(refusedStatus(answered.error)).send({ error: answered.error, ...(answered.device === undefined ? {} : { device: answered.device }) })
      let { decision } = answered
      // The option's action, on this same fresh snapshot; a save that fails reopens the card before anything is typed.
      const action = option === null ? null : (decision.actions?.[option] ?? null)
      if (action !== null) {
        const lead = {
          paused: () => desk.data().paused,
          resume: async () => {
            await desk.setPaused(false)
            runtime.resumed()
          },
        }
        const setters = deps.actions ? { ...deps.actions, lead } : undefined
        const applied = setters ? await applyCardAction(setters, fresh, action).catch(() => null) : null
        if (applied === null) {
          await desk.reopen(id)
          return reply.code(500).send({ error: "save_failed" })
        }
        await desk.setApplied(id, applied).catch(() => undefined)
        decision = { ...decision, applied }
        const url = action.kind === "file_bug" && applied === "done" ? deps.actions?.bugs?.filedUrl(action.draft) : null
        await runtime.record({ tool: "card_action", targets: actionTargets(action, fresh), summary: url ? `${cardActionLabel(action)}: ${url}` : cardActionLabel(action), result: applied })
      }
      if (decision.delivery?.state === "sending" && agent && answers) decision = { ...decision, delivery: await answers.send(decision, agent) }
      const chosen = chosenText(decision)
      const target = decision.about.workspaceId
      const leadPane = desk.data().paneId ?? ""
      const leadName = fresh.agents.find((candidate) => candidate.paneId === leadPane)?.name ?? LEAD_DEFAULT_NAME
      const note = answerNoteText(decision, chosen)
      // No message as the owner: a marked line, on Activity only, is the trace; the Lead chat stays silent.
      const stands = async (): Promise<void> => {
        if (target !== null && note !== null) await (deps.leadNote ?? deps.addNote)({ workspaceId: target, paneId: leadPane, name: leadName }, note)
        await deps.answered?.(decision).catch(() => undefined)
        await runtime.record({ tool: "answer", targets: cardTargets(decision), summary: `Decided: ${chosen} · ${decision.title}`, result: "answered" })
      }
      return tellLead(reply, fresh, decision, answerText(decision, answerWords(decision), option), { kind: "answer" }, stands, decision.delivery === undefined)
    }),
  )

  // A phone may only touch a set the lead asked, and never pick an option that acts.
  const setDeviceRefused = (request: FastifyRequest, cards: readonly Decision[]): boolean => deps.fromDevice?.(request) === true && cards.some((card) => !isLeadCard(card, desk.data().paneId))

  // The owner's pick on one question of an open set: kept as a draft on the card; nothing is sent and nobody is told.
  app.post("/api/lead-desk/sets/:id/draft", { bodyLimit: ANSWER_BODY }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const clear = body.clear === true
    const typed = body.option === undefined || body.option === null
    const option = clear || typed ? null : body.option
    const shown = clear ? "" : typed ? cleanAnswerText(body.text) : body.text
    if (typeof body.cardId !== "string" || (option !== null && (typeof option !== "number" || !Number.isInteger(option))) || typeof shown !== "string") return reply.code(400).send({ error: "invalid_body" })
    const id = stringParam(request, "id")
    const set = desk.data().sets.find((one) => one.id === id)
    if (!set) return reply.code(404).send({ error: "not_found" })
    if (setDeviceRefused(request, desk.data().decisions.filter((card) => card.setId === id))) return reply.code(403).send({ error: "forbidden" })
    const device = deps.deviceName?.(request)
    const saved = await desk.setDraft(id, body.cardId, { option, shown, at: new Date(deps.now()).toISOString(), ...(clear ? { clear: true as const } : {}), ...(device === undefined ? {} : { device }) })
    if (!saved.ok) return reply.code(refusedStatus(saved.error)).send({ error: saved.error })
    return reply.code(200).send({ decision: saved.decision })
  })

  // Sends the set: every draft becomes an answer at once and goes in the space's decisions file; the agents that asked get one
  // recap each (as an answer goes to one agent) and the lead one message. A second send finds the set sent and is refused.
  // early: send with questions unanswered; they close as unanswered.
  app.post("/api/lead-desk/sets/:id/send", { bodyLimit: SMALL_BODY }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
      const id = stringParam(request, "id")
      const set = desk.data().sets.find((one) => one.id === id)
      if (!set) return reply.code(404).send({ error: "not_found" })
      if (setDeviceRefused(request, desk.data().decisions.filter((card) => card.setId === id))) return reply.code(403).send({ error: "forbidden" })
      const at = new Date(deps.now()).toISOString()
      const answers = runtime.answers
      const agentOf = (recipient: SetRecipient): SnapshotAgent | undefined => fresh.agents.find((candidate) => candidate.paneId === recipient.about.paneId)
      const deliveries: Record<string, DecisionDelivery> = {}
      for (const recipient of set.recipients) {
        if (recipient.about.paneId !== null && answers) deliveries[recipient.about.paneId] = fateDelivery(answers.fate(recipient.about, agentOf(recipient)), at)
      }
      const sent = await desk.submitSet(id, { at, early: readBoolean(request.body, "early") === true, deliveries })
      if (!sent.ok) return reply.code(sent.error === "not_found" ? 404 : 409).send({ error: sent.error, ...(sent.unanswered === undefined ? {} : { unanswered: sent.unanswered }) })
      let { set: done } = sent
      const recap = done.recap ?? ""
      for (const card of sent.cards) if (card.answer !== null) await deps.answered?.(card).catch(() => undefined)
      await runtime.record({ tool: "answer", targets: [], summary: `Decided: ${recap.split("\n")[0] ?? done.title}`, result: "answered" })
      // "sending" is saved before it is typed, so never twice.
      for (const recipient of done.recipients) {
        const agent = agentOf(recipient)
        if (recipient.delivery?.state !== "sending" || !agent || !answers) continue
        const delivery = await answers.sendSet(done, recipient, agent)
        done = { ...done, recipients: done.recipients.map((one) => (one.about.paneId === recipient.about.paneId ? { ...one, delivery } : one)) }
      }
      const told = await tellLeadSet(fresh, done)
      return reply.code(200).send({ set: done, told })
    }),
  )

  // An answer that didn't (or may not have) reached its agent goes to the lead instead, once, on the owner's word.
  app.post("/api/lead-desk/decisions/:id/to-lead", { bodyLimit: SMALL_BODY }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      if (deviceRefused(request)) return reply.code(403).send({ error: "forbidden" })
      const id = stringParam(request, "id")
      const decision = desk.data().decisions.find((candidate) => candidate.id === id)
      if (!decision) return reply.code(404).send({ error: "not_found" })
      const dropped = decision.delivery
      const failed = dropped?.state === "dropped" || (dropped?.state === "unsure" && dropped.viaLead !== true)
      if (!dropped || !failed || decision.answer === null) return reply.code(409).send({ error: "not_dropped" })
      const data = desk.data()
      const lead = fresh.agents.find((candidate) => candidate.paneId === data.paneId && candidate.workspaceId === data.workspaceId)
      if (!lead) return reply.code(409).send({ error: "lead_not_running" })
      const at = new Date(deps.now()).toISOString()
      const saved = await desk.setDelivery(id, { state: "sending", at, viaLead: true }, [dropped.state]).catch(() => null)
      if (saved === null) return reply.code(500).send({ error: "save_failed" })
      if (!saved) return reply.code(409).send({ error: "not_dropped" })
      const sent = await deps.send(lead, toLeadText(decision, answerWords(decision), decision.answer.option), { kind: "answer" })
      const after: DecisionDelivery = sent.ok ? { state: "sent", at, viaLead: true } : sent.status === 502 ? { state: "unsure", at, viaLead: true } : dropped
      await desk.setDelivery(id, after, ["sending"]).catch(() => false)
      return sent.ok ? reply.code(200).send({ told: true }) : reply.code(sent.status).send({ error: sent.error })
    }),
  )

  // A dropped answer waits again and goes once the agent takes messages; checked again then, so an ended agent drops it again.
  // Never an unsure one: it may have arrived.
  app.post("/api/lead-desk/decisions/:id/retry", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    const id = stringParam(request, "id")
    const decision = desk.data().decisions.find((candidate) => candidate.id === id)
    if (!decision) return reply.code(404).send({ error: "not_found" })
    if (decision.delivery?.state !== "dropped" || decision.delivery.viaLead === true || decision.answer === null) return reply.code(409).send({ error: "not_dropped" })
    const saved = await desk.setDelivery(id, { state: "queued", at: new Date(deps.now()).toISOString() }, ["dropped"]).catch(() => null)
    if (saved === null) return reply.code(500).send({ error: "save_failed" })
    return saved ? reply.code(204).send() : reply.code(409).send({ error: "not_dropped" })
  })

  // Closes a card without an option and tells the lead, once. A card an agent raised tells that agent too, once, as an answer goes.
  app.post("/api/lead-desk/decisions/:id/dismiss", { bodyLimit: SMALL_BODY }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      if (deviceRefused(request)) return reply.code(403).send({ error: "forbidden" })
      const id = stringParam(request, "id")
      const at = new Date(deps.now()).toISOString()
      const card = desk.data().decisions.find((candidate) => candidate.id === id)
      if (card?.setId !== undefined) return reply.code(409).send({ error: "in_set" })
      const answers = runtime.answers
      const agent = card?.about.paneId ? fresh.agents.find((candidate) => candidate.paneId === card.about.paneId) : undefined
      const fate = card && answers && tellsRaiser(card, "dismissed") ? answers.fate(card.about, agent) : null
      const closed = await desk.close(id, { how: "dismissed", at }, fate === null ? undefined : fateDelivery(fate, at))
      if (!closed.ok) return reply.code(refusedStatus(closed.error)).send({ error: closed.error })
      let { decision } = closed
      if (decision.delivery?.state === "sending" && agent && answers) decision = { ...decision, delivery: await answers.send(decision, agent) }
      // Once the agent is told, the dismissal stands even when the lead can't be.
      return tellLead(reply, fresh, decision, dismissText(decision), { kind: "dismiss" }, async () => undefined, decision.delivery === undefined)
    }),
  )

  // The owner acts on a step of a space's plan: approve a gate or skip. The step is found by its text.
  // The plan changes first, once; then the lead is told in one line, through the desk's notice path (the shared guard,
  // a fresh look at the lead, never twice). A repeat finds the step already changed and is refused, so it tells nothing.
  const planErrorStatus: Record<string, number> = { no_plan: 404, no_step: 404 }
  app.post("/api/lead-desk/plan/:space/:action", { bodyLimit: SMALL_BODY }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh): Promise<FastifyReply> => {
      const plans = deps.plans
      const action: unknown = stringParam(request, "action")
      const body: unknown = request.body
      const text = isRecord(body) && typeof body.text === "string" ? body.text : ""
      const space = fresh.spaces.find((one) => one.id === stringParam(request, "space") && one.id !== desk.data().workspaceId)
      if (!plans || !isPlanAction(action) || text === "" || text.length > 200) return reply.code(400).send({ error: "invalid_body" })
      if (!space) return reply.code(404).send({ error: "no_space" })
      const done = plans.mark(space.id, text, action)
      if (!done.ok) return reply.code(planErrorStatus[done.error] ?? 409).send({ error: done.error })
      const step = done.plan.items.find((item) => item.text === text)
      if (step) runtime.notice(planActionLine(action, step, space.label))
      return reply.code(200).send({ plan: done.plan })
    }),
  )

  return { scheduled }
}
