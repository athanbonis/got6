import { checkSpaceName } from "../../src/shared/spaceName.js"
import type { Agent } from "../../src/shared/types.js"
import type { RenameError } from "./api.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import { ACCESS_TEXT } from "./access.js"

export interface CloseSpaceText {
  title: string
  body: string
  // Null when no agent is working.
  working: string | null
}

export type RenameOutcome = { kind: "unchanged" } | { kind: "send"; name: string } | { kind: "error"; error: "bad_name" | "name_taken" }

const RENAME_ERRORS: Record<RenameError, string> = {
  bad_name: "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit.",
  name_taken: "A project with that name already exists.",
  not_found: "This project is closed.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  rename_failed: "Got6 could not rename the project.",
  network: "Could not reach Got6. Try again.",
  ...ACCESS_TEXT,
  unknown: "Something went wrong. Check the board before trying again.",
}

export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
}

export function confirmMatches(typed: string, label: string): boolean {
  return typed.trim() === label.trim()
}

export function closeSpaceText(label: string, members: readonly Agent[]): CloseSpaceText {
  const live = members.filter((agent) => !agent.gone)
  const title = `Delete ${label}?`
  const kept = "Its folder and chat history stay on disk but are no longer shown."
  if (live.length === 0) return { title, body: `This removes the project from Got6. It has no agents. ${kept}`, working: null }
  const one = live.length === 1
  const body = `This removes the project from Got6 and ends its ${live.length} ${one ? "agent" : "agents"}: ${listNames(live.map((agent) => agent.name))}. Anything unsaved in ${one ? "that session" : "those sessions"} is lost. ${kept}`
  const working = live.filter((agent) => agent.status === "working").map((agent) => agent.name)
  return { title, body, working: working.length === 0 ? null : `${listNames(working)} ${working.length === 1 ? "is" : "are"} working right now.` }
}

export type EndAgentView = { kind: "live"; name: string; working: boolean } | { kind: "gone"; note: string }

// From the agent as it is now.
export function endAgentView(name: string, live: Agent | undefined): EndAgentView {
  if (live === undefined || live.gone) return { kind: "gone", note: `${name} has already ended; its tab is closed.` }
  return { kind: "live", name: live.name, working: live.status === "working" }
}

// Checked here first, so a typo never round-trips; the server checks again.
export function renameOutcome(spaceId: string, typed: string, spaces: readonly { id: string; label: string }[]): RenameOutcome {
  const current = spaces.find((space) => space.id === spaceId)
  if (current && typed.trim() === current.label) return { kind: "unchanged" }
  const checked = checkSpaceName(typed, spaces.filter((space) => space.id !== spaceId).map((space) => space.label))
  return checked.ok ? { kind: "send", name: checked.name } : { kind: "error", error: checked.error }
}

export function renameErrorText(error: RenameError): string {
  return RENAME_ERRORS[error]
}
