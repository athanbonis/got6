import { personByName, type Person, type PersonInput, type PersonSpace, type SpaceAccess } from "../../src/shared/people.js"
import type { AgentPerson } from "../../src/shared/types.js"
import type { SendError, SendResult } from "./api.js"
import type { PeopleResult } from "./peopleApi.js"
import { sendErrorText } from "./sendErrors.js"
import { dispatchName } from "../../src/shared/jobName.js"

// People: pure helpers for the People dialog, the invite and the handoff.

const ERROR_TEXT: Record<string, string> = {
  person_not_found: "That person is gone. Reopen People.",
  not_found: "Not found. It may have been removed.",
  name_taken: "Someone already has that name.",
  too_many: "That is the most people Got6 keeps.",
  bad_person: "Check the name (letters, digits, dots, dashes; no spaces) and the role (one line).",
  bad_memory: "The memory is too long.",
  agent_busy: "The agent is working. Ask again when it is idle.",
  already_asked: "The handoff was already asked for.",
  job_failed: "Got6 could not save the job, so the agent did not start.",
  name_taken_agent: "An agent here already has that name.",
  busy: "Another agent is starting. Try again in a moment.",
  network: "Could not reach Got6. Try again.",
}

export function peopleErrorText(result: { error: string; reason?: string }): string {
  if (result.reason !== undefined) return result.reason
  return ERROR_TEXT[result.error] ?? "Something went wrong. Try again."
}

export function blankPerson(): PersonInput {
  return { name: "", role: "", avatar: null, spaces: [], mode: "auto" }
}

// Sets the space's access, or takes the space off the list with null.
export function withSpaceAccess(spaces: readonly PersonSpace[], space: { id: string; label: string }, access: SpaceAccess | null): PersonSpace[] {
  const others = spaces.filter((entry) => entry.workspaceId !== space.id)
  return access === null ? others : [...others, { workspaceId: space.id, label: space.label, access }]
}

export function accessIn(person: Pick<Person, "spaces">, spaceId: string): SpaceAccess | null {
  return person.spaces.find((entry) => entry.workspaceId === spaceId)?.access ?? null
}

export interface InviteInput {
  person: Person
  spaceId: string
  task: string
  // Agents live in the space now.
  takenNames: readonly string[]
  kind: string
  worktree: boolean
}

export interface InviteDeps {
  start: (spaceId: string, name: string, kind: string, worktree: boolean, personId: string) => Promise<PeopleResult<{ paneId: string }>>
  send: (paneId: string, text: string) => Promise<SendResult>
}

export type InviteResult = { ok: true; name: string } | { ok: false; stage: "start"; text: string } | { ok: false; stage: "send"; name: string; error: SendError }

// The normal start naming the person, then the task as the first message through the normal send.
export async function inviteJob(input: InviteInput, deps: InviteDeps): Promise<InviteResult> {
  const name = dispatchName(input.person.name, input.takenNames)
  const started = await deps.start(input.spaceId, name, input.kind, input.worktree, input.person.id)
  if (!started.ok) return { ok: false, stage: "start", text: peopleErrorText(started.error === "name_taken" ? { error: "name_taken_agent" } : started) }
  const sent = await deps.send(started.paneId, input.task)
  return sent.ok ? { ok: true, name } : { ok: false, stage: "send", name, error: sent.error }
}

export function inviteResultText(result: InviteResult): string | null {
  if (result.ok) return null
  if (result.stage === "start") return result.text
  return `Started ${result.name}, but it did not get the task: ${sendErrorText(result.error, result.name)} Your text is still here.`
}

// "$invite @name task" from the composer: null when invited, else the text to show (the typed text stays).
export async function inviteByName(input: Omit<InviteInput, "person"> & { name: string }, deps: InviteDeps & { list: () => Promise<PeopleResult<{ people: Person[] }>> }): Promise<string | null> {
  const listed = await deps.list()
  if (!listed.ok) return peopleErrorText(listed)
  const person = personByName(listed.people, input.name)
  if (!person) return `No person called ${input.name.replace(/^@/, "")}.`
  return inviteResultText(await inviteJob({ ...input, person }, deps))
}

// What the End dialog says about a job's handoff.
export function handoffLine(person: AgentPerson): string {
  if (person.handoff === "saved") return `${person.name}'s handoff is saved to their memory.`
  if (person.handoff === "asked") return `Waiting for ${person.name}'s handoff. End once it is saved.`
  return `This is ${person.name}'s job. Ask for a handoff first so ${person.name} remembers it.`
}
