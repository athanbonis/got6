// Releases and the update notice: shared by the server and the page. Agent-neutral.

// stable: releases. latest: shown as Preview in Settings; main for a checkout, preview builds for npm. Not npm's
// "latest" dist-tag, which holds releases (the stable channel).
export type UpdateChannel = "stable" | "latest"

// Where a run that cannot restart itself is told to update.
export const MANUAL_UPDATE_MESSAGE = "Close Got6 and run `got6 update`."

// How Got6 was installed: a git checkout (updated in place), the npm package (updated with npm), or anything else,
// such as a desktop app that bundles it and updates itself; Got6 neither checks nor updates that one.
export type UpdateSource = "checkout" | "npm" | "other"
export const NPM_PACKAGE = "@got6/cli"
// The npm dist-tag preview builds (0.6.0-preview.1) are published under; releases go under npm's default, latest.
export const NPM_PREVIEW_TAG = "preview"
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

// A version on npm: a release (0.6.0) or a preview build of it (0.6.0-preview.2), which comes before the release.
export interface NpmVersion {
  base: Version
  preview: number | null
}

const NPM_VERSION = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-preview\.([1-9]\d{0,5}))?$/

export function parseNpmVersion(text: string): NpmVersion | null {
  const match = NPM_VERSION.exec(text.trim())
  if (!match) return null
  return { base: [Number(match[1]), Number(match[2]), Number(match[3])], preview: match[4] === undefined ? null : Number(match[4]) }
}

export function compareNpmVersions(a: NpmVersion, b: NpmVersion): number {
  const base = compareVersions(a.base, b.base)
  if (base !== 0) return base
  if (a.preview === b.preview) return 0
  if (a.preview === null) return 1
  if (b.preview === null) return -1
  return a.preview - b.preview
}

// What a channel installs, from npm's dist-tags: stable takes the latest tag; the Preview channel takes the newer of
// latest and preview, so a release made after the last preview build still reaches it. Null when neither is a version.
export function npmTarget(tags: Readonly<Record<string, unknown>>, channel: UpdateChannel): string | null {
  const names = channel === "stable" ? ["latest"] : ["latest", NPM_PREVIEW_TAG]
  let best: { text: string; version: NpmVersion } | null = null
  for (const name of names) {
    const text = tags[name]
    const version = typeof text === "string" ? parseNpmVersion(text) : null
    if (typeof text === "string" && version !== null && (best === null || compareNpmVersions(version, best.version) > 0)) best = { text: text.trim().replace(/^v/, ""), version }
  }
  return best?.text ?? null
}

// npm view's --json output: the first JSON object in it (npm may print warnings around it), or null.
export function parseDistTags(output: string): Record<string, unknown> | null {
  const start = output.indexOf("{")
  const end = output.lastIndexOf("}")
  if (start < 0 || end < start) return null
  try {
    const parsed: unknown = JSON.parse(output.slice(start, end + 1))
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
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
