// Got6's Settings page: the contract between the server (GET/PUT /api/settings) and the web page. Agent-neutral.
// Decided by the owner (2 Dec 2026): switches start off and persist; helper cap, handover and cache TTL are global;
// the owner's Claude settings are read, never written, to show where a value comes from.

import { parseRepoSpec } from "./repoSpec.js"
import { LEAD_MODE_IDS, modeId } from "./leadModes.js"
import { isCustomThemeId } from "./customThemes.js"
import { ALL_THEME_IDS } from "./themes.js"

export type SettingSource = "got6" | "claude" | "policy"

export type SettingId =
  | "subagentModel"
  | "helperCap"
  | "handoverTokens"
  | "handoverPercent"
  | "cacheTtl"
  | "autoHandover"
  | "hibernate"
  | "hibernateMinutes"
  | "resumeAfterLimit"
  | "commandQueue"
  | "commandQueueSlots"
  | "leadPermissionMode"
  | "leadMaxAgents"
  | "leadChoresOff"
  | "leadBusySeconds"
  | "leadTrimmed"
  | "leadConnectors"
  | "leadNotesWithoutAsking"
  | "leadMessagesAutoAgents"
  | "repoTrustDefault"
  | "autocomplete"
  | "awayMinutes"
  | "leadSound"
  | "haptics"
  | "leadShell"
  | "leadMode"
  | "claudeInChrome"
  | "prSlopCheck"
  | "theme"
  | "updateChannel"
  | "autoUpdate"
  | "multiAccounts"
  | "bugReportRepo"
  | "spendingOn"
  | "voiceOn"
  | "speakEngine"
  | "talkOn"
  | "spendingAgentTokens"
  | "spendingSpaceTokens"

export type SettingValue = string | number | boolean

export interface SettingView {
  id: SettingId
  value: SettingValue
  source: SettingSource
  // Set by company policy: shown with a lock and not changeable here.
  locked: boolean
  // One line on why it is locked, when it is.
  lockedWhy: string | null
}

export interface SettingsView {
  settings: SettingView[]
  // Tokens used today across all agents, or null when unknown.
  tokensToday: number | null
}

// The one place to change the busy-guard wait; Settings allows a range around it.
export const LEAD_BUSY_SECONDS_DEFAULT = 30

export const SETTING_DEFAULTS: Readonly<Record<SettingId, SettingValue>> = {
  subagentModel: "sonnet",
  helperCap: 3,
  handoverTokens: 200_000,
  handoverPercent: 60,
  cacheTtl: "1h",
  autoHandover: true,
  hibernate: true,
  hibernateMinutes: 60,
  // An agent stopped by its plan's usage limit goes on by itself once it resets.
  resumeAfterLimit: true,
  // Heavy commands (tests, builds, installs) wait for a free slot. Off by default. Slots: 0 is automatic (a quarter of the cores, at least 2).
  commandQueue: false,
  commandQueueSlots: 0,
  leadPermissionMode: "ask",
  // Chores (tests, builds, gh writes, loops, long sleeps) run in the lead's foreground shell only as a background call.
  leadChoresOff: true,
  // How long an owner message waits on a working lead before Got6 asks it to hand off and answer.
  leadBusySeconds: LEAD_BUSY_SECONDS_DEFAULT,
  // Live agents the lead may have started at once.
  leadMaxAgents: 6,
  // The lead's runs leave out the owner's skills, commands and project settings: a smaller context on every turn.
  // Read at the run's next start. On by default.
  leadTrimmed: true,
  // A trimmed lead keeps the owner's claude.ai connectors and MCP servers. Off: it gets none, nor do its helpers.
  leadConnectors: true,
  leadNotesWithoutAsking: true,
  leadMessagesAutoAgents: false,
  // "Trust all repos by default": off, new clones are trusted only for your own login or a trusted org (owner, 8 Dec).
  repoTrustDefault: false,
  autocomplete: true,
  awayMinutes: "30",
  leadSound: true,
  // A light tap on a phone for Allow/Deny, a card's button and Send. Read per browser; off where there is no touch.
  haptics: true,
  // The lead chat over its living shell (chat, shell, space rings). Read per browser. Off by default.
  leadShell: false,
  // Straight shooter (owner, 14 Dec). Only a never-picked mode follows this; a saved pick, "default" too, stays.
  leadMode: "straight",
  claudeInChrome: false,
  prSlopCheck: false,
  theme: "system",
  updateChannel: "stable",
  autoUpdate: false,
  multiAccounts: false,
  bugReportRepo: "athanbonis/got6",
  spendingOn: false,
  // Voice input; also loosens the page policy for the speech model (see pageCsp).
  voiceOn: false,
  // The voice a lead reply's Read aloud button uses: the browser's own, or Kokoro (a download, WebGPU only). Kokoro
  // also loosens the page policy. A stored "speakOn" from v0.6.0-preview.3 is an unknown id now and is skipped.
  speakEngine: "browser",
  // Talk mode (beta): a Talk button on the Lead page (needs voice input). Also makes the lead's Claude runs report
  // their reply text as it is written, read at the run's next start. Off by default.
  talkOn: false,
  spendingAgentTokens: 2_000_000,
  spendingSpaceTokens: 5_000_000,
}

export const SETTING_CHOICES: Readonly<Partial<Record<SettingId, readonly string[]>>> = {
  subagentModel: ["haiku", "sonnet", "opus", "inherit"],
  cacheTtl: ["5m", "1h"],
  awayMinutes: ["15", "30", "60", "120"],
  leadPermissionMode: ["ask", "auto"],
  theme: ["system", ...ALL_THEME_IDS],
  leadMode: LEAD_MODE_IDS,
  updateChannel: ["stable", "latest"],
  speakEngine: ["browser", "kokoro"],
}

export const SETTING_RANGES: Readonly<Partial<Record<SettingId, { min: number; max: number }>>> = {
  helperCap: { min: 1, max: 10 },
  leadMaxAgents: { min: 1, max: 12 },
  handoverTokens: { min: 50_000, max: 1_000_000 },
  handoverPercent: { min: 20, max: 85 },
  hibernateMinutes: { min: 1, max: 240 },
  commandQueueSlots: { min: 0, max: 64 },
  leadBusySeconds: { min: 15, max: 90 },
  spendingAgentTokens: { min: 10_000, max: 1_000_000_000 },
  spendingSpaceTokens: { min: 10_000, max: 1_000_000_000 },
}

// A value the owner may store for this setting, or null.
export function checkSettingValue(id: SettingId, value: unknown): SettingValue | null {
  const fallback = SETTING_DEFAULTS[id]
  if (typeof fallback === "boolean") return typeof value === "boolean" ? value : null
  if (typeof fallback === "number") {
    const range = SETTING_RANGES[id]
    if (typeof value !== "number" || !Number.isInteger(value)) return null
    return range === undefined || (value >= range.min && value <= range.max) ? value : null
  }
  // Unknown reads as Default, and the old "relaxed" and "chatty" as Natural.
  if (id === "leadMode") return typeof value === "string" ? modeId(value) : null
  if (id === "bugReportRepo") {
    const spec = parseRepoSpec(value)
    return spec === null ? null : `${spec.org}/${spec.repo}`
  }
  // A custom theme's id; the web falls back to "system" if that theme is gone.
  if (id === "theme" && isCustomThemeId(value)) return value
  const choices = SETTING_CHOICES[id]
  return typeof value === "string" && (choices === undefined || choices.includes(value)) ? value : null
}

export function isSettingId(value: unknown): value is SettingId {
  return typeof value === "string" && Object.hasOwn(SETTING_DEFAULTS, value)
}

// The page needs 'wasm-unsafe-eval' for the speech runtime: voice input, or the Kokoro voice chosen for reading aloud.
export function speechRuntimeOn(value: (id: SettingId) => SettingValue | undefined): boolean {
  return value("voiceOn") === true || kokoroChosen(value)
}

export function kokoroChosen(value: (id: SettingId) => SettingValue | undefined): boolean {
  return value("speakEngine") === "kokoro"
}
