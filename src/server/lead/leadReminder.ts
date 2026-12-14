import { toneParagraph } from "../../shared/leadModes.js"
import { styleNotesParagraph } from "../../shared/styleNotes.js"
import { leadReactGuidance } from "../../shared/leadReact.js"
import { QUIET_MARKER } from "../../shared/quietReply.js"
import { LEAD_REACT_TOOL } from "../engine/toolNames.js"

// A lead that resumes after a Got6 restart has no role text to carry the current mode. Its next message gets this
// short reminder instead, in the message itself (never the system prompt, so the cached prefix stays as it was).
// Agent-neutral.

// The current mode's tone with its examples, plus the owner's style notes and how to react (a lead started before
// react existed has no role text line for it). Default says so, so a lead that last ran in another mode goes back.
export function toneReminder(mode: unknown, styleNotes: string): string {
  const tone = toneParagraph(mode)
  const notes = styleNotesParagraph(styleNotes)
  const head = tone === "" ? "Tone: Default. Your usual tone. Tone only; the rules stay." : tone
  return ["Reminder, from Got6:", head, ...(notes === "" ? [] : [notes]), leadReactGuidance(LEAD_REACT_TOOL, QUIET_MARKER)].join("\n")
}

export interface LeadReminder {
  // The lead started now: its role text already carries the mode.
  started(paneId: string): void
  // The reminder once per pane for this Got6 run, else null. The caller must not await between take and typing.
  take(paneId: string): string | null
  // For a send the engine definitely refused, so the next one still carries it.
  giveBack(paneId: string): void
}

export function createLeadReminder(text: () => string): LeadReminder {
  const done = new Set<string>()
  return {
    started: (paneId) => void done.add(paneId),
    take(paneId) {
      if (done.has(paneId)) return null
      done.add(paneId)
      return text()
    },
    giveBack: (paneId) => void done.delete(paneId),
  }
}

