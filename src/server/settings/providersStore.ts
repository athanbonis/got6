import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkModelId, checkProviderConfig, EMPTY_PROVIDER, isProviderId, PROVIDER_IDS, PROVIDER_LABELS, providerStartEnv, type ProviderConfig, type ProviderId } from "../engine/claude/claudeProviders.js"
import { writeAtomically } from "../core/folders.js"

// API providers for the Claude kind (beta). providers.json in the data folder holds names and addresses only: the
// NAME of the environment variable that has a key, never a key. Off by default; each provider is turned on in Settings.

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
  label: string
  config: ProviderConfig
  // Only whether the named variable has a value now; never the value.
  keyPresent: boolean
}

// provider and modelSet: which provider the run uses and whether a model is set for it (its own or the one chosen for the lead).
export type RunProvider = { id: ProviderId; modelSet: boolean }
export type ProviderRun = { ok: true; env: Record<string, string>; secret: string | null; label: string; provider: RunProvider } | { ok: false; note: string }

export interface ProvidersStore {
  view(): ProviderView[]
  // Saves the fields given; false when one is bad.
  setConfig(id: ProviderId, patch: unknown): Promise<boolean>
  // A space's provider; null goes back to the normal login. False when that provider is off.
  setSpace(space: SpaceKey, id: ProviderId | null): Promise<boolean>
  spaceChoice(space: SpaceKey): ProviderId | null
  // An agent's own choice, only before its first run (false after). The agent beats its space.
  setAgent(agent: AgentKey, id: ProviderId | null, model?: string | null): Promise<boolean>
  agentChoice(agent: AgentKey): ProviderId | null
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
  // The key values now in the named variables, so logs and replies can redact them.
  secretValues(): string[]
}

interface Data {
  providers: Record<ProviderId, ProviderConfig>
  spaces: { id: string; label: string; provider: ProviderId }[]
  agents: { paneId: string; name: string; provider: ProviderId | null; started?: true; model?: string }[]
}

const FILE = "providers.json"
const MAX_BYTES = 256 * 1024
const MAX_AGENTS = 500

const emptyData = (): Data => ({ providers: { openrouter: EMPTY_PROVIDER, bedrock: EMPTY_PROVIDER, custom: EMPTY_PROVIDER }, spaces: [], agents: [] })

export function parseProvidersFile(raw: string | null): Data {
  const data = emptyData()
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return data
    if (isRecord(parsed.providers)) {
      for (const id of PROVIDER_IDS) {
        const saved = parsed.providers[id]
        const config = saved === undefined ? null : checkProviderConfig(id, saved)
        if (config !== null) data.providers[id] = config
      }
    }
    if (Array.isArray(parsed.spaces)) data.spaces = parsed.spaces.filter((s): s is Data["spaces"][number] => isRecord(s) && typeof s.id === "string" && typeof s.label === "string" && isProviderId(s.provider))
    if (Array.isArray(parsed.agents)) data.agents = parsed.agents.filter((a): a is Data["agents"][number] => isRecord(a) && typeof a.paneId === "string" && typeof a.name === "string" && (a.provider === null || isProviderId(a.provider)) && (a.started === undefined || a.started === true) && (a.model === undefined || checkModelId(a.model) !== null)).slice(-MAX_AGENTS)
    return data
  } catch {
    return data
  }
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
  const load = (): Data => {
    if (data !== null) return data
    let raw: string | null = null
    try {
      raw = readFileSync(file, "utf8")
      if (raw.length > MAX_BYTES) raw = null
    } catch {
      raw = null
    }
    data = parseProvidersFile(raw)
    return data
  }
  const save = (next: Data): Promise<void> => {
    data = next
    const done = queue.then(async () => {
      await mkdir(deps.dir, { recursive: true })
      await writeAtomically(file, JSON.stringify(next))
    })
    queue = done.catch(() => undefined)
    return done
  }
  const same = (a: AgentKey) => (b: AgentKey): boolean => a.paneId === b.paneId && a.name === b.name
  const pinnedOf = (agent: AgentKey) => load().agents.find(same(agent))
  const isOn = (id: ProviderId): boolean => load().providers[id].enabled
  const spaceOf = (space: SpaceKey): ProviderId | null => load().spaces.find((s) => s.id === space.id && s.label === space.label)?.provider ?? null

  return {
    view: () => PROVIDER_IDS.map((id) => {
      const config = load().providers[id]
      return { id, label: PROVIDER_LABELS[id], config, keyPresent: config.keyEnv !== "" && (env()[config.keyEnv] ?? "").trim() !== "" }
    }),
    async setConfig(id, patch) {
      const d = load()
      const next = checkProviderConfig(id, patch, d.providers[id])
      if (next === null) return false
      await save({ ...d, providers: { ...d.providers, [id]: next } })
      return true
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
    hasStarted: (agent) => pinnedOf(agent)?.started === true,
    startedProvider: (agent) => {
      const pinned = pinnedOf(agent)
      return pinned?.started === true ? pinned.provider : null
    },
    startedLabel: (agent) => {
      const pinned = pinnedOf(agent)
      return pinned?.started === true && pinned.provider !== null ? PROVIDER_LABELS[pinned.provider] : undefined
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
        const config = load().providers[id]
        const started = providerStartEnv(id, model === null ? config : { ...config, model }, env())
        // Never a quiet fall back to the owner's login: a provider that cannot start refuses.
        if (!started.ok) return started
        result = { ...started, label: PROVIDER_LABELS[id], provider: { id, modelSet: (model ?? config.model) !== "" } }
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
      return id === null ? null : { id, modelSet: (pinned?.model ?? load().providers[id].model) !== "" }
    },
    ready: (id) => isOn(id) && providerStartEnv(id, load().providers[id], env()).ok,
    secretValues: () => PROVIDER_IDS.flatMap((id) => {
      const name = load().providers[id].keyEnv
      const value = name === "" ? "" : (env()[name] ?? "").trim()
      return value === "" ? [] : [value]
    }),
    settled: () => queue.then(() => undefined),
  }
}
