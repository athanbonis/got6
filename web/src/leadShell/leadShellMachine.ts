// The lead chat's shell views: chat at rest, the shell brought forward, and the shell opened into one ring per space. Pure.

export type ShellView = "chat" | "shell" | "exploded"

export type ShellEvent = "headerButton" | "idle" | "tapShell" | "tapRings" | "back" | "escape" | "openSpace" | "showRings"

export const START_VIEW: ShellView = "chat"

export function nextView(view: ShellView, event: ShellEvent): ShellView {
  switch (event) {
    case "headerButton":
      return view === "chat" ? "shell" : "chat"
    // The owner has been still a while (shellAfterIdle.ts): only ever brings the shell forward.
    case "idle":
      return view === "chat" ? "shell" : view
    case "tapShell":
      return view === "shell" ? "exploded" : view
    case "showRings":
      return "exploded"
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

// Desktop: the projects rail lists the same projects as the marks round the shell, so it shows only beside the chat.
export function railHidden(view: ShellView): boolean {
  return shellForward(view)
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

