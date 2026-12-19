// The lead chat's shell views: chat at rest, the shell brought forward, and the shell opened into one ring per space. Pure.

export type ShellView = "chat" | "shell" | "exploded"

export type ShellEvent = "headerButton" | "tapShell" | "tapRings" | "back" | "escape" | "openSpace"

export const START_VIEW: ShellView = "chat"

export function nextView(view: ShellView, event: ShellEvent): ShellView {
  switch (event) {
    case "headerButton":
      return view === "chat" ? "shell" : "chat"
    case "tapShell":
      return view === "shell" ? "exploded" : view
    case "tapRings":
      return view === "exploded" ? "shell" : view
    case "back":
    case "escape":
    case "openSpace":
      return "chat"
    default:
      event satisfies never
      return view
  }
}

// Esc is the machine's only while it is away from the chat; at rest it belongs to whatever else is open.
export function escapeIsOurs(view: ShellView): boolean {
  return view !== "chat"
}

// The shell is in front of the chat (sharp); in the chat it sits behind, blurred.
export function shellForward(view: ShellView): boolean {
  return view !== "chat"
}

export function ringsOpen(view: ShellView): boolean {
  return view === "exploded"
}

// The chat cannot be reached (tab, tap, screen reader) while the shell is in front.
export function chatReachable(view: ShellView): boolean {
  return view === "chat"
}

export function headerButtonLabel(view: ShellView): string {
  return view === "chat" ? "Show the shell" : "Back to chat"
}

// How fast the background shell moves: a little quicker while the lead works.
export const WORKING_SPEED = 1.6
export function shellSpeed(working: boolean): number {
  return working ? WORKING_SPEED : 1
}

// What a tap on the shell's canvas does in each view; none in the chat.
export function canvasTap(view: ShellView): ShellEvent | null {
  return view === "shell" ? "tapShell" : view === "exploded" ? "tapRings" : null
}

// Whether the lead page wears the new shell: the switch is on, on a phone layout (the top bar has the slot), and not on the first-run or landing screens.
export function newShellActive(f: { pref: boolean; compact: boolean; first: boolean; landing: boolean }): boolean {
  return f.pref && f.compact && !f.first && !f.landing
}
