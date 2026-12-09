import { isUpdateView, manualUpdateMessage, type UpdateView } from "../../src/shared/update.js"

// The update notice's words and buttons, from the server's update view. Pure; UpdateNotice.tsx only draws it.

export const WHATS_NEW_HREF = "#/whats-new"

// The laterFor value that hides the standing note.
export const NOTE_HIDDEN = "#note-hidden"
export type NoticeAction = "update" | "cancel" | "later" | "reload" | "hide-note"
export type NoticePart = { kind: "text"; text: string } | { kind: "link"; text: string; href: string } | { kind: "button"; text: string; action: NoticeAction }
export interface Notice {
  tone: "info" | "error"
  parts: NoticePart[]
}

const text = (value: string): NoticePart => ({ kind: "text", text: value })
const button = (label: string, action: NoticeAction): NoticePart => ({ kind: "button", text: label, action })

function heldText(count: number): string {
  return count === 0 ? "New prompts are held until it is done." : `New prompts are held until it is done (${count} held).`
}

// firstBuildId: the build this page first saw; a different one later means the server was updated under it.
// laterFor: the version the owner put off with Later.
export function updateNotice(raw: unknown, firstBuildId: string | null, laterFor: string | null): Notice | null {
  if (!isUpdateView(raw)) return null
  const view: UpdateView = raw
  if (firstBuildId !== null && view.buildId !== firstBuildId) return { tone: "info", parts: [text("Got6 was updated."), button("Reload", "reload")] }
  if (view.phase === "failed") return { tone: "error", parts: [text(`The update failed: ${view.error ?? "unknown error"}. Got6 is still on the old version. ${manualUpdateMessage(view.source)}`), button("Dismiss", "cancel")] }
  if (view.phase === "waiting") return { tone: "info", parts: [text(`Updating once no agent or helper is working. ${heldText(view.held)}`), button("Cancel", "cancel")] }
  if (view.phase === "updating") return { tone: "info", parts: [text(`Updating Got6… ${heldText(view.held)}`)] }
  if (view.phase === "restarting") return { tone: "info", parts: [text("Restarting Got6…")] }
  const noteNotice: Notice | null = view.note !== undefined && laterFor !== NOTE_HIDDEN ? { tone: "info", parts: [text(view.note), button("Dismiss", "hide-note")] } : null
  if (!view.available || (view.next !== null && view.next === laterFor)) return noteNotice
  const what: NoticePart = { kind: "link", text: "What's new", href: WHATS_NEW_HREF }
  const label = view.next === null ? "New version" : `New version ${view.next}`
  if (view.mode === "manual") return { tone: "info", parts: [text(label), what, text(manualUpdateMessage(view.source)), button("Later", "later")] }
  return { tone: "info", parts: [text(label), what, button("Update", "update"), button("Later", "later")] }
}
