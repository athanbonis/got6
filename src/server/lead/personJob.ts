import { MAX_HANDOFF_LINES, type Person, type SpaceAccess } from "../../shared/people.js"

// Pure rules for a person's job: who may go where, what the agent is told, what memory keeps.

export type InviteCheck = { ok: true; access: SpaceAccess } | { ok: false; reason: string }

// Only spaces the owner listed for the person; access never changes during the job.
export function checkInvite(person: Person, workspaceId: string): InviteCheck {
  const entry = person.spaces.find((space) => space.workspaceId === workspaceId)
  if (!entry) return { ok: false, reason: `${person.name} is not allowed in this space. Add it to ${person.name}'s spaces first.` }
  return { ok: true, access: entry.access }
}

// The newest part of memory goes into the first message, so a long file cannot fill the context.
export const MAX_PROMPT_MEMORY = 12_000

export function memoryForPrompt(memory: string): string {
  const text = memory.trim()
  if (text.length <= MAX_PROMPT_MEMORY) return text
  return `[older notes left out]\n${text.slice(text.length - MAX_PROMPT_MEMORY)}`
}

// Goes before the space's context and the task in the job's first message.
export function jobIntroText(person: Pick<Person, "name" | "role">, memory: string, readOnly: boolean): string {
  const role = person.role === "" ? "" : ` Your role: ${person.role}.`
  const lines = [`You are ${person.name}, invited into this space for one job.${role}`]
  if (readOnly) lines.push("This job is read-only: do not change files.")
  const kept = memoryForPrompt(memory)
  lines.push(kept === "" ? "Your memory is empty; this is your first job." : `Your memory from earlier jobs:\n${kept}`)
  lines.push("You may push your own branch and open a PR. Never merge and never push to main.")
  return lines.join("\n\n")
}

export const HANDOFF_REQUEST = `This job is ending. Write a handoff for your memory, at most ${MAX_HANDOFF_LINES} lines: what was done, what you learned, what is still open. Reply with the handoff only.`

// With a notebook, the handoff is drawn from it, lessons first.
export function handoffRequestText(notebook: string | null): string {
  const kept = notebook?.trim() ?? ""
  return kept === "" ? HANDOFF_REQUEST : `${HANDOFF_REQUEST} Draw it from your notebook, lessons first:\n\n${kept}`
}

// The handoff as written, cut to the line cap, under a dated heading with the space and the task's first words.
export function handoffEntry(handoff: string, meta: { date: string; space: string; task: string | null }): string {
  const lines = handoff.trim().split(/\r?\n/).slice(0, MAX_HANDOFF_LINES)
  const task = meta.task === null ? "" : ` · ${shortTask(meta.task)}`
  return [`## ${meta.date} · ${meta.space}${task}`, ...lines].join("\n")
}

function shortTask(task: string): string {
  const line = task.trim().split(/\r?\n/)[0] ?? ""
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

export function appendToMemory(memory: string, entry: string): string {
  const base = memory.trimEnd()
  return base === "" ? `${entry}\n` : `${base}\n\n${entry}\n`
}

export function handoffSavedNote(personName: string, lineCount: number): string {
  return `${personName}'s handoff (${lineCount} line${lineCount === 1 ? "" : "s"}) is saved to their memory. End the agent when you are done.`
}
