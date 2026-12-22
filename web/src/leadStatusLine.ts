import type { DoneEntry } from "../../src/shared/leadDone.js"

// Routine status in the Lead chat: a few fixed phrasings per kind, the name where the link goes. Which one is picked
// depends only on the entry, so a line never changes between renders. Anything else keeps its own summary.

const NAME = "{name}"

// By tool and result; every phrasing names the target once.
export const STATUS_PHRASES: Readonly<Record<string, readonly string[]>> = {
  "send_task:sent": ["Gave {name} a task", "Sent {name} a task", "Handed {name} the next task"],
  "send_task:queued": ["Held a message for {name} until it's free", "{name} gets a message once it's free", "Queued a message for {name}"],
  "queued_delivery:sent": ["{name} got its held message", "Delivered the held message to {name}", "The held message went to {name}"],
  "ask_review:sent": ["Asked {name} for a review", "{name} is reviewing", "Sent {name} a review to do"],
  "cancel_queued:cancelled": ["Cancelled what was held for {name}", "Dropped the held message for {name}", "Nothing held for {name} any more"],
  "start_agent:started": ["Started {name}", "{name} is up and working", "Brought in {name}"],
  "end_agent:ended": ["Ended {name}", "{name} is finished and closed", "Closed {name}"],
  "acknowledge:acknowledged": ["Marked {name}'s reply as seen", "✅ on {name}'s reply", "Acknowledged {name}"],
  "create_space:created": ["Made a project: {name}", "New project {name}", "Set up {name}"],
  "answer_delivery:sent": ["Your answer went to {name}", "{name} has your answer", "Passed your answer to {name}"],
  "closing_delivery:sent": ["Told {name} the card is closed", "{name} knows the card is closed", "Let {name} know the card is closed"],
}

// What identifies an entry: its time, kind and targets.
export function entryKey(entry: Pick<DoneEntry, "at" | "tool" | "result" | "targets">): string {
  return [entry.at, entry.tool, entry.result, ...entry.targets.map((target) => `${target.kind}:${target.id}`)].join("|")
}

// FNV-1a, 32 bit: small, stable across runs and browsers.
export function stableHash(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

// The fixed line for a routine entry, naming who it links to; null keeps the entry's own summary.
export function statusLine(entry: Pick<DoneEntry, "at" | "tool" | "result" | "targets">, name: string | null): string | null {
  const phrases = STATUS_PHRASES[`${entry.tool}:${entry.result}`]
  const who = name ?? entry.targets[0]?.name ?? ""
  if (phrases === undefined || who.trim() === "") return null
  return phrases[stableHash(entryKey(entry)) % phrases.length].replace(NAME, who)
}
