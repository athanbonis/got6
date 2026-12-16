import type { Group, Row } from "./settingsRows.js"

export type IconKey = "general" | "lead" | "agents" | "accounts" | "notify" | "look" | "privacy" | "spend" | "about"
export interface SectionDef {
  id: string
  title: string
  lede: string
  icon: IconKey
  // Setting ids and link ids that sit in this section, in order.
  rows: readonly string[]
}

export const SECTION_DEFS: readonly SectionDef[] = [
  { id: "profile", title: "Profile", lede: "Your name and avatar.", icon: "accounts", rows: [] },
  { id: "general", title: "General", lede: "Updates and chat basics.", icon: "general", rows: ["updateChannel", "autoUpdate", "autocomplete", "awayMinutes"] },
  { id: "lead", title: "Lead", lede: "How your lead talks to you and what it may do.", icon: "lead", rows: ["leadPermissionMode", "leadNotesWithoutAsking", "leadMessagesAutoAgents", "leadMode"] },
  { id: "agents", title: "Agents & providers", lede: "What agents may do on their own, and the providers that can run them.", icon: "agents", rows: ["autoHandover", "handoverTokens", "handoverPercent", "hibernate", "hibernateMinutes", "resumeAfterLimit", "commandQueue", "commandQueueSlots", "repoTrustDefault", "agentModel", "permissionMode"] },
  { id: "accounts", title: "Accounts", lede: "Which sign-ins agents can use.", icon: "accounts", rows: ["multiAccounts"] },
  { id: "notify", title: "Notifications & sound", lede: "When Got6 tells you something.", icon: "notify", rows: ["leadSound"] },
  { id: "extensions", title: "Extensions (beta)", lede: "Add-ons that run on this computer.", icon: "agents", rows: [] },
  { id: "phone", title: "Devices", lede: "Use Got6 from your laptop or phone on your own network. Agents keep running on this computer. Off by default.", icon: "privacy", rows: [] },
  { id: "voice", title: "Voice", lede: "Talk instead of type, and hear the lead's replies. Off by default.", icon: "notify", rows: [] },
  { id: "spend", title: "Spending", lede: "A heads-up when agents use a lot of tokens.", icon: "spend", rows: ["spendingOn", "spendingAgentTokens", "spendingSpaceTokens"] },
  { id: "look", title: "Appearance", lede: "How Got6 looks.", icon: "look", rows: ["theme", "liveBackground", "liveOnBattery"] },
  { id: "gate", title: "Quality gate", lede: "Which checks fill each slot of a PR.", icon: "privacy", rows: [] },
  { id: "privacy", title: "Privacy and security", lede: "What Got6 checks before it shares.", icon: "privacy", rows: ["prSlopCheck", "bugReportRepo"] },
  { id: "about", title: "About", lede: "This Got6, and the work of others in it.", icon: "about", rows: [] },
]

// Old section ids that now live inside another section: where a link to the old id lands.
export const SECTION_ALIASES: Readonly<Record<string, { section: string; anchor: string }>> = {
  providers: { section: "agents", anchor: "settings-row-providersGroup" },
  connections: { section: "agents", anchor: "settings-row-connectionsGroup" },
}

export function resolveSection(id: string): { section: string; anchor: string | null } {
  return SECTION_ALIASES[id] ?? { section: id, anchor: null }
}

export interface Section {
  def: SectionDef
  rows: Row[]
}

function rowKey(row: Row): string {
  return row.kind === "link" ? row.link : row.id
}

// Regroups the page's rows into the v2 sections. A row with no section stays in General, so none is lost.
export function buildSections(groups: readonly Group[]): Section[] {
  const all = groups.flatMap((group) => group.rows)
  const placed = new Set<string>()
  const sections = SECTION_DEFS.map((def) => {
    const rows = def.rows.flatMap((key) => all.filter((row) => rowKey(row) === key))
    for (const row of rows) placed.add(rowKey(row))
    return { def, rows }
  })
  const first = sections.find((section) => section.def.id === "general")
  if (first !== undefined) first.rows.push(...all.filter((row) => !placed.has(rowKey(row))))
  return sections
}

export interface SearchItem {
  key: string
  section: string
  name: string
  note: string
}

const SYNONYMS: Readonly<Record<string, string>> = {
  theme: "switch system dark light color colour mode night catppuccin tokyo contrast",
  leadSound: "chime audio bell ding volume",
  leadMode: "how your lead sounds wingman relaxed tone personality",
  liveBackground: "animation motion wallpaper",
  liveOnBattery: "power laptop",
  autoUpdate: "upgrade install",
  updateChannel: "version release beta preview stable",
  multiAccounts: "login profiles switch",
  prSlopCheck: "pull request filler",
  autoHandover: "context compact summary",
  resumeAfterLimit: "usage limit reset resume continue auto",
  hibernate: "hibernation memory ram idle stop resume",
  spendingOn: "budget limit cost money tokens warning",
}

// Settings that are not rows (they have their own controls), also found by their old menu names.
export const EXTRA_ITEMS: readonly SearchItem[] = [
  { key: "profileName", section: "profile", name: "Edit name", note: "Your display name. Rename yourself profile" },
  { key: "profileAvatar", section: "profile", name: "Change avatar", note: "Your picture. Photo icon profile" },
  { key: "notifications", section: "notify", name: "Notifications", note: "Desktop notifications on or off. Alerts" },
  { key: "phoneAccess", section: "phone", name: "Device access", note: "Devices, phone, laptop, mobile, tablet, add or pair a device, QR code, Wi-Fi, LAN, Tailscale, remote, Lead only, full access" },
  { key: "extensions", section: "extensions", name: "Extensions (beta)", note: "Add-ons, plugins, install" },
  { key: "leadEngine", section: "lead", name: "What runs the lead", note: "Which agent runs the lead. Automatic, Claude, Codex, OpenRouter, Bedrock, your own API, provider, model, engine, brain. Takes effect at the lead's next fresh start" },
  { key: "agentsSection", section: "agents", name: "Agents", note: "Agents and models. Agents & providers. Claude Code, Codex, Kimi, Grok" },
  { key: "providersGroup", section: "agents", name: "Providers (beta)", note: "API providers. OpenRouter, Amazon Bedrock, your own API" },
  { key: "connectionsGroup", section: "agents", name: "Connections", note: "GitHub, Jira, Slack, Calendar, Gmail. What each agent can reach. MCP connectors, sign-in" },
  { key: "about", section: "about", name: "About", note: "Version, licences, credits, logos, themes by others" },
]

export function searchItems(sections: readonly Section[]): SearchItem[] {
  const items = sections.flatMap((section) => section.rows.map((row) => ({ key: rowKey(row), section: section.def.id, name: row.name, note: `${row.note} ${SYNONYMS[rowKey(row)] ?? ""}` })))
  return [...items, ...EXTRA_ITEMS]
}

// Every word must appear in the name or note, case-insensitive; at most eight hits.
export function searchSettings(items: readonly SearchItem[], query: string): SearchItem[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "")
  return items.filter((item) => words.every((word) => `${item.name} ${item.note}`.toLowerCase().includes(word))).slice(0, 8)
}
