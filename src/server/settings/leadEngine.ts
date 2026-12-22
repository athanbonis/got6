import { isRecord } from "../../shared/guards.js"
import { checkModelId, isProviderId, type ProviderId } from "../engine/claude/claudeProviders.js"

export type { ProviderId }

// What runs the lead: an agent kind and, for a kind that can run on an API provider, an optional provider and model.
// Pure rules only; the file is leadEngineStore.ts, the routes leadEngineRoutes.ts. Agent-neutral: a kind is just a name here.

export interface LeadEngineChoice {
  kind: string
  // null: the kind's normal login.
  provider: ProviderId | null
  // A provider's own model id, or with no provider the kind's own model (an id its login offers); null: its default.
  model: string | null
  // The kind's effort id; null or left out: its default.
  effort?: string | null
}

// How a start will run: the choice, or what automatic found.
export interface LeadRun extends LeadEngineChoice {
  automatic: boolean
}

// What this computer can do, asked by kind. Pure functions of the machine, given by the caller.
export interface LeadFacts {
  // Kinds that can lead, in the order they are tried.
  kinds: readonly string[]
  // Every agent kind Got6 knows, led or not, so a page can say which ones cannot lead at all.
  allKinds: readonly string[]
  installed: (kind: string) => boolean
  // false only when the kind's own login is known to be missing; null when it cannot be told.
  loginWorks: (kind: string) => Promise<boolean | null>
  // Whether the kind can run on an API provider.
  providerKind: (kind: string) => boolean
  // Whether the provider could start a run now.
  providerReady: (id: ProviderId) => boolean
  // The kind's lead runs held: no commands, no edits, project files only through Got6's read tool. Absent: none does.
  held?: (kind: string) => boolean
  // The kind's own model and effort ids for a value, or null when it offers no such one. Absent: none is taken.
  loginModel?: (kind: string, model: string) => string | null
  effortOf?: (kind: string, effort: string) => string | null
}

export type LeadResolved = { ok: true; run: LeadRun } | { ok: false; error: "no_lead_kind" | "bad_choice" }

// A saved choice is used as it is: no quiet fall back to another login or provider (a provider that cannot start refuses at
// the start). A file that cannot be used refuses too. Automatic never picks a provider (the owner's rule: an API key is used
// only when chosen), and never a kind that is not installed: the first installed kind whose own login is not known missing,
// else the first installed kind (its start then shows the sign-in problem), else a refusal, no_lead_kind.
export async function resolveLeadEngine(choice: LeadEngineChoice | null, facts: LeadFacts, unusable = false): Promise<LeadResolved> {
  if (unusable) return { ok: false, error: "bad_choice" }
  if (choice !== null) return facts.kinds.includes(choice.kind) ? { ok: true, run: { ...choice, automatic: false } } : { ok: false, error: "bad_choice" }
  const installed = facts.kinds.filter((kind) => facts.installed(kind))
  for (const kind of installed) {
    // A check that fails is not known, which still counts (as in the Settings list).
    if ((await facts.loginWorks(kind).catch(() => null)) !== false) return { ok: true, run: { kind, provider: null, model: null, automatic: true } }
  }
  const first = installed[0]
  return first === undefined ? { ok: false, error: "no_lead_kind" } : { ok: true, run: { kind: first, provider: null, model: null, automatic: true } }
}

export type LeadEngineBody = { ok: true; choice: LeadEngineChoice | null } | { ok: false }

// A request body: {auto: true} for automatic, else {kind, provider?, model?}. Only known values; null provider or model clears.
export function checkLeadEngineBody(body: unknown, facts: Pick<LeadFacts, "kinds" | "providerKind" | "loginModel" | "effortOf">): LeadEngineBody {
  if (!isRecord(body)) return { ok: false }
  if (body.auto === true) return Object.keys(body).length === 1 ? { ok: true, choice: null } : { ok: false }
  const kind = body.kind
  if (typeof kind !== "string" || !facts.kinds.includes(kind)) return { ok: false }
  const provider = body.provider ?? null
  if (provider !== null && (!isProviderId(provider) || !facts.providerKind(kind))) return { ok: false }
  const rawEffort = body.effort ?? null
  const effort = rawEffort === null || rawEffort === "" ? null : typeof rawEffort === "string" ? (facts.effortOf?.(kind, rawEffort) ?? undefined) : undefined
  if (effort === undefined) return { ok: false }
  const withEffort = effort === null ? {} : { effort }
  const rawModel = body.model ?? null
  if (rawModel === null || rawModel === "") return { ok: true, choice: { kind, provider, model: null, ...withEffort } }
  // With a provider, the provider's own id; with the normal login, one of the kind's own models.
  const model = provider === null ? (typeof rawModel === "string" ? (facts.loginModel?.(kind, rawModel) ?? null) : null) : checkModelId(rawModel)
  return model === null ? { ok: false } : { ok: true, choice: { kind, provider, model, ...withEffort } }
}

// A saved file's content: a choice, or "unusable" for a file that cannot be read as a choice. A missing file is automatic and is
// handled by the caller (null raw).
export function parseLeadEngine(raw: string, facts: Pick<LeadFacts, "kinds" | "providerKind" | "loginModel" | "effortOf">): LeadEngineChoice | null | "unusable" {
  try {
    const checked = checkLeadEngineBody(JSON.parse(raw), facts)
    return checked.ok ? checked.choice : "unusable"
  } catch {
    return "unusable"
  }
}
