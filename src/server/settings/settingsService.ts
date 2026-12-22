import { SETTING_DEFAULTS, type SettingId, type SettingSource, type SettingValue, type SettingView, type SettingsView } from "../../shared/got6Settings.js"
import type { ReadClaudeSources } from "../engine/claude/claudeSettingsRead.js"
import type { TokenSettings } from "../engine/headless.js"
import type { SettingsStore } from "./settingsStore.js"

// What each setting is called in the Activity line.
const LABELS: Readonly<Record<SettingId, string>> = {
  subagentModel: "helper model",
  helperCap: "helper cap",
  handoverTokens: "handover tokens",
  handoverPercent: "handover mark",
  cacheTtl: "cache TTL",
  autoHandover: "auto handover",
  hibernate: "sleep when idle",
  hibernateMinutes: "sleep after minutes",
  resumeAfterLimit: "go on after a usage limit",
  commandQueue: "heavy command queue",
  commandQueueSlots: "heavy command slots",
  leadPermissionMode: "lead permissions",
  leadMaxAgents: "agents the lead may start",
  leadChoresOff: "lead keeps chores off its shell",
  leadBusySeconds: "lead busy wait",
  leadNotesWithoutAsking: "lead notes without asking",
  leadMessagesAutoAgents: "lead messages auto agents",
  repoTrustDefault: "trust all repos by default",
  autocomplete: "autocomplete",
  leadSound: "lead message sound",
  haptics: "haptics",
  leadMode: "lead character mode",
  leadTrimmed: "trimmed lead",
  leadConnectors: "lead uses my connectors",
  claudeInChrome: "Claude in Chrome",
  agentArtifacts: "claude.ai artifacts",
  prSlopCheck: "PR slop check",
  theme: "theme",
  updateChannel: "update channel",
  autoUpdate: "auto update",
  multiAccounts: "multiple accounts",
  bugReportRepo: "bug report repo",
  spendingOn: "spending warning",
  voiceOn: "voice input",
  speakEngine: "voice for reading aloud",
  talkOn: "talk mode",
  spendingAgentTokens: "budget per agent",
  spendingSpaceTokens: "budget per space",
}

const LOCKED_WHY = "Set by your company's policy."
const CLAUDE_WHY = "Set in your Claude settings. Change it there."

function shown(value: SettingValue): string {
  return typeof value === "boolean" ? (value ? "on" : "off") : String(value)
}

export type ChangeResult = { ok: true } | { ok: false; error: "locked" }

export interface SettingsService {
  view(): SettingsView
  // The value in force: policy, else the owner's Claude settings, else Got6's own, else the default. Read at each run start.
  value(id: SettingId): SettingValue
  change(id: SettingId, value: SettingValue): Promise<ChangeResult>
  tokenSettings(): TokenSettings
}

export interface SettingsServiceDeps {
  store: SettingsStore
  sources: ReadClaudeSources
  // The Activity line for a change.
  log?: (text: string) => void
  tokensToday?: () => number | null
}

export function createSettingsService(deps: SettingsServiceDeps): SettingsService {
  const own = (id: SettingId): SettingValue => deps.store.get(id) ?? SETTING_DEFAULTS[id]
  const resolve = (id: SettingId, sources = deps.sources()): { value: SettingValue; source: SettingSource } => {
    const policy = sources.policy[id]
    if (policy !== undefined) return { value: policy, source: "policy" }
    const user = sources.user[id]
    if (user !== undefined) return { value: user, source: "claude" }
    return { value: own(id), source: "got6" }
  }
  const text = (id: SettingId): string => String(resolve(id).value)
  const number = (id: SettingId): number => Number(resolve(id).value)
  return {
    view() {
      const sources = deps.sources()
      const settings = (Object.keys(SETTING_DEFAULTS) as SettingId[]).map((id): SettingView => {
        const found = resolve(id, sources)
        // A value from the owner's Claude settings wins in every run too, so it is changed there, not here.
        const locked = found.source !== "got6"
        return { id, value: found.value, source: found.source, locked, lockedWhy: found.source === "policy" ? LOCKED_WHY : locked ? CLAUDE_WHY : null }
      })
      return { settings, tokensToday: deps.tokensToday?.() ?? null }
    },
    value: (id) => resolve(id).value,
    async change(id, value) {
      if (resolve(id).source !== "got6") return { ok: false, error: "locked" }
      const before = own(id)
      await deps.store.set(id, value)
      if (before !== value) {
        try {
          deps.log?.(`Settings: ${LABELS[id]} ${shown(before)} → ${shown(value)}`)
        } catch {
          // The log must never fail a saved change.
        }
      }
      return { ok: true }
    },
    tokenSettings: () => ({ subagentModel: text("subagentModel"), helperCap: number("helperCap"), cacheTtl: text("cacheTtl"), contextTokens: number("handoverTokens"), leadTrimmed: resolve("leadTrimmed").value === true, leadConnectors: resolve("leadConnectors").value === true, agentArtifacts: resolve("agentArtifacts").value === true }),
  }
}
