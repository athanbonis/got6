// The owner profile: a few short facts the lead is told about the owner. Agent-neutral; checked here, on the server and in the page.

export const REPLY_LENGTHS = ["short", "medium", "long"] as const
export type ReplyLength = (typeof REPLY_LENGTHS)[number]

export const MAX_NAME = 40
export const MAX_TONE = 80
export const MAX_PROJECTS = 5
export const MAX_PROJECT_NAME = 40

export interface OwnerProfile {
  name: string
  // "" until chosen.
  length: ReplyLength | ""
  tone: string
  // Up to five names, joined with ", ".
  projects: string
  // An IANA name, or "".
  timezone: string
}

export type OwnerProfilePatch = Partial<OwnerProfile>

export const EMPTY_OWNER_PROFILE: OwnerProfile = { name: "", length: "", tone: "", projects: "", timezone: "" }

const oneLine = (raw: string): string => raw.replace(/\s+/g, " ").trim()

export function isReplyLength(value: unknown): value is ReplyLength {
  return typeof value === "string" && (REPLY_LENGTHS as readonly string[]).includes(value)
}

export function isTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || value.length > 60) return false
  try {
    new Intl.DateTimeFormat("en", { timeZone: value })
    return true
  } catch {
    return false
  }
}

// A list or free text as at most MAX_PROJECTS names, each cut to MAX_PROJECT_NAME, joined with ", ".
export function clampProjects(raw: string): string {
  const names = raw.split(/[,\n;]/).map(oneLine).filter((one) => one !== "")
  return names.slice(0, MAX_PROJECTS).map((one) => one.slice(0, MAX_PROJECT_NAME).trim()).join(", ")
}

export type PatchResult = { ok: true; patch: OwnerProfilePatch } | { ok: false; error: string }

// A partial update: only the fields given. Text is trimmed and cut to its limit; a "" clears the field.
// A reply length or timezone that is not valid is refused, never guessed.
export function checkProfilePatch(raw: unknown): PatchResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "Send the fields as an object." }
  const input: Record<string, unknown> = { ...raw }
  const patch: OwnerProfilePatch = {}
  const text = (key: "name" | "tone", max: number): void => {
    const value = input[key]
    if (value === undefined) return
    if (typeof value !== "string") throw new Error(`${key}: text.`)
    patch[key] = oneLine(value).slice(0, max).trim()
  }
  try {
    text("name", MAX_NAME)
    text("tone", MAX_TONE)
    if (input.projects !== undefined) {
      const projects = Array.isArray(input.projects) ? input.projects.filter((one): one is string => typeof one === "string").join(",") : input.projects
      if (typeof projects !== "string") throw new Error("projects: text or a list of names.")
      patch.projects = clampProjects(projects)
    }
    const length = input.length
    if (length !== undefined) {
      if (length !== "" && !isReplyLength(length)) throw new Error(`length: ${REPLY_LENGTHS.join(", ")} or empty.`)
      patch.length = length
    }
    const zone = input.timezone
    if (zone !== undefined) {
      if (zone !== "" && !isTimezone(zone)) throw new Error("timezone: an IANA name such as Europe/Athens.")
      patch.timezone = zone
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Bad profile." }
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "Give at least one of name, length, tone, projects, timezone." }
  return { ok: true, patch }
}

// What is stored, read back: each field checked again, anything wrong dropped.
export function parseOwnerProfile(raw: unknown): OwnerProfile {
  if (typeof raw !== "object" || raw === null) return EMPTY_OWNER_PROFILE
  const checked = checkProfilePatch({ ...raw })
  return checked.ok ? { ...EMPTY_OWNER_PROFILE, ...checked.patch } : EMPTY_OWNER_PROFILE
}

export function applyPatch(profile: OwnerProfile, patch: OwnerProfilePatch): OwnerProfile {
  return { ...profile, ...patch }
}

const FIELD_LABELS: Record<keyof OwnerProfile, string> = { name: "name", length: "reply length", tone: "tone", projects: "projects", timezone: "timezone" }

// The names of the fields that differ, never their values.
export function changedFields(before: OwnerProfile, after: OwnerProfile): string[] {
  const keys: readonly (keyof OwnerProfile)[] = ["name", "length", "tone", "projects", "timezone"]
  return keys.filter((key) => before[key] !== after[key]).map((key) => FIELD_LABELS[key])
}

export function profileIsEmpty(profile: OwnerProfile): boolean {
  return profile.name === "" && profile.length === "" && profile.tone === "" && profile.projects === "" && profile.timezone === ""
}

// The lead's lines: "The owner: Athan, Europe/Athens. Replies: short, plain. Main projects: got6, site." "" when empty.
export function ownerProfileLines(profile: OwnerProfile): string {
  const who = [profile.name, profile.timezone].filter((one) => one !== "")
  const replies = [profile.length, profile.tone].filter((one) => one !== "")
  return [who.length === 0 ? "" : `The owner: ${who.join(", ")}.`, replies.length === 0 ? "" : `Replies: ${replies.join(", ")}.`, profile.projects === "" ? "" : `Main projects: ${profile.projects}.`].filter((one) => one !== "").join(" ")
}
