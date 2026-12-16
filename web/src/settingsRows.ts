import type { KindFeature } from "../../src/shared/types.js"
import { checkSettingValue, SETTING_CHOICES, SETTING_DEFAULTS, SETTING_RANGES, type SettingId, type SettingSource, type SettingsView, type SettingValue } from "../../src/shared/got6Settings.js"

export type RowKind = "select" | "number" | "switch" | "segment" | "text"
export type LinkId = "agentModel" | "permissionMode"

export interface SettingDef {
  id: SettingId
  name: string
  note: string
  kind: RowKind
  beta?: boolean
  // The number shown is the stored one divided by this, with the suffix after it.
  unit?: { divisor: number; suffix: string }
}
interface LinkDef {
  link: LinkId
  name: string
  note: string
}
type RowDef = SettingDef | LinkDef
interface GroupDef {
  id: string
  title: string
  rows: readonly RowDef[]
}

export const LEAD_NOTES_NAME = "Let the lead write its own notes without asking"
export const LEAD_NOTES_NOTE = "The lead's write_note tool: .md and .txt files in the notes and docs folders of plain spaces (not repos). Its other writes: only in spaces\\lead-desk and its memory folder. Everything else still asks. Owner only, from the browser, logged on Activity."

export const REPO_TRUST_ALL_NAME = "Trust all repos by default"
export const REPO_TRUST_ALL_NOTE = "Warning: a trusted repo's hooks and MCP servers run code on your machine. Off: a new clone is trusted only when it is from your own GitHub account or a trusted org below; others start untrusted."

export const SETTING_GROUPS: readonly GroupDef[] = [
  {
    id: "all-agents",
    title: "All agents",
    rows: [
      { id: "autoHandover", name: "Auto handover", note: "Start a fresh agent with a summary at the threshold. Only for a kind that reports its context size.", kind: "switch" },
      { id: "handoverTokens", name: "Handover threshold", note: "Context size, in tokens, an agent works within. Claude compacts about 33k below it.", kind: "number", unit: { divisor: 1000, suffix: "k" } },
      { id: "handoverPercent", name: "Handover mark", note: "At the end of a turn, once an agent is this far toward where it compacts, it hands over to a fresh one. Never mid-task.", kind: "number", unit: { divisor: 1, suffix: "%" } },
      { id: "hibernate", name: "Sleep when idle", note: "Stops an idle agent's process to free memory and keeps its session. Its next message wakes it where it left off. Never while it works, asks or has helpers, or for one marked mine. Claude and Codex only.", kind: "switch" },
      { id: "hibernateMinutes", name: "Sleep after", note: "Minutes idle before an agent sleeps. Never sooner than the prompt cache lasts: 60 min with the 1h cache, 5 min with the 5m one.", kind: "number", unit: { divisor: 1, suffix: " min" } },
      { id: "resumeAfterLimit", name: "Go on after a usage limit", note: "An agent stopped by its plan's usage limit goes on by itself once it resets. Claude and Codex only.", kind: "switch" },
      { id: "commandQueue", name: "Queue heavy commands", note: "Test runs, builds and installs wait for a free slot, so only a few run at once across agents. One that waits 20 minutes is refused with a message. Claude only; applies to agents started after you switch it on.", kind: "switch" },
      { id: "commandQueueSlots", name: "Heavy commands at once", note: "How many run at the same time. 0 is automatic: a quarter of the cores, at least 2.", kind: "number", unit: { divisor: 1, suffix: "" } },
      { id: "repoTrustDefault", name: REPO_TRUST_ALL_NAME, note: REPO_TRUST_ALL_NOTE, kind: "switch" },
      { id: "multiAccounts", name: "Multiple accounts", note: "Several logins per agent kind, each in its own folder under Got6's data folder. Off: one account per kind, as before. Using several accounts may be against a provider's terms.", kind: "switch", beta: true },
      { id: "leadPermissionMode", name: "Lead permission mode", note: "Ask: the lead asks before each action. Auto: it acts alone and you review after. Auto is faster, with less control. It replaces the lead's job mode; a stricter space still wins. The lead runs only on a kind with Got6 tools.", kind: "segment" },
      { id: "leadTrimmed", name: "Trimmed lead", note: "The lead starts without your skills, commands and project settings, so each turn costs less. Applies at the lead's next start.", kind: "switch" },
      { id: "leadConnectors", name: "Lead uses my connectors", note: "Whether the lead keeps your connectors and MCP servers. Off: it hands connector work to agents, and each turn costs a little less. Applies at the lead's next start.", kind: "switch" },
      { id: "leadNotesWithoutAsking", name: LEAD_NOTES_NAME, note: LEAD_NOTES_NOTE, kind: "switch" },
      { id: "leadMessagesAutoAgents", name: "Lead messaging to Auto agents", note: "The lead can type into agents that run in Auto mode.", kind: "switch" },
      { id: "leadMode", name: "Character mode", note: "How your lead sounds. Tone only: facts and rules stay the same. A running lead is told; a new session starts with it.", kind: "select" },
      { link: "agentModel", name: "Agent model and effort", note: "Per space or per kind. Set from an agent's model switch in the sidebar." },
      { link: "permissionMode", name: "Permission mode", note: "Per space. Set in each space's settings." },
    ],
  },
  {
    id: "chat",
    title: "Chat",
    rows: [
      { id: "autocomplete", name: "Autocomplete", note: "Suggest the rest of your message as you type.", kind: "switch" },
      { id: "leadSound", name: "Lead message sound", note: "A soft chime when the lead writes and Got6 is in the background.", kind: "switch" },
      { id: "awayMinutes", name: "After I've been away", note: "How long before Lead opens on the calm view.", kind: "segment" },
    ],
  },
  {
    id: "appearance",
    title: "Appearance",
    rows: [
      { id: "theme", name: "Theme", note: "Colours for Got6. System follows your computer's light or dark mode.", kind: "select" },
      { id: "liveBackground", name: "Live background", note: "Soft animated background behind Lead's chat. Uses a little CPU.", kind: "switch" },
      { id: "liveOnBattery", name: "Show on battery too", note: "Keep the Live background running while unplugged.", kind: "switch" },
    ],
  },
  {
    id: "privacy",
    title: "Privacy and security",
    rows: [
      { id: "prSlopCheck", name: "PR slop check", note: "Check a PR description for filler before it is opened.", kind: "switch" },
      { id: "bugReportRepo", name: "Report bugs to", note: "The GitHub repo (org/repo) that Report a bug files issues in, with your own gh login.", kind: "text" },
    ],
  },
  {
    id: "spending",
    title: "Spending",
    rows: [
      { id: "spendingOn", name: "Spending warning", note: "Tell the lead when an agent or space nears its daily token budget (80%) and again at 100%. The lead tells you. Nothing is stopped.", kind: "switch" },
      { id: "spendingAgentTokens", name: "Budget per agent", note: "Tokens an agent may use in a day before the warning.", kind: "number", unit: { divisor: 1000, suffix: "k" } },
      { id: "spendingSpaceTokens", name: "Budget per space", note: "Tokens all agents in a space may use in a day before the warning.", kind: "number", unit: { divisor: 1000, suffix: "k" } },
    ],
  },
  {
    id: "updates",
    title: "Updates",
    rows: [
      { id: "updateChannel", name: "Update channel", note: "Stable gets releases. Preview also gets preview builds of the next release (main, in a git checkout) and may break.", kind: "segment" },
      { id: "autoUpdate", name: "Auto update", note: "Update by itself once no agent or helper is working.", kind: "switch" },
    ],
  },
]

// The Got6 settings that belong to one agent feature; they sit in that kind's section, not in All agents.
export const FEATURE_SETTINGS: Readonly<Partial<Record<KindFeature, SettingDef>>> = {
  subagentModel: { id: "subagentModel", name: "Sub-agent default model", note: "Used when an agent starts a helper and picks none. A model named on the call wins.", kind: "select" },
  helperCap: { id: "helperCap", name: "Helper cap", note: "Most helpers one agent runs at once.", kind: "number" },
  cacheTtl: { id: "cacheTtl", name: "Cache TTL", note: "How long the conversation stays cached; helpers always use 5m. 1h costs less on long work.", kind: "select" },
  chrome: { id: "claudeInChrome", name: "Claude in Chrome", note: "Lets agents use your browser with your sign-ins.", kind: "switch" },
}

const SOURCE_LABELS: Record<SettingSource, string> = { got6: "Got6 default", claude: "Your Claude settings", policy: "Company policy" }
export function sourceLabel(source: SettingSource): string {
  return SOURCE_LABELS[source]
}

const CHOICE_LABELS: Record<string, string> = {
  inherit: "Same as the agent",
  ask: "Ask",
  auto: "Auto",
  untrusted: "Untrusted",
  trusted: "Trusted",
  system: "System",
  light: "Got6 Light",
  dark: "Got6 Dark",
  "catppuccin-mocha": "Catppuccin Mocha",
  "catppuccin-latte": "Catppuccin Latte",
  "tokyo-night": "Tokyo Night",
  "high-contrast": "High contrast",
  "5m": "5 minutes",
  "1h": "1 hour",
  "15": "15 min",
  "30": "30 min",
  "60": "1 hour",
  "120": "2 hours",
  // The update channel stored as "latest" (kept for saved settings) is shown as Preview.
  latest: "Preview",
}
export function choiceLabel(choice: string): string {
  return CHOICE_LABELS[choice] ?? choice.charAt(0).toUpperCase() + choice.slice(1)
}

export interface SettingRow {
  kind: RowKind
  id: SettingId
  name: string
  note: string
  beta: boolean
  value: SettingValue
  source: SettingSource
  locked: boolean
  lockedWhy: string | null
  // Differs from Got6's default, so Reset is offered.
  changed: boolean
  choices: readonly string[]
  // The unit's divisor and suffix for a number shown in thousands, else 1 and "".
  divisor: number
  suffix: string
  // Bounds in the shown unit.
  range: { min: number; max: number } | null
}
export interface LinkRow {
  kind: "link"
  link: LinkId
  name: string
  note: string
}
export type Row = SettingRow | LinkRow
export interface Group {
  id: string
  title: string
  rows: Row[]
}

export function settingRow(def: SettingDef, view: SettingsView | null): SettingRow {
  const found = view?.settings.find((setting) => setting.id === def.id)
  const value = found?.value ?? SETTING_DEFAULTS[def.id]
  const divisor = def.unit?.divisor ?? 1
  const range = SETTING_RANGES[def.id]
  const locked = found?.locked ?? false
  return {
    kind: def.kind,
    id: def.id,
    name: def.name,
    note: def.note,
    beta: def.beta === true,
    value,
    source: locked ? "policy" : (found?.source ?? "got6"),
    locked,
    lockedWhy: locked ? (found?.lockedWhy ?? "Set by your company.") : null,
    changed: !locked && value !== SETTING_DEFAULTS[def.id],
    choices: SETTING_CHOICES[def.id] ?? [],
    divisor,
    suffix: def.unit?.suffix ?? "",
    range: range === undefined ? null : { min: range.min / divisor, max: range.max / divisor },
  }
}

export function buildGroups(view: SettingsView | null): Group[] {
  return SETTING_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    rows: group.rows.map((def): Row => ("link" in def ? { kind: "link", link: def.link, name: def.name, note: def.note } : settingRow(def, view))),
  }))
}

// Autocomplete and the lead chime are read per browser, so the page shows this browser's choice, not the stored one.
export const BROWSER_PREF_IDS = ["autocomplete", "leadSound"] as const
export type BrowserPrefs = Partial<Record<(typeof BROWSER_PREF_IDS)[number], boolean>>

export function withBrowserPrefs(view: SettingsView | null, prefs: BrowserPrefs): SettingsView | null {
  if (view === null) return null
  return {
    ...view,
    settings: view.settings.map((setting) => {
      const local = (BROWSER_PREF_IDS as readonly string[]).includes(setting.id) ? prefs[setting.id as keyof BrowserPrefs] : undefined
      return local === undefined || setting.locked ? setting : { ...setting, value: local }
    }),
  }
}

export function anyLocked(view: SettingsView | null): boolean {
  return view?.settings.some((setting) => setting.locked) ?? false
}

// What the owner typed in a number box, as the value to store, or null when it is not allowed.
export function parseNumberInput(row: SettingRow, text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const checked = checkSettingValue(row.id, Number(trimmed) * row.divisor)
  return typeof checked === "number" ? checked : null
}

export function shownNumber(row: SettingRow): number {
  return typeof row.value === "number" ? row.value / row.divisor : 0
}

// 1.84M, 620k, 950.
export function formatTokens(tokens: number | null): string {
  if (tokens === null) return "Not known"
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`
  return String(tokens)
}

export type SaveFailure = "locked" | "bad" | "network"
export function saveFailureText(failure: SaveFailure): string {
  if (failure === "locked") return "Locked by company policy."
  if (failure === "bad") return "That value is not allowed."
  return "Could not save. Nothing changed."
}

// Settings shown by their own panel instead of a row: the Voice panel owns its switches (it also offers the downloads).
export const PANEL_SETTING_IDS: readonly SettingId[] = ["voiceOn", "speakEngine", "talkOn"]
