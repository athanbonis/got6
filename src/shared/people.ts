import { checkAgentName } from "./agentName.js"
import { isAvatarChoice, type AvatarChoice } from "./avatars.js"
import { isRecord } from "./guards.js"
import { isPermissionMode, type PermissionMode } from "./permissionMode.js"

// People: saved records the owner invites into a space for a job. Agent-neutral.
export type SpaceAccess = "read" | "edit"

export interface PersonSpace {
  workspaceId: string
  // The space's name when it was added, shown if the space is gone.
  label: string
  access: SpaceAccess
}

export interface Person {
  id: string
  // Also the start of a job agent's name, so the agent-name rules apply.
  name: string
  role: string
  avatar: AvatarChoice | null
  spaces: PersonSpace[]
  mode: PermissionMode
}

export type PersonInput = Omit<Person, "id">

export interface PeopleView {
  people: Person[]
  // The person on the lead's job and the lead's mode, which is set in Settings, not here.
  lead?: { personId: string; mode: PermissionMode }
}

export const MAX_PEOPLE = 50
export const MAX_ROLE_LENGTH = 200
export const MAX_PERSON_SPACES = 100
export const MAX_MEMORY_LENGTH = 64 * 1024
// A handoff goes into memory with at most this many lines.
export const MAX_HANDOFF_LINES = 15

function checkSpaces(value: unknown): PersonSpace[] | null {
  if (!Array.isArray(value) || value.length > MAX_PERSON_SPACES) return null
  const spaces: PersonSpace[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.workspaceId !== "string" || entry.workspaceId === "" || entry.workspaceId.length > 200) return null
    if (entry.access !== "read" && entry.access !== "edit") return null
    const label = typeof entry.label === "string" ? entry.label.trim().slice(0, 200) : ""
    if (!spaces.some((space) => space.workspaceId === entry.workspaceId)) spaces.push({ workspaceId: entry.workspaceId, label, access: entry.access })
  }
  return spaces
}

// A person as the owner saves it; null when anything is off.
export function checkPersonInput(body: unknown): PersonInput | null {
  if (!isRecord(body) || typeof body.name !== "string" || typeof body.role !== "string") return null
  const name = checkAgentName(body.name, [])
  if (!name.ok) return null
  const role = body.role.trim()
  if (role.length > MAX_ROLE_LENGTH || /[\r\n]/.test(role)) return null
  const avatar = body.avatar === undefined || body.avatar === null ? null : isAvatarChoice(body.avatar) ? body.avatar : undefined
  if (avatar === undefined) return null
  const spaces = checkSpaces(body.spaces ?? [])
  if (spaces === null) return null
  if (!isPermissionMode(body.mode)) return null
  return { name: name.name, role, avatar, spaces, mode: body.mode }
}

export type InviteCommand = { name: string | null; task: string | null }

// "$invite @name task", or the old "/invite"; null when the text is not that command. The task may run over lines.
export function parseInviteCommand(text: string): InviteCommand | null {
  const match = /^[$/]invite(?:$|[ \t]+@?([^\s@]*)(?:\s+([\s\S]*))?$)/.exec(text.trim())
  if (!match) return null
  const name = match[1] === undefined || match[1] === "" ? null : match[1]
  const task = (match[2] ?? "").trim()
  return { name, task: task === "" ? null : task }
}

export function personByName(people: readonly Person[], name: string): Person | undefined {
  const lower = name.replace(/^@/, "").toLowerCase()
  return people.find((person) => person.name.toLowerCase() === lower)
}
