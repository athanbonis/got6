import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkKeyValue, checkLabel, checkModelId, checkProviderConfig, defaultLabel, EMPTY_PROVIDER, isProviderId, isProviderType, keyBinding, keyEnding, LOCAL_DEFAULT_URL, OLD_PROVIDER, OLD_PROVIDER_IDS, providerStartEnv, type ProviderConfig, type ProviderEntry, type ProviderId, type ProviderType } from "../engine/claude/claudeProviders.js"
import { loadOpenRouterModels, type LiveModel } from "../engine/claude/openRouterModels.js"
import { writeAtomically } from "../core/folders.js"
import { keepCopy, openProviderSecrets } from "./providerSecrets.js"
import { probeModels, type ProbeFetch, type ProbeResult } from "./providerProbe.js"

// API providers for the Claude kind (beta). providers.json in the data folder is a list of entries (an id, a label, a type and
// settings): names and addresses only, including the NAME of the environment variable that has a key, never a key. A key the
// owner pastes is in provider-secrets.json (providerSecrets.ts). Each entry is turned on in Settings.

export interface AgentKey {
  paneId: string
  name: string
}
export interface SpaceKey {
  id: string
  label: string
}

export interface ProviderView {
  id: ProviderId
  // The owner's name for it.
  label: string
  // The name to show in lists: the label, with a number after it where two entries share one.
  shown: string
  type: ProviderType
  config: ProviderConfig
  // Only whether the named variable has a value now; never the value.
  keyPresent: boolean
  // Whether a pasted key is saved for this entry, and its last 4 characters (none for a short key). Never the key.
  keySet: boolean
  keyEnding: string | null
  // What would stop working if it were removed.
  usedBy: { spaces: number; agents: number; lead: boolean }
}

// provider and modelSet: which entry the run uses and whether a model is set for it (its own or the one chosen for the lead).
// keepsModelId: an address that may lead to Anthropic itself, so the normal login's model id is kept when no model is set.
export type RunProvider = { id: ProviderId; modelSet: boolean; keepsModelId?: boolean }
export type ProviderRun = { ok: true; env: Record<string, string>; secret: string | null; label: string; provider: RunProvider } | { ok: false; note: string }

export type ProviderChange = { keyCleared: boolean }

export interface ProvidersStore {
  view(): ProviderView[]
  // A new entry from {type, label?, ...config, key?}; null when something is bad (no key is saved then either).
  create(input: unknown): Promise<{ id: ProviderId } | null>
  // Saves the fields given (label, type, the config and a pasted key); null when one is bad or the entry is not there. A change
  // of type or address without a new key drops the pasted one (keyCleared): it is never sent to a new address.
  setConfig(id: ProviderId, patch: unknown): Promise<ProviderChange | null>
  // Deletes the entry and its key. Pins to it stay, and refuse to start. False when it is not there.
  remove(id: ProviderId): Promise<boolean>
  // False when the key is not usable or the entry is not there.
  setKey(id: ProviderId, key: unknown): Promise<boolean>
  clearKey(id: ProviderId): Promise<boolean>
  // Asks the entry's own saved address for its models list; null when the entry is not there or has no address to ask.
  test(id: ProviderId, fetch: ProbeFetch): Promise<ProbeResult | null>
  // OpenRouter's live list with prices, greyed by what the entry's key may use; null when the entry is not OpenRouter or the
  // list cannot be read. The key goes only into the request header.
  liveModels(id: ProviderId, fetch: ProbeFetch): Promise<LiveModel[] | null>
  // A space's provider; null goes back to the normal login. False when that provider is off or not there.
  setSpace(space: SpaceKey, id: ProviderId | null): Promise<boolean>
  spaceChoice(space: SpaceKey): ProviderId | null
  // An agent's own choice, only before its first run (false after). The agent beats its space.
  setAgent(agent: AgentKey, id: ProviderId | null, model?: string | null): Promise<boolean>
  agentChoice(agent: AgentKey): ProviderId | null
  // A switch of place for an agent that has run: its pin moves to id (null: the kind's own login) with the provider's model;
  // its next run, fresh or resumed, uses it. False when that provider is off or not there, or the model is not an id.
  switchAgent(agent: AgentKey, id: ProviderId | null, model?: string | null): Promise<boolean>
  // The provider's model the agent is pinned to; null when none is set for it.
  agentModel(agent: AgentKey): string | null
  hasStarted(agent: AgentKey): boolean
  // The provider the agent started on; null for the normal login.
  startedProvider(agent: AgentKey): ProviderId | null
  // The provider's name for an agent that started on one, to show beside the agent.
  startedLabel(agent: AgentKey): string | undefined
  // What a run starts with: null for the normal login, else the environment for the provider or a plain note on why it
  // cannot start. A new session decides (agent, space, normal login) and pins it; a resume keeps the pinned one.
  startFor(run: { kind: string; agent: AgentKey; space: SpaceKey; lead: boolean; fresh: boolean }): ProviderRun | null
  // The provider a new agent's first start would use (its own choice, else its space's) and whether a model is set for it; null for the normal login.
  firstRun(agent: AgentKey, space: SpaceKey): RunProvider | null
  // Whether the provider could start a run now: on, and with what it needs. Never reads or returns a key.
  ready(id: ProviderId): boolean
  // Every key value Got6 holds, for logs and replies to redact: pasted keys (also of entries that are off, and ones replaced or
  // removed since it started) and the values now in the named variables.
  secretValues(): string[]
}

interface Data {
  providers: ProviderEntry[]
  // Ids that were once used: never given to a new entry, so an old pin can never land on one.
  retired: string[]
  spaces: { id: string; label: string; provider: ProviderId }[]
  agents: { paneId: string; name: string; provider: ProviderId | null; started?: true; model?: string }[]
}

const FILE = "providers.json"
const MAX_BYTES = 256 * 1024
const MAX_AGENTS = 500
const MAX_ENTRIES = 40
const MAX_RETIRED = 500

const FIRST_ENTRIES = ["openrouter", "custom"] as const
const emptyData = (): Data => ({ providers: [], retired: [], spaces: [], agents: [] })

export interface ParsedProviders {
  data: Data
  // The file had the older shape (three fixed entries) and was converted.
  migrated: boolean
  // The file exists but could not be read as it is; a copy is kept before anything writes over it.
  broken: boolean
}

function entryOf(value: unknown): ProviderEntry | null {
  if (!isRecord(value) || !isProviderId(value.id) || !isProviderType(value.type)) return null
  const label = checkLabel(value.label)
  const config = checkProviderConfig(value)
  return label === null || config === null ? null : { id: value.id, label, type: value.type, config }
}

// Reads both shapes: the list, and the older {providers: {openrouter, bedrock, custom}}. Pins keep any id of the right format,
// so one whose entry is gone is still a pin (and refuses to start). leadProvider: the entry the lead is set to, which counts as
// a pin when an older entry is looked at. OpenRouter and Your own API are always kept (Setup offers them); an empty Bedrock with no pin is left out.
export function parseProvidersFile(raw: string | null, leadProvider: ProviderId | null = null): ParsedProviders {
  const data = emptyData()
  if (raw === null) return { data, migrated: false, broken: false }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return { data, migrated: false, broken: true }
    let broken = false
    let migrated = false
    if (Array.isArray(parsed.providers)) {
      for (const item of parsed.providers) {
        const entry = entryOf(item)
        if (entry === null || data.providers.some((one) => one.id === entry.id)) broken = true
        else data.providers.push(entry)
      }
      if (Array.isArray(parsed.retired)) data.retired = parsed.retired.filter(isProviderId).slice(-MAX_RETIRED)
    } else if (isRecord(parsed.providers)) {
      migrated = true
      const saved = parsed.providers
      const pins = (id: string): boolean => leadProvider === id || [...(Array.isArray(parsed.spaces) ? parsed.spaces : []), ...(Array.isArray(parsed.agents) ? parsed.agents : [])].some((pin) => isRecord(pin) && pin.provider === id)
      for (const id of OLD_PROVIDER_IDS) {
        const found = saved[id]
        const config = found === undefined ? EMPTY_PROVIDER : (checkProviderConfig(found) ?? EMPTY_PROVIDER)
        const old = OLD_PROVIDER[id]
        if (old === undefined) continue
        if (id === "bedrock" && JSON.stringify(config) === JSON.stringify(EMPTY_PROVIDER) && !pins(id)) data.retired.push(id)
        else data.providers.push({ id, label: old.label, type: old.type, config })
      }
    }
    if (Array.isArray(parsed.spaces)) data.spaces = parsed.spaces.filter((s): s is Data["spaces"][number] => isRecord(s) && typeof s.id === "string" && typeof s.label === "string" && isProviderId(s.provider))
    if (Array.isArray(parsed.agents)) data.agents = parsed.agents.filter((a): a is Data["agents"][number] => isRecord(a) && typeof a.paneId === "string" && typeof a.name === "string" && (a.provider === null || isProviderId(a.provider)) && (a.started === undefined || a.started === true) && (a.model === undefined || checkModelId(a.model) !== null)).slice(-MAX_AGENTS)
    return { data, migrated, broken }
  } catch {
    return { data: emptyData(), migrated: false, broken: true }
  }
}

// What goes on disk: the entries flat, each with its id, label and type.
function fileText(data: Data): string {
  return JSON.stringify({ ...data, providers: data.providers.map(({ id, label, type, config }) => ({ id, label, type, ...config })) })
}

// The names to show in lists: a label shared by two entries gets a number after it (the first one keeps the plain label).
export function shownLabels(entries: readonly Pick<ProviderEntry, "id" | "label">[]): Map<ProviderId, string> {
  const seen = new Map<string, number>()
  return new Map(entries.map((entry) => {
    const same = entry.label.toLowerCase()
    const n = (seen.get(same) ?? 0) + 1
    seen.set(same, n)
    return [entry.id, n === 1 ? entry.label : `${entry.label} (${n})`]
  }))
}

export interface ProvidersDeps {
  dir: string
  // The environment keys are read from, at each run start; Got6's own by default.
  env?: () => Readonly<Record<string, string | undefined>>
  // What the owner chose for the lead (Settings); null when automatic. A fresh lead run on a chosen provider follows it.
  leadChoice?: () => { kind: string; provider: ProviderId | null; model: string | null } | null
}

// settled: resolves once every queued write is done (for a clean stop and for tests).
export function openProvidersStore(deps: ProvidersDeps): ProvidersStore & { settled(): Promise<void> } {
  let data: Data | null = null
  let queue: Promise<unknown> = Promise.resolve()
  const file = path.join(deps.dir, FILE)
  const env = deps.env ?? ((): Readonly<Record<string, string | undefined>> => process.env)
  const secrets = openProviderSecrets(deps.dir)
  const write = (next: Data): Promise<void> => {
    const done = queue.then(async () => {
      await mkdir(deps.dir, { recursive: true })
      await writeAtomically(file, fileText(next))
    })
    queue = done.catch(() => undefined)
    return done
  }
  const load = (): Data => {
    if (data !== null) return data
    let raw: string | null = null
    let tooBig = false
    try {
      raw = readFileSync(file, "utf8")
      if (raw.length > MAX_BYTES) {
        raw = null
        tooBig = true
      }
    } catch {
      raw = null
    }
    const parsed = parseProvidersFile(raw, deps.leadChoice?.()?.provider ?? null)
    data = parsed.data
    // A first start: the two entries Setup offers, both off. An entry the owner removes later stays removed (the file exists then).
    if (raw === null && !tooBig) data = { ...data, providers: FIRST_ENTRIES.map((id) => ({ id, label: OLD_PROVIDER[id]?.label ?? id, type: OLD_PROVIDER[id]?.type ?? "openrouter", config: EMPTY_PROVIDER })) }
    if (parsed.broken || tooBig) keepCopy(file, "broken")
    // A key whose entry is gone is dropped, but only when the list was read cleanly: a file that could not be read says nothing.
    else if (raw !== null) void secrets.prune(new Set(parsed.data.providers.map((entry) => entry.id))).catch(() => undefined)
    // Converted in place; the file as it was is kept once, next to it.
    if (parsed.migrated) {
      keepCopy(file, "before-list")
      void write(parsed.data).catch(() => undefined)
    }
    return data
  }
  // Memory moves at once (a run's pin is read back straight away); the file follows in order.
  const save = (next: Data): Promise<void> => {
    data = next
    return write(next)
  }
  const same = (a: AgentKey) => (b: AgentKey): boolean => a.paneId === b.paneId && a.name === b.name
  const pinnedOf = (agent: AgentKey) => load().agents.find(same(agent))
  const find = (id: ProviderId): ProviderEntry | undefined => load().providers.find((entry) => entry.id === id)
  const isOn = (id: ProviderId): boolean => find(id)?.config.enabled === true
  const spaceOf = (space: SpaceKey): ProviderId | null => load().spaces.find((s) => s.id === space.id && s.label === space.label)?.provider ?? null
  const shownOf = (id: ProviderId): string => shownLabels(load().providers).get(id) ?? "An API"
  // The pasted key, only while it still belongs to this type and address.
  const pastedFor = (entry: ProviderEntry): string | null => {
    const saved = secrets.get(entry.id)
    return saved !== null && saved.bound === keyBinding(entry.type, entry.config) ? saved.key : null
  }
  const withEntry = (d: Data, entry: ProviderEntry): Data => ({ ...d, providers: d.providers.map((one) => (one.id === entry.id ? entry : one)) })
  const newId = (d: Data): ProviderId => {
    for (;;) {
      const id = `p-${randomBytes(5).toString("hex")}`
      if (!d.providers.some((one) => one.id === id) && !d.retired.includes(id)) return id
    }
  }
  const gone = (id: ProviderId): string => `The API this was set to use (${id}) is not in Settings any more. Pick another login for it, or add it again.`

  return {
    view: () => {
      const d = load()
      const shown = shownLabels(d.providers)
      const lead = deps.leadChoice?.()?.provider ?? null
      return d.providers.map((entry) => {
        const pasted = pastedFor(entry)
        const { config } = entry
        return {
          id: entry.id,
          label: entry.label,
          shown: shown.get(entry.id) ?? entry.label,
          type: entry.type,
          config,
          keyPresent: config.keyEnv !== "" && checkKeyValue(env()[config.keyEnv] ?? "") !== null,
          keySet: pasted !== null,
          keyEnding: pasted === null ? null : keyEnding(pasted),
          usedBy: { spaces: d.spaces.filter((s) => s.provider === entry.id).length, agents: d.agents.filter((a) => a.provider === entry.id).length, lead: lead === entry.id },
        }
      })
    },
    async create(input) {
      if (!isRecord(input) || !isProviderType(input.type)) return null
      const d = load()
      if (d.providers.length >= MAX_ENTRIES) return null
      const label = input.label === undefined || input.label === "" ? defaultLabel(input.type) : checkLabel(input.label)
      const config = checkProviderConfig({ enabled: true, ...input }, EMPTY_PROVIDER)
      const key = input.key === undefined || input.key === "" ? null : checkKeyValue(input.key)
      if (label === null || config === null || (input.key !== undefined && input.key !== "" && key === null)) return null
      if (input.type === "local" && config.baseUrl === "") config.baseUrl = LOCAL_DEFAULT_URL
      const entry: ProviderEntry = { id: newId(d), label, type: input.type, config }
      // The key first, under the new id: if it cannot be saved nothing exists. If the entry cannot be saved, the key goes again.
      if (key !== null) await secrets.set(entry.id, key, keyBinding(entry.type, entry.config))
      try {
        await save({ ...load(), providers: [...load().providers, entry] })
      } catch (error) {
        data = { ...load(), providers: load().providers.filter((one) => one.id !== entry.id) }
        await secrets.remove(entry.id).catch(() => undefined)
        throw error
      }
      return { id: entry.id }
    },
    async setConfig(id, patch) {
      const entry = find(id)
      if (entry === undefined || !isRecord(patch)) return null
      const build = (from: ProviderEntry): ProviderEntry | null => {
        const label = patch.label === undefined ? from.label : checkLabel(patch.label)
        const type = patch.type === undefined ? from.type : isProviderType(patch.type) ? patch.type : null
        const config = checkProviderConfig(patch, from.config)
        if (label === null || type === null || config === null) return null
        if (type === "local" && config.baseUrl === "") config.baseUrl = LOCAL_DEFAULT_URL
        return { id, label, type, config }
      }
      const first = build(entry)
      if (first === null) return null
      // A key pasted with the fields is saved with them, for the new type and address.
      const key = patch.key === undefined || patch.key === "" ? null : checkKeyValue(patch.key)
      if (patch.key !== undefined && patch.key !== "" && key === null) return null
      // The key goes first, so a stop in between loses a key, not a secret: a new one is bound to the new address and unused
      // until the entry follows; an old one saved for another address does not follow the entry there.
      const keyCleared = key === null && secrets.get(id) !== null && secrets.get(id)?.bound !== keyBinding(first.type, first.config)
      if (key !== null) await secrets.set(id, key, keyBinding(first.type, first.config))
      else if (keyCleared) await secrets.remove(id)
      // The list is read again after the wait: a pin or entry saved meanwhile must not be written over.
      const now = find(id)
      const next = now === undefined ? null : build(now)
      if (next === null) return null
      await save(withEntry(load(), next))
      return { keyCleared }
    },
    async remove(id) {
      if (find(id) === undefined) return false
      // The key first, then the entry from fresh data: if the key cannot be deleted the entry stays, and can be removed again.
      await secrets.remove(id)
      const d = load()
      if (!d.providers.some((one) => one.id === id)) return false
      await save({ ...d, providers: d.providers.filter((one) => one.id !== id), retired: [...d.retired.filter((one) => one !== id), id].slice(-MAX_RETIRED) })
      return true
    },
    async setKey(id, value) {
      const entry = find(id)
      const key = checkKeyValue(value)
      if (entry === undefined || key === null) return false
      await secrets.set(id, key, keyBinding(entry.type, entry.config))
      return true
    },
    async clearKey(id) {
      if (find(id) === undefined) return false
      await secrets.remove(id)
      return true
    },
    async test(id, doFetch) {
      const entry = find(id)
      if (entry === undefined || entry.type === "bedrock") return null
      const baseUrl = entry.type === "openrouter" ? "https://openrouter.ai/api" : entry.config.baseUrl
      if (baseUrl === "") return null
      const key = pastedFor(entry) ?? (entry.config.keyEnv === "" ? null : checkKeyValue(env()[entry.config.keyEnv] ?? ""))
      return probeModels({ baseUrl, key }, doFetch)
    },
    async liveModels(id, doFetch) {
      const entry = find(id)
      if (entry === undefined || entry.type !== "openrouter") return null
      const key = pastedFor(entry) ?? (entry.config.keyEnv === "" ? null : checkKeyValue(env()[entry.config.keyEnv] ?? ""))
      return loadOpenRouterModels(key, doFetch)
    },
    async setSpace(space, id) {
      if (id !== null && !isOn(id)) return false
      const d = load()
      const rest = d.spaces.filter((s) => !(s.id === space.id && s.label === space.label))
      await save({ ...d, spaces: id === null ? rest : [...rest, { ...space, provider: id }] })
      return true
    },
    spaceChoice: spaceOf,
    async setAgent(agent, id, model = null) {
      if ((id !== null && !isOn(id)) || pinnedOf(agent)?.started === true) return false
      if (model !== null && checkModelId(model) === null) return false
      const d = load()
      const rest = d.agents.filter((a) => !same(agent)(a))
      await save({ ...d, agents: id === null ? rest : [...rest, { ...agent, provider: id, ...(model === null ? {} : { model }) }].slice(-MAX_AGENTS) })
      return true
    },
    agentChoice: (agent) => pinnedOf(agent)?.provider ?? null,
    async switchAgent(agent, id, model = null) {
      if (id !== null && !isOn(id)) return false
      if (model !== null && checkModelId(model) === null) return false
      const d = load()
      const rest = d.agents.filter((a) => !same(agent)(a))
      await save({ ...d, agents: [...rest, { ...agent, provider: id, started: true as const, ...(id === null || model === null ? {} : { model }) }].slice(-MAX_AGENTS) })
      return true
    },
    agentModel: (agent) => pinnedOf(agent)?.model ?? null,
    hasStarted: (agent) => pinnedOf(agent)?.started === true,
    startedProvider: (agent) => {
      const pinned = pinnedOf(agent)
      return pinned?.started === true ? pinned.provider : null
    },
    startedLabel: (agent) => {
      const pinned = pinnedOf(agent)
      if (pinned?.started !== true || pinned.provider === null) return undefined
      return find(pinned.provider) === undefined ? "API (removed)" : shownOf(pinned.provider)
    },
    startFor(run) {
      const pinned = pinnedOf(run.agent)
      // The lead's fresh run follows what the owner chose for it, never its space; an automatic choice keeps what the lead
      // was started on. A resume keeps what the agent started on; an agent from before this feature stays on the normal login.
      const choice = run.lead && run.fresh ? (deps.leadChoice?.() ?? null) : null
      // The choice applies only to the kind it names; another kind's lead keeps what it started on.
      const chosen = choice !== null && choice.kind === run.kind ? choice : null
      const id = !run.fresh ? (pinned?.started === true ? pinned.provider : null) : chosen !== null ? chosen.provider : run.lead ? (pinned?.provider ?? null) : (pinned?.provider ?? spaceOf(run.space))
      const model = id === null ? null : chosen !== null ? chosen.model : (pinned?.model ?? null)
      let result: ProviderRun | null = null
      if (id !== null) {
        const entry = find(id)
        // Never a quiet fall back to the owner's login or to another provider: one that is gone or cannot start refuses.
        if (entry === undefined) return { ok: false, note: gone(id) }
        const started = providerStartEnv({ ...entry, label: shownOf(id), config: model === null ? entry.config : { ...entry.config, model } }, env(), pastedFor(entry))
        if (!started.ok) return started
        result = { ...started, label: shownOf(id), provider: { id, modelSet: (model ?? entry.config.model) !== "", keepsModelId: entry.type === "anthropic-compatible" } }
      }
      if (run.fresh || pinned?.started !== true) {
        const d = load()
        const rest = d.agents.filter((a) => !same(run.agent)(a))
        // The write is queued; a failure only means the next run decides again.
        void save({ ...d, agents: [...rest, { ...run.agent, provider: id, started: true as const, ...(model === null ? {} : { model }) }].slice(-MAX_AGENTS) }).catch(() => undefined)
      }
      return result
    },
    firstRun(agent, space) {
      const pinned = pinnedOf(agent)
      const id = pinned?.provider ?? spaceOf(space)
      const entry = id === null ? undefined : find(id)
      return id === null ? null : { id, modelSet: (pinned?.model ?? entry?.config.model ?? "") !== "", keepsModelId: entry?.type === "anthropic-compatible" }
    },
    ready(id) {
      const entry = find(id)
      return entry !== undefined && providerStartEnv({ ...entry, label: shownOf(id) }, env(), pastedFor(entry)).ok
    },
    secretValues: () => [
      ...secrets.values(),
      ...load().providers.flatMap((entry) => {
        const value = entry.config.keyEnv === "" ? "" : (env()[entry.config.keyEnv] ?? "").trim()
        return value === "" ? [] : [value]
      }),
    ],
    settled: () => Promise.all([queue, secrets.settled()]).then(() => undefined),
  }
}
