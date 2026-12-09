import type { Receipt } from "./derive.js"

export interface Ticks {
  count: 1 | 2
  read: boolean
  label: "Sent" | "Read"
}

// Sent or queued: one grey tick. Seen by the lead or agent: two accent ticks.
export function ticksFor(receipt: Receipt): Ticks {
  return receipt === "seen" ? { count: 2, read: true, label: "Read" } : { count: 1, read: false, label: "Sent" }
}
