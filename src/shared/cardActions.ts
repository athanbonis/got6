import { isRecord } from "./guards.js"
import { parseRepoSpec } from "./repoSpec.js"

// Lead desk: what an option on a card may do when the owner picks it. An allow-list; anything else is refused at decide.
// Got6 writes the option's label from the action, so the lead can't mislabel it. Agent-neutral.

export type CardAction =
  | { kind: "lead_messages"; workspaceId: string; space: string; on: boolean }
  // Only on: the lead may never take an agent back from the owner.
  | { kind: "mine"; paneId: string; agent: string; on: true }
  // Only on Got6's own card after the runaway guard paused the lead; the lead can't ask for it.
  | { kind: "resume_lead" }
  // Lets the lead clone this GitHub org/repo once (create_space or attach_repo); the clone's space starts untrusted.
  // space: the name the new space will get, only for the owner to read; the approval is by repo.
  | { kind: "clone"; repo: string; space?: string }
  // Files the lead's bug-report draft (draft_bug_report) as a GitHub issue, once, with the owner's own gh login.
  | { kind: "file_bug"; draft: string }
  // Lets the lead delete this space once (delete_space); its agents end, worktrees with work are kept.
  | { kind: "delete_space"; workspaceId: string; space: string }
  // Adds this GitHub org/repo to the space's Extra repos (cloned into Got6's folder); Got6 does it when the owner picks it.
  | { kind: "attach_repo"; workspaceId: string; space: string; repo: string }

// What the lead gives: a space or agent by name or id, found by Got6.
export type CardActionInput = { kind: "lead_messages"; space: string; on: boolean } | { kind: "mine"; agent: string; space: string | null } | { kind: "clone"; repo: string; space: string | null } | { kind: "file_bug"; draft: string } | { kind: "delete_space"; space: string } | { kind: "attach_repo"; space: string; repo: string }

// failed: the action ran and did not work (a bug report that gh could not file).
export type ApplyResult = "done" | "already" | "gone" | "failed"

const MAX_TARGET = 100
const DRAFT_ID = /^bug-[0-9a-f]{8}$/

export const CARD_ACTION_ERROR = 'options: an action is { kind: "lead_messages", space, on }, { kind: "mine", agent, space? } (mine only turns on), { kind: "clone", repo, space? } (a GitHub org/repo; space: the name the new space will get), { kind: "delete_space", space }, { kind: "attach_repo", space, repo } (a GitHub org/repo, for Extra repos) or { kind: "file_bug", draft } (the id draft_bug_report gave).'

// A bug-report draft id as draft_bug_report makes it; null for anything else.
export function bugDraftId(value: unknown): string | null {
  return typeof value === "string" && DRAFT_ID.test(value) ? value : null
}

function target(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.trim()
  return text === "" || text.length > MAX_TARGET ? null : text
}

// The bug-report draft a card's options would file, if any (the card shows it before the owner picks).
export function bugDraftOf(actions: readonly (CardAction | null)[] | undefined): string | null {
  for (const action of actions ?? []) if (action?.kind === "file_bug") return action.draft
  return null
}

// A GitHub org/repo in its short form; null for anything else.
export function cloneRepo(value: unknown): string | null {
  const spec = parseRepoSpec(value)
  return spec === null ? null : `${spec.org}/${spec.repo}`
}

export function checkCardActionInput(value: unknown): CardActionInput | null {
  if (!isRecord(value)) return null
  if (value.kind === "lead_messages") {
    const space = target(value.space ?? value.workspaceId)
    return space === null || typeof value.on !== "boolean" ? null : { kind: "lead_messages", space, on: value.on }
  }
  if (value.kind === "mine") {
    const agent = target(value.agent ?? value.paneId)
    if (agent === null || (value.on !== undefined && value.on !== true)) return null
    const given = value.space !== undefined && value.space !== null && value.space !== ""
    const space = given ? target(value.space) : null
    return given && space === null ? null : { kind: "mine", agent, space }
  }
  if (value.kind === "clone") {
    const repo = cloneRepo(value.repo)
    const given = value.space !== undefined && value.space !== null && value.space !== ""
    const space = given ? target(value.space) : null
    return repo === null || (given && space === null) ? null : { kind: "clone", repo, space }
  }
  if (value.kind === "file_bug") {
    const draft = bugDraftId(value.draft)
    return draft === null ? null : { kind: "file_bug", draft }
  }
  if (value.kind === "delete_space") {
    const space = target(value.space ?? value.workspaceId)
    return space === null ? null : { kind: "delete_space", space }
  }
  if (value.kind === "attach_repo") {
    const space = target(value.space ?? value.workspaceId)
    const repo = cloneRepo(value.repo)
    return space === null || repo === null ? null : { kind: "attach_repo", space, repo }
  }
  return null
}

export function cardActionLabel(action: { kind: "lead_messages"; space: string; on: boolean } | { kind: "mine"; agent: string } | { kind: "resume_lead" } | { kind: "clone"; repo: string; space?: string | null } | { kind: "file_bug"; draft: string } | { kind: "delete_space"; space: string } | { kind: "attach_repo"; space: string; repo: string }): string {
  if (action.kind === "mine") return `Mark ${action.agent} as mine`
  if (action.kind === "resume_lead") return "Resume the lead"
  if (action.kind === "clone") return `Let the lead clone ${action.repo}${action.space ? ` for a project named ${action.space}` : ""}`
  if (action.kind === "file_bug") return `File bug report ${action.draft}`
  if (action.kind === "delete_space") return `Let the lead delete project ${action.space}`
  if (action.kind === "attach_repo") return `Add ${action.repo} to ${action.space}'s Extra repos`
  return action.on ? `Let the lead message agents in ${action.space}` : `Stop the lead messaging agents in ${action.space}`
}

// Only turning the switch on asks the owner "Sure?" first.
export function needsConfirm(action: CardAction | null | undefined): boolean {
  return (action?.kind === "lead_messages" && action.on) || action?.kind === "file_bug" || action?.kind === "delete_space" || action?.kind === "attach_repo"
}

export function confirmText(action: CardAction): string {
  if (action.kind === "file_bug") return "Sure? This files the report shown, as a GitHub issue with your gh login."
  if (action.kind === "attach_repo") return `Sure? Got6 clones ${action.repo} into its folder and adds it to ${action.space}'s Extra repos (max 5). Unless it is from your own login or a trusted org, the space stops trusting repo agent settings. New agents there get a worktree in it.`
  if (action.kind === "delete_space") return `Sure? The lead may then delete ${action.space} once. Its agents end; worktrees with unpushed or uncommitted work are kept.`
  return action.kind === "lead_messages" ? `Sure? The lead may then message Auto-mode agents in ${action.space}.` : "Sure?"
}

function actionTarget(action: CardAction): string {
  if (action.kind === "mine") return action.agent
  if (action.kind === "lead_messages") return action.space
  if (action.kind === "clone") return action.repo
  if (action.kind === "file_bug") return "the report"
  if (action.kind === "delete_space" || action.kind === "attach_repo") return action.space
  return "the lead"
}

export function actionResultText(action: CardAction, result: ApplyResult): string {
  const label = cardActionLabel(action)
  if (result === "done") return `Done: ${label}.`
  if (result === "already") return `Already so: ${label}. Nothing changed.`
  if (result === "failed" && action.kind === "attach_repo") return `Not done: ${label}; nothing changed (no room, the clone failed or the repo was refused).`
  if (result === "failed") return `Not done: ${label}. It was not filed (no gh, not signed in, too many reports, or GitHub refused).`
  return `Not done: ${actionTarget(action)} is gone.`
}

// As saved in lead-desk.json; anything else reads as no action.
export function parseCardAction(value: unknown): CardAction | null {
  if (!isRecord(value)) return null
  if (value.kind === "lead_messages" && typeof value.workspaceId === "string" && typeof value.space === "string" && typeof value.on === "boolean") return { kind: "lead_messages", workspaceId: value.workspaceId, space: value.space, on: value.on }
  if (value.kind === "mine" && typeof value.paneId === "string" && typeof value.agent === "string" && value.on === true) return { kind: "mine", paneId: value.paneId, agent: value.agent, on: true }
  if (value.kind === "resume_lead") return { kind: "resume_lead" }
  if (value.kind === "clone") {
    const repo = cloneRepo(value.repo)
    const space = typeof value.space === "string" ? target(value.space) : null
    return repo === null ? null : { kind: "clone", repo, ...(space === null ? {} : { space }) }
  }
  if (value.kind === "file_bug") {
    const draft = bugDraftId(value.draft)
    return draft === null ? null : { kind: "file_bug", draft }
  }
  if (value.kind === "delete_space" && typeof value.workspaceId === "string" && typeof value.space === "string") return { kind: "delete_space", workspaceId: value.workspaceId, space: value.space }
  if (value.kind === "attach_repo" && typeof value.workspaceId === "string" && typeof value.space === "string") {
    const repo = cloneRepo(value.repo)
    return repo === null ? null : { kind: "attach_repo", workspaceId: value.workspaceId, space: value.space, repo }
  }
  return null
}

export function parseApplied(value: unknown): ApplyResult | undefined {
  return value === "done" || value === "already" || value === "gone" || value === "failed" ? value : undefined
}
