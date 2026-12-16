import { choiceLimits, type AgentChoice, type ChoiceFacts, type ChoiceState } from "../../shared/agentChoices.js"
import type { ToolAnswer } from "../../shared/toolAnswer.js"
import { providerGaps, SETUP_PROVIDER_IDS, type ProviderId } from "../engine/claude/claudeProviders.js"
import type { SetupKind } from "../engine/adapters.js"
import type { ProviderView } from "./providersStore.js"
import type { Runnable } from "./setupChecks.js"

// Setup's "which agents do you use": one choice per agent kind and API provider the adapters and the provider module
// declare, each with a check, a plain line and what it can't do yet. Never returns, logs or stores a key value.

export interface ChoicesDeps {
  platform: NodeJS.Platform
  env: () => NodeJS.ProcessEnv
  // The kinds Setup offers (from the adapters).
  kinds: () => SetupKind[]
  // The kind that runs providers through its program; null when none does.
  providerHost: () => SetupKind | null
  // The providers as Settings saved them: names and flags only.
  providers: () => ProviderView[]
  // A kind's own check (its login included where it has one).
  kindCheck: (kind: SetupKind) => Promise<ToolAnswer>
  // Whether Got6 can start the program; never looks at a login.
  program: (command: string) => Runnable
  install: (kind: string, platform: NodeJS.Platform) => { command: string | null; link: string | null }
  // Whether a choice can run the lead: yes, no, or null when not known. Ids are kind names and provider ids.
  canLead: (id: string) => boolean | null
}

export interface Choices {
  ids(): string[]
  one(id: string): Promise<AgentChoice | null>
  all(): Promise<AgentChoice[]>
}

const PROVIDER_LABELS: Readonly<Record<string, string>> = { openrouter: "OpenRouter", custom: "Your own API" }

function withLimits(base: Omit<AgentChoice, "limits">): AgentChoice {
  return { ...base, limits: choiceLimits(base.facts) }
}

export function createChoices(deps: ChoicesDeps): Choices {
  // By name: no choice comes before another for any other reason.
  const ids = (): string[] => {
    const kinds = deps.kinds().map((kind) => ({ id: kind.kind, label: kind.label }))
    const providers = deps.providerHost() === null ? [] : SETUP_PROVIDER_IDS.map((id) => ({ id: String(id), label: PROVIDER_LABELS[id] ?? id }))
    return [...kinds, ...providers].sort((a, b) => a.label.localeCompare(b.label, "en")).map((choice) => choice.id)
  }

  const kindChoice = async (kind: SetupKind): Promise<AgentChoice> => {
    const answer = await deps.kindCheck(kind).catch((): ToolAnswer => ({ state: "no-answer", text: `${kind.label} did not answer.`, fix: null, command: null, link: null }))
    const facts: ChoiceFacts = { canLead: deps.canLead(kind.kind), hasGot6Tools: kind.hasGot6Tools, readOnly: kind.readOnly, beta: kind.beta, honours: kind.honours }
    return withLimits({ id: kind.kind, label: kind.label, kind: "agent", ...answer, facts, provider: null })
  }

  const providerChoice = async (id: ProviderId, host: SetupKind): Promise<AgentChoice | null> => {
    const view = deps.providers().find((candidate) => candidate.id === id)
    if (view === undefined) return null
    const label = PROVIDER_LABELS[id] ?? view.label
    const facts: ChoiceFacts = { canLead: deps.canLead(id), hasGot6Tools: host.hasGot6Tools, readOnly: host.readOnly, beta: true, honours: host.honours }
    const provider = { enabled: view.config.enabled, keyEnv: view.config.keyEnv, keyPresent: view.keyPresent }
    const base = { id, label, kind: "provider" as const, facts, provider }
    const say = (state: ChoiceState, text: string, more: Partial<Pick<AgentChoice, "fix" | "command" | "link">> = {}): AgentChoice => withLimits({ ...base, state, text, fix: more.fix ?? null, command: more.command ?? null, link: more.link ?? null })
    const program = deps.program(host.command)
    if (program !== "found") {
      const help = deps.install(host.kind, deps.platform)
      return say(program === "refused" ? "failed" : "missing", `${label} runs through the ${host.label} program, which ${program === "refused" ? "Got6 cannot start here" : "is not installed"}. You don't need a ${host.label} login.`, { fix: `Install ${host.label}, then check again.`, ...help })
    }
    const gaps = providerGaps(id, view.config)
    const where = id === "custom" ? "an address and the name of the environment variable that holds your key" : "the name of the environment variable that holds your key"
    if (gaps.length > 0) return say("needs-config", `${label} needs ${where}.`, { fix: "Fill it in and save. Got6 saves only the name, never the key." })
    if (!view.keyPresent) return say("needs-config", `${view.config.keyEnv} has no value where Got6 started.`, { fix: `Set ${view.config.keyEnv} in the environment you start Got6 from, then restart it.` })
    const off = view.config.enabled ? "" : " It is off in Settings."
    return say("ready", `${label} is set up: ${view.config.keyEnv} has a value. Got6 has not tried the key.${off}`)
  }

  const one = async (id: string): Promise<AgentChoice | null> => {
    const kind = deps.kinds().find((candidate) => candidate.kind === id)
    if (kind !== undefined) return kindChoice(kind)
    const host = deps.providerHost()
    const provider = SETUP_PROVIDER_IDS.find((candidate) => candidate === id)
    return host === null || provider === undefined ? null : providerChoice(provider, host)
  }

  return {
    ids,
    one,
    all: async () => (await Promise.all(ids().map(one))).flatMap((choice) => (choice === null ? [] : [choice])),
  }
}
