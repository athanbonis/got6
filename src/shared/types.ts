import type { ArtifactLink } from "./artifactLinks.js"
import type { RecordCheck } from "./recordCheck.js"
import type { AttachedFile } from "./attachedFiles.js"
import type { SpendCapCard } from "./spendCap.js"
import type { AvatarChoice } from "./avatars.js"
import type { PresenceView } from "./presence.js"
import type { Got6NoteKind } from "./got6Notes.js"
import type { LeadDeskView } from "./leadDesk.js"
import type { UpdateView } from "./update.js"
import type { PastedRange } from "./pastedText.js"
import type { AutoLinkView } from "./autoLinks.js"
import type { SpaceLink } from "./spaceAbout.js"
import type { TopicVersion } from "./topicHistory.js"
import type { SpaceGroup } from "./spaceGroups.js"
import type { SpacePlan } from "./leadPlan.js"
export type AgentStatus = "idle" | "working" | "blocked" | "done" | "unknown"

// One of the lead's messages held for an agent: the first line, capped.
export interface QueuedPreview {
  text: string
  at: string
}

// A follow-up still waiting: its line ("After Ana finishes (success) → message Bob") and the message, capped.
export interface PendingFollowUp {
  id: string
  line: string
  message: string
  // Finished while the lead is paused; goes once it is resumed.
  held?: boolean
}

// A job an agent finished: the time and first words of its last reply. The agent may be gone.
export interface FinishedJob {
  // The reply's id.
  id: string
  paneId: string
  name: string
  at: string
  // The reply's first lines, markdown and all; "" when it says nothing but its digest.
  said: string
}

// A PR of a space as Got6 last saw it. unknown: not looked up yet. Closed ones are left out.
export interface SpacePr {
  label: string
  url: string
  title?: string
  state: "review" | "approved" | "draft" | "merged" | "unknown"
}

// The owner's last answer on whether a project is finished, and the PRs shown then.
export interface SpaceFinish {
  said: "finished" | "keep"
  seen: string[]
}

export interface Space {
  id: string
  label: string
  // The folder new agents start in; null when the app knows none.
  homeFolder: string | null
  // "repo · branch" or "repo" for homeFolder.
  homeLabel: string | null
  // "org/repo" when homeFolder's origin is a GitHub remote; left out otherwise.
  github?: string
  // A short line the owner wrote; "" when none.
  topic: string
  links: SpaceLink[]
  // Links Got6 added from agents' replies, and those folded under "More"; left out when none.
  autoLinks?: AutoLinkView[]
  moreLinks?: AutoLinkView[]
  // When Got6 last wrote the topic from PR states; left out when the owner wrote it.
  topicAutoAt?: string
  // Earlier topics, newest first, for "Restore previous"; left out when none.
  topicHistory?: TopicVersion[]
  // One emoji shown before the name; left out when none.
  emoji?: string
  // The home folder is a clone in Got6's managed folder; left out otherwise.
  managed?: boolean
  // A plain folder in Got6's spaces folder, no repo (Spaces as folders): agents start in it, no worktree. Left out otherwise.
  folderSpace?: boolean
  // The lead's plan for this space today (set_plan); left out when none.
  plan?: SpacePlan
  // Its PRs, for the shell view; left out while an agent is there and when none.
  prs?: SpacePr[]
  // Left out when the owner said neither Finished nor Keep.
  finish?: SpaceFinish
  // Follow-ups waiting that involve this space ("after X: send Y"); left out when none.
  followUps?: PendingFollowUp[]
  // Jobs its agents finished in the last day, newest first, agents gone since included; left out when none.
  finished?: FinishedJob[]
  // A plain-folder space's attached repos (Spaces as folders); left out when none.
  attachedRepos?: { id: string; name: string; path: string; github?: string }[]
  // org/repo being cloned for this space now (the lead's attach_repo); left out when none.
  cloning?: string[]
  // Other repos the space's new agents get a worktree in; left out when none.
  extraRepos?: string[]
  // Who left start limits here (such as "<extension> <action>"); left out when none.
  limitedBy?: string
  // The Lead desk's own space; left out otherwise.
  leadDesk?: boolean
  // The owner turned "Hand over at 85% context" off here; left out while on.
  autoHandoverOff?: true
  // The space's own daily token limit for the spending warning; left out when it uses the global one.
  spendLimit?: number
}

// A worktree Got6 made for an agent in one of its space's extra repos.
export interface AgentExtraWorktree {
  repo: string
  folder: string
  branch: string
  // The branch existed before; it is never deleted.
  reused: boolean
}

// An extra repo that got no worktree when the agent started.
export interface AgentSkippedRepo {
  repo: string
  reason: string
}

export interface Agent {
  paneId: string
  tabId: string
  workspaceId: string
  name: string
  agentType: string
  status: AgentStatus
  sessionId: string | null
  cwd: string
  managed: boolean
  gone: boolean
  // Types of the agent's running subagents, oldest first.
  subagents: string[]
  // The same helpers with what each does and its model, when known. Left out when none run.
  helpers?: AgentHelper[]
  // The agent's own step list (Claude's todo list) as last written; left out when it has none.
  steps?: AgentSteps
  usage: AgentUsage | null
  // Works as a lead that hands longer work to background helpers.
  delegate: boolean
  // The model to show: what the agent reports, unless the owner chose another one since; else the chosen model's label.
  model: string | null
  // The effort level Got6 set, as its label; null or left out means the agent's own default. The agent does not report it.
  effort?: string | null
  // The picked avatar or initials; null means the default picked from the name.
  avatar: AvatarChoice | null
  // The git checkout the agent works in; null when none, left out when not looked up.
  folder?: AgentFolder | null
  // The open PR for the folder's branch; null when none, left out when not known.
  pr?: AgentPr | null
  // Its worktrees in the space's extra repos, and the repos skipped at start; each left out when none.
  extraWorktrees?: AgentExtraWorktree[]
  skippedRepos?: AgentSkippedRepo[]
  // The Lead desk's lead; left out for any other agent.
  deskLead?: boolean
  // Marked "mine" by the owner: the lead may only read it. Left out when not.
  mine?: boolean
  // The added account it runs on (multiple accounts, beta); left out on the default account.
  account?: string
  // A handover to a fresh session under way; left out when none.
  handover?: AgentHandover
  // The lead's message waiting until this agent is idle; left out when none.
  leadQueued?: { text: string; at: string }
  // All the lead's messages waiting for this agent, oldest first, short previews; left out when none.
  leadQueue?: QueuedPreview[]
  // Stopped at its usage limit and goes on by itself at this time (null: not known yet); left out otherwise.
  limitWait?: { id: string; at: string | null }
  // Its process was stopped after a while idle; its next message resumes the same session. savedBytes: its memory just
  // before it stopped, null when that could not be read. Left out when awake.
  sleeping?: { savedBytes: number | null; afterMinutes?: number }
  // A heavy command (test run, build, install) of this agent waits for a free slot; left out when none does.
  queued?: AgentQueued
}

// command: the heavy part, cut short. at: when the wait began. waitingFor: names of the agents holding the slots.
export interface AgentQueued {
  command: string
  at: string
  waitingFor: string[]
  busy: number
  slots: number
}

// asking: waiting for the notebook reply; choose: the owner picks hand over as it is or cancel; starting: the new session is starting.
export interface AgentHandover {
  phase: "asking" | "choose" | "starting"
  // Why the owner must choose; left out otherwise.
  reason?: "timeout" | "empty"
  // The session it ends and the messages the chat folds away so far; the 👍 on the last reply the owner sees still works.
  sessionId?: string
  foldIds?: string[]
  // A message typed meanwhile waits for the new session, so a 👍 on an older reply is no longer the latest.
  held?: true
}

export interface AgentFolder {
  repo: string
  branch: string | null
  isWorktree: boolean
}

export interface AgentPr {
  number: number
  title: string
  // Built by the server from the repo and number.
  url: string
  isDraft: boolean
}

export interface ModelOption {
  id: string
  label: string
}

// One effort level an agent kind offers, such as "high".
export type EffortOption = ModelOption

// Times are epoch milliseconds.
export interface AgentUsage {
  // The percent as the agent itself shows it; contextCompactAt is where it compacts, in percent of the same window, when known.
  contextPercent: number | null
  contextSize: number | null
  contextCompactAt: number | null
  at: number
}

export interface LimitWindow {
  percent: number
  resetsAt: number
}

export type LimitWindowName = "fiveHour" | "sevenDay"

export interface UsageLimits {
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
  at: number
  // Whose plan the limits are, from the reporting agent's adapter; null when unknown.
  owner: string | null
}

// One account's plan usage: owner is the account label shown, problem a plain note when its login cannot be used.
export interface AccountUsage extends UsageLimits {
  problem: string | null
}

export type UsageAlert =
  | { id: string; kind: "context"; paneId: string; workspaceId: string; agentName: string; threshold: number; at: number }
  | { id: string; kind: "limit"; window: LimitWindowName; owner?: string | null; threshold: number; at: number }

interface MessageBase {
  id: string
  workspaceId: string
  paneId: string
  agentName: string
  agentType: string
  at: string
}

export type Message =
  // standup: one of the prompts a $standup sent to every idle agent; older lines have none.
  // images: ids of attached images, in the order sent. files: name and size of the attached non-pictures among them (display only).
  // command: one of the agent's own commands, typed as written; it may not start a turn, so no reply is expected.
  // lead: sent by the Lead desk's lead (its name then), not typed by the owner.
  // pastes: where long pastes sit in the text; the chat shows them collapsed.
  // source "got6": Got6 typed it into the lead itself (noteKind says what); ownerText: the owner's words in it;
  // line: the owner's chat shows it as this short system line (a follow-up or scheduled job).
  // talk: said to the lead in Talk mode (beta).
  // device: typed on a paired device (its name then), not on this computer.
  // pickup: the agent reports when it takes this prompt in; taken: it has. Without pickup the check marks go by status and replies.
  | (MessageBase & { kind: "prompt"; text: string; queued: boolean; replyTo?: string; standup?: boolean; images?: string[]; files?: AttachedFile[]; command?: boolean; lead?: string; pastes?: PastedRange[]; watchdog?: boolean; system?: boolean; source?: "got6"; noteKind?: Got6NoteKind; ownerText?: string; line?: string; talk?: boolean; device?: string; pickup?: boolean; taken?: boolean })
  // sessionId: the agent session that wrote it, when known; older lines have none.
  // interim: written while the agent still had helpers running.
  // activity: the turn id of its "What it did" log; only agents Got6 runs itself have one.
  // spaces: ids of the spaces the lead's tool calls touched in the turn this reply ends, reads included; older replies have none (the chat then falls back to the Done feed).
  // updated: chips an earlier message in the chat showed (as they open) for files this turn wrote; shown again under the reply, marked.
  // quiet: the lead's marker alone, answering only Got6's notes (src/shared/quietReply.ts): kept, never shown in chat. heard: what those notes said (quietHeard).
  // artifacts: claude.ai artifacts the turn created or updated (Claude agents); shown as link cards under the reply.
  | (MessageBase & { kind: "reply"; text: string; transcriptPath: string; replyTo?: string; sessionId?: string; interim?: boolean; activity?: string; quiet?: boolean; heard?: string; spaces?: string[]; checked?: RecordCheck; updated?: string[]; artifacts?: ArtifactLink[] })
  | (MessageBase & { kind: "blocked" })

export type ReactionEmoji = "👍" | "✅"

export const REACTION_EMOJIS: readonly ReactionEmoji[] = ["👍", "✅"]

export interface Reaction {
  messageId: string
  emoji: ReactionEmoji
  at: string
}

// A line in the message log that is not a message.
export interface StoredReaction extends Reaction {
  kind: "reaction"
  id: string
}

// The lead's reaction on the owner's own message, instead of a reply that only says "got it" (src/shared/leadReact.ts).
// Its own kind, so it can never count as the owner's 👍 go-ahead or ✅.
export type LeadReactionEmoji = "👍" | "👀" | "✅"

export const LEAD_REACTION_EMOJIS: readonly LeadReactionEmoji[] = ["👍", "👀", "✅"]

export interface LeadReaction {
  messageId: string
  emoji: LeadReactionEmoji
  at: string
}

export interface StoredLeadReaction extends LeadReaction {
  kind: "lead_reaction"
  id: string
}

// A line in the message log: the agent took this prompt in.
export interface StoredPickup {
  kind: "pickup"
  id: string
  messageId: string
  at: string
}

// A quiet system line in a channel; never a message, so it is never unread, notified or waited on.
export interface Note {
  kind: "note"
  id: string
  workspaceId: string
  paneId: string
  agentName: string
  text: string
  at: string
  // The "New shift" divider of a handover to a fresh session; left out otherwise.
  shift?: true
  // A line for one of the lead's own actions ("Sent to …", "Started …"); the Lead chat leaves it out.
  leadAction?: true
  // A handover or compaction whose notebook was saved; the chat shows one line with an "Open notebook" link.
  handover?: NoteHandover
  // A note about a scheduled job; the chat shows Pause and Delete on it.
  job?: NoteJob
  // The agent stopped at its usage limit; the chat offers Cancel while that wait (Agent.limitWait) is still there.
  limit?: { id: string }
}

export interface NoteJob {
  id: string
}

// tokens: the context size of the reading that triggered it; null when none was known.
export interface NoteHandover {
  // "ask" is the "Asked X to update its notebook" note, which the chat folds into the handover line.
  kind: "handover" | "compact" | "ask"
  tokens: number | null
  // Messages the line folds away (the ask, the notebook reply, the first message to the new session); only those known.
  foldIds?: string[]
  // The session the handover ended; a reply it wrote still takes a 👍, which goes to the new session. Left out in older notes.
  sessionId?: string
  // The session it started, saved when Got6 first sees it; left out until then. With sessionId it chains Got6's handovers.
  toSessionId?: string
  // Why a handover that went through was not a good one; the lead's chat shows its line only then. Left out when it
  // was good, and in notes from before this was kept.
  // cut: the notebook was too long and got shortened. odd: the reply had none of the notebook's headings.
  // old: no new notebook came, so an older one was used. none: there was no notebook.
  issue?: HandoverIssue
}

export type HandoverIssue = "cut" | "odd" | "old" | "none"

// Where the messages in the state stop being complete: the time of the oldest one with none missing after it.
// all: across every space, null when nothing is missing; spaces: only spaces with older messages left out.
export interface HistoryStarts {
  all: string | null
  spaces: Record<string, string>
}

// Older messages, oldest first; more: still older ones exist.
export interface MessagePage {
  messages: Message[]
  more: boolean
}

export interface AppState {
  engineUp: boolean
  // False when this page runs on another device; the PC-only buttons are hidden then. Left out by older servers.
  onHost?: boolean
  // Other pages in use (src/shared/presence.ts); left out by servers without it.
  presence?: PresenceView
  // Agents sleeping now and the memory their stopped processes held; left out when none sleep. unknown: sleepers with no reading.
  hibernated?: { count: number; savedBytes: number; unknown: number }
  // In the sidebar's order.
  spaces: Space[]
  agents: Agent[]
  // Not every stored message: the newest ones, each pane's first and latest ones and the newest unread ones.
  messages: Message[]
  // Unread agent messages per space id, counted over every stored message.
  unread: Record<string, number>
  // When each space was last seen, by space id.
  readState: Record<string, string>
  // A space with no read state counts as seen up to here; null: none is seen.
  readCutoff: string | null
  history: HistoryStarts
  reactions: Reaction[]
  // The lead's reactions on the owner's messages.
  leadReactions: LeadReaction[]
  me: { displayName: string; avatar: AvatarChoice | null }
  // The most recent report from any agent.
  // One entry per known account, in a stable order.
  accounts: AccountUsage[]
  alerts: UsageAlert[]
  // The models each agent type offers, by agent type.
  models: Record<string, ModelOption[]>
  // The effort levels each agent type offers, by agent type; a type without any is left out or empty.
  efforts?: Record<string, EffortOption[]>
  // What kind of agent each agent type is, by agent type.
  kinds: Record<string, string>
  // The agent types a new agent can start as on this machine; left out by older servers.
  startKinds?: string[]
  // The agent types still in beta; left out by older servers.
  betaKinds?: string[]
  // What each agent type can do, for the Settings page; left out by older servers.
  kindFacts?: Record<string, KindFacts>
  notes: Note[]
  // Sidebar sections, in the owner's order.
  groups: SpaceGroup[]
  // gh is missing or not signed in, so no PRs are shown.
  prsNeedSignIn?: boolean
  // Tool calls waiting for the owner's Allow or Deny; only an engine that asks Got6 sends them.
  permissions?: PendingPermission[]
  // Agents paused at their daily token cap, waiting for the owner on the deck; left out by older servers.
  spendCaps?: SpendCapCard[]
  // Lead desk: the desk, its lead and the Decision cards; left out by older servers.
  leadDesk?: LeadDeskView
  // The update notice; left out by older servers and in tests.
  update?: UpdateView
}

// A tool call an agent wants to make, waiting for Allow or Deny.
export interface PendingPermission {
  id: string
  paneId: string
  toolName: string
  // What the call does, in one line, e.g. the command or file; may be empty.
  description: string
  at: number
  // The agent's own Auto check blocked it first: who (the product's name) and why. Allow lets that one call run.
  blocked?: BlockedBy
  // Offered as "Don't ask again": the rule saved for the agent's space (e.g. Bash(npm test:*)). Absent: Allow once only.
  rule?: string
}

// A space's saved "Don't ask again" rules (GET /api/spaces/:id/allow-rules).
export interface AllowRulesView {
  rules: string[]
}

export interface BlockedBy {
  by: string
  reason: string
}

export interface TranscriptItem {
  role: "user" | "assistant" | "tool"
  text: string
}

export const SUPPORTED_AGENT_TYPES: readonly string[] = ["claude", "antigravity", "codex", "kimi", "grok"]

// Types whose adapter can start the agent in its own git worktree.
export const WORKTREE_AGENT_TYPES: readonly string[] = ["claude", "antigravity", "codex", "kimi", "grok"]

// A worktree Got6 created for an agent, as the end and close dialogs show it.
export interface WorktreeInfo {
  paneId: string
  agentName: string
  branch: string
  // null: it is already gone.
  path: string | null
  removable: boolean
  // Why it would be kept, as "has uncommitted changes"; null when removable or gone.
  reason: string | null
  // Whether "Remove anyway" may be offered.
  canForce: boolean
  // Ending it saves the worktree to a kept ref and always removes it: the dialog shows a note, no choice. Absent for agents marked
  // "mine" and agents in a shared tab, which keep the choice.
  retire?: boolean
}

export const REPLY_INSTRUCTION: string = [
  "Reply the way you would to your tech lead on Slack: a few short sentences in plain language.",
  "Say what is done (with the full link to anything you created or changed: a PR, a Slack draft or message, a ticket, a document), mention anything you assumed, and end with a question if you need something from me.",
  "No headings or labels. When you list several things, use a short bullet list (one line each); otherwise plain sentences. Eight short lines at most.",
  "Stop every dev server, demo or long-running process you start once the check is done; never leave one running when you finish.",
].join("\n")

export const DELEGATE_INSTRUCTION: string =
  "Work like a lead with a small team. If this needs more than a quick answer, hand it to a background sub-agent (three at most at once) and reply right away with what you started and what you expect back. When a sub-agent finishes, check its work yourself before you tell me, then tell me in a short message. Keep doing quick things yourself."

export const STANDUP_PROMPT: string = "Quick stand-up: in one or two sentences, where are you right now and is anything blocking you?"

// One step as the agent wrote it.
export interface StepItem {
  text: string
  state: "done" | "now" | "open"
}

// done of total steps; now is the step in progress; grewFrom is the size the list had before it grew.
export interface AgentSteps {
  done: number
  total: number
  now?: string
  // The steps themselves, in order; left out when the agent's tool gave only counts.
  items?: StepItem[]
  grewFrom?: number
  // When the list was last written (ms); a running job ignores a list older than its turn.
  at?: number
}

// A running helper. task is a short description (never the prompt); model is set only when its call chose one.
export interface AgentHelper {
  id: string
  // A named helper type (such as "Explore"), when the call gave one.
  type?: string
  task?: string
  model?: string
}

// Got6 features an agent kind takes part in, beyond what every kind gets.
export const KIND_FEATURES = ["subagentModel", "helperCap", "cacheTtl", "keepGoing", "autocompact", "autoHandover", "stepList", "chrome", "artifacts"] as const
export type KindFeature = (typeof KIND_FEATURES)[number]

// What one agent kind can do, read from its adapter, for the Settings page.
export interface KindFacts {
  label: string
  installed: boolean
  beta: boolean
  models: string[]
  efforts: string[]
  // Who makes its worktree; null when it has none.
  worktree: "agent" | "got6" | null
  planUsage: boolean
  commands: boolean
  images: boolean
  got6Tools: boolean
  honours: KindFeature[]
  // Kinds with claude.ai artifacts: why its agents have none now, in plain words; null when they get them.
  artifactsOff?: string | null
}
