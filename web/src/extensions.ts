import { httpsLink } from "../../src/shared/panelText.js"
import { type ExtensionState, type PanelGroup, type PanelItem, type PanelView, type ProgramCheck } from "../../src/shared/extensions.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"

// Extensions (beta): pure helpers for the Extensions dialog and the Lead panels.

// A command as one line, each argument quoted when it would not read as one word.
export function commandLine(argv: readonly string[]): string {
  return argv.map((arg) => (arg !== "" && /^[\w./:@=+,-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(" ")
}

// The server already checked it; the page checks again before making it a link.
export const panelLink = (link: string | null): string | null => httpsLink(link)

export function programText(check: ProgramCheck): string {
  if (check.state === "found") return `${check.name}: found`
  if (check.state === "refused") return `${check.name}: only a Windows .cmd or .bat, which Got6 will not run`
  return `${check.name}: not on PATH`
}

// True when every needed program is there; installing is still allowed, the panel then says what is missing.
export const programsReady = (checks: readonly ProgramCheck[]): boolean => checks.every((check) => check.state === "found")

const STATE_TEXT: Record<ExtensionState, string | null> = {
  ready: null,
  changed: "Its extension.json changed. Check it again before it runs.",
  missing: "Its folder or extension.json is gone.",
  invalid: "Its extension.json is no longer valid.",
}

export const extensionStateText = (state: ExtensionState): string | null => STATE_TEXT[state]

const ERROR_TEXT: Record<string, string> = {
  extensions_off: "Extensions (beta) is off. Turn it on first.",
  not_found: "Not found. It may have been removed.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
}

export function extensionErrorText(result: { error: string; message?: string }): string {
  return result.message ?? ERROR_TEXT[result.error] ?? "Something went wrong. Try again."
}

export interface PanelSection {
  group: PanelGroup | null
  items: PanelItem[]
}

// Items before any group first (when there are some), then every group in order, empty ones too, so they can say so.
export function panelSections(groups: readonly PanelGroup[], items: readonly PanelItem[]): PanelSection[] {
  const loose = items.filter((item) => item.group === null || !groups.some((group) => group.id === item.group))
  const grouped = groups.map((group) => ({ group, items: items.filter((item) => item.group === group.id) }))
  return [...(loose.length > 0 || groups.length === 0 ? [{ group: null, items: loose }] : []), ...grouped]
}

// A panel that says setup or sign-in is needed offers its extension's setup, when it has one.
export const offersSetup = (view: PanelView, setup: string | null): boolean => setup !== null && !view.ok && (view.error === "setup" || view.error === "sign_in")

// The ids the owner said yes to, each once, for the next setup run.
export const withConfirmed = (confirmed: readonly string[], id: string): string[] => (confirmed.includes(id) ? [...confirmed] : [...confirmed, id])

// What clicking setup does, for the confirm screen.
export function setupText(setup: { command: string; timeoutSeconds: number }): string {
  return `runs ${setup.command} (up to ${setup.timeoutSeconds} s) only when you click; it asks before steps it says need a yes, and may fill in settings`
}

// What clicking an action does, for the confirm screen.
export function actionText(action: { command: string; timeoutSeconds: number }): string {
  return `runs ${action.command} (up to ${action.timeoutSeconds} s), then starts an agent in the folder it prepares and sends it the prompt`
}
