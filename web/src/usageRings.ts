import { formatClock } from "./format.js"
import type { AccountUsage, LimitWindow, LimitWindowName } from "../../src/shared/types.js"
import { type ContextLevel, timeLeftWords } from "./usage.js"
import { type AccountBars, accountBars, fillFraction } from "./usageBars.js"

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
// From this many accounts the top bar uses the compact label.
const COMPACT_FROM = 2
// A name longer than this shows as initials.
const SHORT_NAME_MAX = 8

// High usage only warns while the reset is still far off: [percent, more than this left].
const RULES: Record<LimitWindowName, { amber: [number, number]; red: [number, number] }> = {
  fiveHour: { amber: [70, HOUR_MS], red: [90, 30 * MINUTE_MS] },
  sevenDay: { amber: [70, DAY_MS], red: [90, 6 * HOUR_MS] },
}

export function ringLevel(window: LimitWindowName, percent: number, msLeft: number): ContextLevel {
  const { amber, red } = RULES[window]
  if (percent >= red[0] && msLeft > red[1]) return "red"
  if (percent >= amber[0] && msLeft > amber[1]) return "amber"
  return "quiet"
}

// "19:00" today, "Wed 09:00" on another day; local time, in the device's format.
export function resetClock(resetsAt: number, now: number): string {
  const date = new Date(resetsAt)
  const time = formatClock(date.toISOString())
  return date.toDateString() === new Date(now).toDateString() ? time : `${DAYS[date.getDay()]} ${time}`
}

export interface RingLabel {
  // Shown before the time in the wide label: "resets", "resets in" or "week".
  word: string
  // Whether the compact label swaps the word for the reset icon.
  icon: boolean
  time: string
}

// The clock time, or a countdown ("45m") in the last hour.
function resetTime(msLeft: number, resetsAt: number, now: number): { countdown: boolean; time: string } {
  if (msLeft > HOUR_MS) return { countdown: false, time: resetClock(resetsAt, now) }
  return { countdown: true, time: `${Math.max(1, Math.ceil(msLeft / MINUTE_MS))}m` }
}

// Null when the ring shows bare: a window already reset, or a calm week more than a day from its reset.
export function ringLabel(window: LimitWindowName, limit: LimitWindow, now: number): RingLabel | null {
  const msLeft = limit.resetsAt - now
  if (msLeft <= 0) return null
  const { countdown, time } = resetTime(msLeft, limit.resetsAt, now)
  if (window === "fiveHour") return { word: countdown ? "resets in" : "resets", icon: true, time }
  if (msLeft >= DAY_MS && ringLevel(window, limit.percent, msLeft) === "quiet") return null
  return { word: "week", icon: false, time }
}

// The longest added account name shown whole in the top bar; longer ones are cut, the full name is on hover.
const ACCOUNT_LABEL_MAX = 12
// Between the kind's label and an added account's own (accountOwnerLabel).
const OWNER_SEPARATOR = " - "

const cut = (text: string, max: number): string => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join("")}…`)

// A short name for an account: an added account's own name ("Claude - Work" → "Work"), as given when short, else
// initials ("j.doe@x.com" → "JD").
export function shortAccountName(owner: string | null): string | null {
  if (owner === null) return null
  const at = owner.indexOf(OWNER_SEPARATOR)
  if (at > 0 && owner.slice(at + OWNER_SEPARATOR.length).trim() !== "") return cut(owner.slice(at + OWNER_SEPARATOR.length).trim(), ACCOUNT_LABEL_MAX)
  const [name, domain] = owner.trim().split("@")
  if (domain === undefined && name.length <= SHORT_NAME_MAX && !/\s/.test(name)) return name
  const words = name.split(/[\s._-]+/).filter((word) => word !== "")
  if (words.length === 0) return null
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return words
    .slice(0, 3)
    .map((word) => word[0].toUpperCase())
    .join("")
}

const WINDOWS: readonly { key: LimitWindowName; name: string }[] = [
  { key: "fiveHour", name: "5-hour" },
  { key: "sevenDay", name: "Weekly" },
]

export interface Ring {
  key: LimitWindowName
  percent: number
  fill: number
  level: ContextLevel
  label: RingLabel | null
  meterLabel: string
  valueText: string
  // Hover text with the exact figures.
  title: string
}

function ring(key: LimitWindowName, name: string, limit: LimitWindow, owner: string | null, now: number): Ring {
  const meterLabel = owner ? `${owner} ${name} usage` : `${name} usage`
  const msLeft = limit.resetsAt - now
  const who = owner === null ? "" : `${owner} · `
  if (msLeft <= 0) return { key, percent: 0, fill: 0, level: "quiet", label: null, meterLabel, valueText: "0% used, reset", title: `${who}${name} 0% used · reset` }
  const percent = Math.round(limit.percent)
  const level = ringLevel(key, percent, msLeft)
  const when = `resets ${resetClock(limit.resetsAt, now)}, in ${timeLeftWords(limit.resetsAt, now)}`
  return {
    key,
    percent,
    fill: fillFraction(percent),
    level,
    // The top bar stays bare until a limit is close: amber or red.
    label: level === "quiet" ? null : ringLabel(key, limit, now),
    meterLabel,
    valueText: `${percent}% used, ${when}`,
    title: `${who}${name} ${percent}% used · ${when}`,
  }
}

export interface RingGroup {
  group: AccountBars
  // Shown only beside other accounts; null when the owner is unknown.
  name: string | null
  rings: Ring[]
}

export interface TopBarRings {
  compact: boolean
  groups: RingGroup[]
}

// Names for the groups shown side by side; when two would read the same (one name used for two agent kinds), those show
// the kind too ("Codex · Work").
function groupNames(owners: readonly (string | null)[]): (string | null)[] {
  const names = owners.map(shortAccountName)
  return names.map((name, index) => {
    const owner = owners[index]
    if (name === null || owner === null || names.filter((other) => other === name).length < 2) return name
    const at = owner.indexOf(OWNER_SEPARATOR)
    return at > 0 ? `${owner.slice(0, at)} · ${name}` : name
  })
}

// Side by side there is no room for the week's time; its ring still shows its colour and the hover has the figures.
function trimWeek(entry: Ring, compact: boolean): Ring {
  return compact && entry.key === "sevenDay" ? { ...entry, label: null } : entry
}

export function topBarRings(accounts: readonly AccountUsage[], now: number): TopBarRings {
  const groups = accountBars(accounts, now)
  const names = groupNames(groups.map((group) => group.owner))
  const byKey = new Map(accounts.map((account, index) => [account.owner ?? `account-${index}`, account]))
  return {
    compact: groups.length >= COMPACT_FROM,
    groups: groups.map((group, index) => {
      const account = byKey.get(group.key)
      const rings = group.usage === null || account === undefined ? [] : WINDOWS.flatMap(({ key, name }) => {
        const limit = account[key]
        return limit === null ? [] : [trimWeek(ring(key, name, limit, group.owner, now), groups.length >= COMPACT_FROM)]
      })
      return { group, name: groups.length > 1 ? (names[index] ?? null) : null, rings }
    }),
  }
}

// The drawn arc of a ring and the rest of its circle.
export function ringDash(fill: number, radius: number): { dash: number; gap: number } {
  const circle = 2 * Math.PI * radius
  const share = Number.isFinite(fill) ? Math.min(1, Math.max(0, fill)) : 0
  const dash = share * circle
  return { dash, gap: circle - dash }
}
