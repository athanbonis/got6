// Releases and the update notice: shared by the server and the page. Agent-neutral.

export type UpdateChannel = "stable" | "latest"

// Where a run that cannot restart itself is told to update.
export const MANUAL_UPDATE_MESSAGE = "Close Got6 and run `got6 update`."

// How Got6 was installed: a git checkout (updated in place), the npm package (updated with npm), or anything else,
// such as a desktop app that bundles it and updates itself; Got6 neither checks nor updates that one.
export type UpdateSource = "checkout" | "npm" | "other"
export const NPM_PACKAGE = "@got6/cli"
export const NPM_UPDATE_COMMAND = `npm i -g ${NPM_PACKAGE}@latest`
export const NPM_UPDATE_MESSAGE = `Close Got6 and run \`${NPM_UPDATE_COMMAND}\`.`
export const OTHER_UPDATE_MESSAGE = "Update Got6 the way you installed it."

export function manualUpdateMessage(source: UpdateSource | undefined): string {
  if (source === "npm") return NPM_UPDATE_MESSAGE
  return source === "other" ? OTHER_UPDATE_MESSAGE : MANUAL_UPDATE_MESSAGE
}

export function isUpdateSource(value: unknown): value is UpdateSource {
  return value === "checkout" || value === "npm" || value === "other"
}

// How this Got6 updates: in the app (a terminal run under the supervisor), or by hand with Got6 closed.
export type UpdateMode = "app" | "manual"

// waiting: for every agent and helper to stop; prompts are held. updating: running the steps. failed: still on the old version.
export type UpdatePhase = "idle" | "waiting" | "updating" | "restarting" | "failed"

export interface UpdateView {
  // Changes with every server start; a change seen after a reconnect means the page is stale.
  buildId: string
  // The running release from package.json, like "v0.1.0"; absent from older servers.
  version?: string
  channel: UpdateChannel
  available: boolean
  // A version (stable) or a short commit (latest); null when not known.
  current: string | null
  next: string | null
  mode: UpdateMode
  phase: UpdatePhase
  // Prompts held until the update ends.
  held: number
  // The failed step's message, when phase is failed.
  error: string | null
  // A standing note from start for the owner (such as a data folder that could not move); absent when none.
  note?: string
  // Absent from older servers, which were always checkouts.
  source?: UpdateSource
}

export type Version = readonly [number, number, number]

// Only vX.Y.Z tags are releases; older milestone tags are not.
const RELEASE_TAG = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/

export function isReleaseTag(tag: string): boolean {
  return RELEASE_TAG.test(tag)
}

export function parseVersion(text: string): Version | null {
  const match = RELEASE_TAG.exec(text.startsWith("v") ? text : `v${text}`)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

// The newest release tag in a list of tag names, or null when there is none.
export function newestReleaseTag(tags: readonly string[]): string | null {
  let best: { tag: string; version: Version } | null = null
  for (const raw of tags) {
    const tag = raw.trim()
    const version = isReleaseTag(tag) ? parseVersion(tag) : null
    if (version !== null && (best === null || compareVersions(version, best.version) > 0)) best = { tag, version }
  }
  return best?.tag ?? null
}

export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return value === "stable" || value === "latest"
}

const MODES: readonly unknown[] = ["app", "manual"]
const PHASES: readonly unknown[] = ["idle", "waiting", "updating", "restarting", "failed"]
const textOrNull = (value: unknown): boolean => value === null || typeof value === "string"

export function isUpdateView(value: unknown): value is UpdateView {
  if (typeof value !== "object" || value === null) return false
  const view = value as Record<string, unknown>
  return typeof view.buildId === "string" && (view.version === undefined || typeof view.version === "string") && isUpdateChannel(view.channel) && typeof view.available === "boolean" && textOrNull(view.current) && textOrNull(view.next) && MODES.includes(view.mode) && PHASES.includes(view.phase) && Number.isInteger(view.held) && textOrNull(view.error) && (view.note === undefined || typeof view.note === "string") && (view.source === undefined || isUpdateSource(view.source))
}
