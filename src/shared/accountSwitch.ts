import { fullWindows, pickAccount, type AccountReading } from "./accounts.js"
import type { Message } from "./types.js"

// Automatic account switch at the usage limit: the pure decision and the texts. Agent-neutral.

export interface SwitchTarget {
  // The account to move to; null is the usual login.
  to: string | null
  // When the old account has room again (ms): the latest reset of its full windows.
  until: number
}

// The account to hand a limited agent over to: another one of the kind whose windows are not full, in list order.
// Only when the agent's own account really reads as full (a stale reading never moves it) and one has room; else null: it waits.
export function switchTarget(current: string | null, order: readonly (string | null)[], readings: readonly AccountReading[], now: number): SwitchTarget | null {
  const full = fullWindows(readings.find((r) => r.id === current), now)
  if (full.length === 0) return null
  const pick = pickAccount(current, order, readings, now)
  if (!pick.moved) return null
  return { to: pick.id, until: Math.max(...full.map((w) => w.resetsAt)) }
}

// The quiet line in the agent's chat: "moved to orderify: Usual login full until 22:00".
export function movedNote(to: string, from: string, until: number): string {
  const at = new Date(until)
  return `moved to ${to}: ${from} full until ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
}

const MAX_EACH = 1200
const MAX_TOTAL = 6000
const MAX_MESSAGES = 8

// The end of the agent's chat as plain text, for the new session: the old one cannot be asked for a notebook, it is at its limit.
// Newest last, each message cut, the whole capped; "" when there is nothing.
export function recentChatText(messages: readonly Message[], paneId: string): string {
  const mine = messages.filter((m) => m.paneId === paneId && (m.kind === "prompt" || m.kind === "reply") && m.text.trim() !== "" && !(m.kind === "reply" && m.quiet === true))
  const lines: string[] = []
  let total = 0
  for (const m of mine.slice(-MAX_MESSAGES).reverse()) {
    if (m.kind === "blocked") continue
    const text = m.text.trim().length > MAX_EACH ? `${m.text.trim().slice(0, MAX_EACH)} ...` : m.text.trim()
    const line = `${m.kind === "prompt" ? "Owner" : "You"}: ${text}`
    if (total + line.length > MAX_TOTAL && lines.length > 0) break
    lines.push(line)
    total += line.length
  }
  return lines.reverse().join("\n\n")
}
