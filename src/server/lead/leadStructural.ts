import { isRecord } from "../../shared/guards.js"
import { LEAD_DEFAULT_NAME } from "../../shared/leadDesk.js"
import type { NewDoneEntry } from "../../shared/leadDone.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { RouteCall } from "./leadAgents.js"
import type { SendLimiter } from "./leadTasks.js"

// Lead desk, clone plan steps 4–6: what the lead's structural tools share. Each change goes through the owner's own route
// (with its guard and checks), counts in the structural bucket and the send guard, and is logged to the Done feed and
// in the desk and target chats. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]

// The lead's tiers, per tool. Route guards hold each line; the prompt only repeats them.
// read: no change. just_do: done and logged. card: only as a Decision card. A tool may still refuse one case to Decisions.
export type LeadTier = "read" | "just_do" | "card"
export const LEAD_TOOL_TIERS: Readonly<Record<string, LeadTier>> = {
  status: "read",
  read_reply: "read",
  read_conversation: "read",
  decide: "just_do",
  withdraw: "just_do",
  annotate: "just_do",
  send_task: "just_do",
  ask_review: "just_do",
  cancel_queued: "just_do",
  start_agent: "just_do",
  end_agent: "just_do",
  // Drafts only; filing is its own card (file_bug).
  draft_bug_report: "just_do",
  // Waits until every other agent is idle and never cuts one off unless forced; work cut off is told to continue.
  restart_got6: "just_do",
  create_space: "just_do",
  rename: "just_do",
  set_space_about: "just_do",
  space_link: "just_do",
  delete_space: "card",
  group: "just_do",
  agent_setting: "just_do",
  acknowledge: "just_do",
  attach_repo: "just_do",
  detach_repo: "just_do",
  // Only a timed message to the lead itself, at most 5 active; the owner sees a note and can pause or delete it.
  schedule_job: "just_do",
  // A message to an agent or the lead once an agent or GitHub run finishes; at most 10 waiting; the owner sees it in the Scheduler list and can cancel it.
  follow_up_job: "just_do",
  // Lists, pauses, resumes or deletes only the lead's own jobs and follow-ups; owner-made jobs are never touched.
  scheduled_jobs: "just_do",
  // The lead's own plan for a space, shown in its progress panel; changes nothing else.
  set_plan: "just_do",
  // Saves a draft theme only; the owner previews and applies it in Settings.
  make_theme: "just_do",
  note_style: "just_do",
  // The owner's own profile fields, a partial update; the owner can edit them in Settings.
  set_owner_profile: "just_do",
  // Text files in a plain space's notes and docs folders only; logged on Done.
  write_note: "just_do",
  // An emoji on the owner's own latest message; shown under it, changes nothing else.
  react: "just_do",
  // Read only: the record's files and git at a release ref.
  search_record: "read",
}

export const STRUCTURAL_PER_HOUR = 10
export const STRUCTURAL_WINDOW_MS = 60 * 60_000

export type StructuralCheck = { ok: true } | { ok: false; error: string }

export interface StructuralLimiter {
  check(): StructuralCheck
  record(): void
}

// In memory: a restart starts the count again.
export function createStructuralLimiter(now: () => number = Date.now): StructuralLimiter {
  let made: number[] = []
  const recent = (): number[] => {
    const since = now() - STRUCTURAL_WINDOW_MS
    made = made.filter((at) => at > since)
    return made
  }
  return {
    check: () => (recent().length >= STRUCTURAL_PER_HOUR ? { ok: false, error: `Limit reached: ${STRUCTURAL_PER_HOUR} space and agent changes an hour. Wait, or put it on Decisions.` } : { ok: true }),
    record: () => {
      recent().push(now())
    },
  }
}

export type ChangeResult = { ok: true; text: string } | { ok: false; error: string }

export interface StructuralDeps {
  // The owner's own routes, with the session cookie.
  route: RouteCall
  // A refusal when the lead is paused or replaced; null when it may act.
  active: () => string | null
  leadPaneId: () => string | null
  deskWorkspaceId: () => string | null
  isMine: (agent: SnapshotAgent) => boolean
  sends: SendLimiter
  structural: StructuralLimiter
  note: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  done: (entry: NewDoneEntry) => Promise<void>
}

export const DESK_REFUSAL = "That is the Lead desk; it is not yours to change."

// A space by name (or id), never the desk.
export function findSpace(snapshot: EngineSnapshot, deskWorkspaceId: string | null, name: unknown): { ok: true; space: EngineSpace } | { ok: false; error: string } {
  if (typeof name !== "string" || name.trim() === "" || name.length > 100) return { ok: false, error: "space: the space's name, from status." }
  const wanted = name.trim().toLowerCase()
  const space = snapshot.spaces.find((candidate) => candidate.id === name.trim() || candidate.label.toLowerCase() === wanted)
  if (!space) return { ok: false, error: `No space "${name.trim()}". Call status for the names.` }
  if (space.id === deskWorkspaceId) return { ok: false, error: DESK_REFUSAL }
  return { ok: true, space }
}

const ROUTE_ERRORS: Readonly<Record<string, string>> = {
  busy: "Got6 is busy. Try again in a moment.",
  standup: "Got6 is busy. Try again in a moment.",
  not_found: "It is gone. Call status.",
  name_taken: "That name is taken. Pick another.",
  bad_name: "That name can't be used: letters, digits, spaces, dots and dashes.",
  bad_emoji: "emoji: one emoji, or empty for none.",
  bad_topic: "topic: one line, up to 200 characters.",
  too_many_links: "links: at most 12.",
  bad_label: "links: each label up to 40 characters.",
  bad_url: "links: each url must be http(s), or an absolute path to an existing .html page in a space or agent folder (no dot folders).",
  too_many: "Too many. Put it on Decisions.",
  bad_repo: "repo: a GitHub org/repo.",
  cloning: "That repo is being cloned now. Try again in a minute.",
  other_remote: "A different repo already has that folder. Put it on Decisions.",
  auth: "git can't sign in to that repo. Put it on Decisions.",
  clone_failed: "The clone failed. Put it on Decisions.",
  not_folder_space: "That space is not a plain folder space, so it can't take repos.",
  no_git: "Creating a repo needs git, and git is not on PATH here. Nothing changed; tell the owner.",
  exists: "A folder with that name is already in Got6's repos folder and is not a git repo. Pick another name.",
  init_failed: "git could not create the repo; nothing was kept. Tell the owner.",
  agent_busy: "That agent is working. Try after its reply.",
  changed: "That agent changed meanwhile. Call status.",
  unsupported_agent: "That agent's kind can't do that.",
  bad_model: "model: one of its kind's models.",
  bad_effort: "effort: one of its kind's effort levels.",
  mine: "That agent is marked mine by the owner; put it on Decisions.",
}

export function routeErrorText(status: number, body: unknown): string {
  const code = isRecord(body) && typeof body.error === "string" ? body.error : null
  const text = (code !== null ? ROUTE_ERRORS[code] : undefined) ?? `Not done (${code ?? status}). Don't retry at once; tell the owner.`
  const index = isRecord(body) && typeof body.index === "number" && Number.isInteger(body.index) && body.index >= 0 ? body.index : null
  return code === "bad_url" && index !== null ? `Link ${index + 1}: ${text}` : text
}

export function leadNameIn(snapshot: EngineSnapshot, leadPaneId: string | null): string {
  return snapshot.agents.find((agent) => agent.paneId === leadPaneId)?.name ?? LEAD_DEFAULT_NAME
}

export interface Structural {
  // Both buckets; a refusal or null.
  limited(): string | null
  // Counted, logged, and a line in the desk and, when given, the target's chat.
  made(snapshot: EngineSnapshot, entry: NewDoneEntry, target: { workspaceId: string; text: string } | null): Promise<void>
}

export function createStructural(deps: StructuralDeps): Structural {
  return {
    limited: () => {
      const inactive = deps.active()
      if (inactive !== null) return inactive
      const bucket = deps.structural.check()
      if (!bucket.ok) return bucket.error
      const sends = deps.sends.check("")
      return sends.ok ? null : sends.error
    },
    made: async (snapshot, entry, target) => {
      deps.structural.record()
      deps.sends.record("")
      await deps.done(entry).catch(() => undefined)
      const name = leadNameIn(snapshot, deps.leadPaneId())
      const paneId = deps.leadPaneId() ?? ""
      const desk = deps.deskWorkspaceId()
      if (desk !== null) await deps.note({ workspaceId: desk, paneId, name }, entry.summary).catch(() => undefined)
      if (target !== null && target.workspaceId !== desk) await deps.note({ workspaceId: target.workspaceId, paneId, name }, `${name} (lead): ${target.text}`).catch(() => undefined)
    },
  }
}
