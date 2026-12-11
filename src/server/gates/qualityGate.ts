import type { AgentChanges } from "../../shared/changes.js"
import { buildPrCard, gateDoneLine, healthBadge, type CardBrief, type Health, type PrCardView } from "../../shared/prCard.js"
import { remoteRepoSpec, type RepoSpec } from "../../shared/repoSpec.js"
import type { AgentPr } from "../../shared/types.js"
import { isGateSlot, isInterrupted, planGate, prSize, type Found, type GateSlot, type SlotPlan, type SlotResult, type SlotSettings, type SlotSource } from "../../shared/qualityGate.js"
import type { ChangesReader } from "../worktrees/changesReader.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { MAX_SUMMARY, type GateReport } from "./gateTools.js"
import { visualResult } from "../../shared/visualGate.js"
import { readVisualEvidence } from "./visualEvidence.js"
import { slopFindings, slopResult, type DiffText } from "../../shared/slopCheck.js"
import { gateDecision, gatePrompt, retryPrompt, type Ask } from "./gatePrompt.js"
import { hookFound, readRepoChecks, repoSkillFound } from "./gateDetect.js"
import type { InstalledSkill } from "../engine/skillFinder.js"
import { readCi, readWorkflows, skillFound, workflowFound, type SkillFinder } from "./gateSources.js"
import type { GateStore } from "./gateStore.js"
import type { GhRunner } from "../core/gh.js"
import type { NewDecision } from "../../shared/leadDesk.js"
import type { SendOutcome } from "../engine/sendPath.js"
import type { WorktreeRecords } from "../worktrees/worktreeRecords.js"

// Quality gate: reads what the repo already has (skills, CI, workflows), plans the five slots, and, only on the owner's
// action, asks the agent once per commit for the empty ones. Never runs a check itself; never opens a PR.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface GateDeps {
  store: GateStore
  changes: ChangesReader
  worktrees: Pick<WorktreeRecords, "find">
  readOrigin: (cwd: string) => Promise<string | null>
  prOf: (cwd: string) => AgentPr | null | undefined
  // The signed-in owner's gh; none: CI is not read.
  gh: GhRunner | null
  // The agent's space has the workflow pack on: only then does Got6 check screenshots. Absent: on.
  workflowPackOf?: (agent: SnapshotAgent) => boolean
  skillFinder: (agentType: string) => SkillFinder
  // The agent kind's installed skills (user and plugin); absent: none.
  skillLister?: (agentType: string) => () => Promise<InstalledSkill[]>
  health: (branch: string | null) => Promise<Health | null>
  send: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
  // Puts the PR card on the lead's list; absent: no card.
  raise?: (card: NewDecision) => Promise<unknown>
  // One plain line to the lead (its Done feed), once per commit; absent: none.
  say?: (agent: SnapshotAgent, line: string) => Promise<void>
  spaceOf?: (agent: SnapshotAgent) => string
  now?: () => number
  readWorkflows?: typeof readWorkflows
  readRepoChecks?: typeof readRepoChecks
  // Types the one test retry into the agent that reported, on a fresh snapshot under the shared guard; false when it did not go out.
  sendRetry?: (paneId: string, sessionId: string | null, text: string) => Promise<boolean>
}

export interface GateView {
  repo: string
  sha: string
  branch: string | null
  pr: AgentPr | null
  settings: SlotSettings
  card: PrCardView
  results: SlotResult[]
  // Agent checks that would be asked for now and were not yet.
  pending: GateSlot[]
}

export type AskResult = { ok: true; asked: GateSlot[] } | { ok: false; error: "no_checkout" | "send_failed" | "nothing_to_ask" }

interface Context {
  repo: string
  sha: string
  folder: string
  spec: RepoSpec | null
  changes: AgentChanges
  plans: SlotPlan[]
  found: Found[]
  results: SlotResult[]
  settings: SlotSettings
  pr: AgentPr | null
}

// Got6's own screenshot check, as opposed to a repo's CI check in the same slot.
export function isOwnVisual(result: SlotResult): boolean {
  return result.slot === "visual" && result.source.kind === "got6"
}

// A pending CI read is tried again after this long.
const CI_RETRY_MS = 60_000
const MAX_SLOP_FILES = 40

export interface QualityGate {
  view(agent: SnapshotAgent): Promise<GateView | null>
  // The owner's action: asks the agent for the checks not asked yet for this commit, once.
  ask(agent: SnapshotAgent): Promise<AskResult>
  // From the report_gate tool: null when stored, else why not.
  record(paneId: string, sessionId: string | null, report: GateReport): Promise<string | null>
  // The lead summary's entry for one agent.
  brief(agent: SnapshotAgent): Promise<CardBrief | null>
  settings(agent: SnapshotAgent): Promise<{ repo: string; settings: SlotSettings } | null>
  setSettings(agent: SnapshotAgent, settings: SlotSettings): Promise<boolean>
  // The Settings page: the per-slot default for every repo with no setting of its own.
  defaults(): SlotSettings
  setDefaults(settings: SlotSettings): Promise<void>
}

export function createQualityGate(deps: GateDeps): QualityGate {
  const now = deps.now ?? Date.now
  const ciRead = new Map<string, { at: number; pending: boolean }>()
  // The commit each agent was last asked about, so a report is checked against it.
  const askedAt = new Map<string, { repo: string; sha: string; sessionId: string | null }>()

  const repoOf = async (cwd: string): Promise<{ id: string; spec: RepoSpec | null }> => {
    const url = await deps.readOrigin(cwd).catch(() => null)
    const spec = url === null ? null : remoteRepoSpec(url)
    return { id: spec === null ? `local:${cwd}` : `${spec.org}/${spec.repo}`.toLowerCase(), spec }
  }

  const locate = async (agent: SnapshotAgent): Promise<{ folder: string; changes: AgentChanges; base: string | null } | null> => {
    const record = deps.worktrees.find(agent)
    const folder = await deps.changes.locate(record, agent.cwd).catch(() => null)
    if (folder === null) return null
    const changes = await deps.changes.list(folder, record?.base ?? null).catch(() => null)
    return changes === null ? null : { folder, changes, base: record?.base ?? null }
  }

  // Got6's own slop check of the diff: free, warn only, once per commit.
  const checkSlop = async (repo: string, sha: string, place: { folder: string; changes: AgentChanges; base: string | null }): Promise<void> => {
    if (deps.store.results(repo, sha).some((result) => result.slot === "slop")) return
    const diffs: DiffText[] = []
    for (const file of place.changes.files.filter((entry) => !entry.binary).slice(0, MAX_SLOP_FILES)) {
      const diff = await deps.changes.diff(place.folder, file.path, place.base).catch(() => null)
      if (diff !== null && diff !== "not_found" && !diff.binary) diffs.push({ path: file.path, text: diff.text })
    }
    const result = slopResult(slopFindings(diffs))
    await deps.store.put(repo, sha, { slot: "slop", state: result.state, summary: result.summary, source: { kind: "got6" } })
  }

  // Got6's own check that a UI change has screenshots (in the change, in the design reports folder, or linked in the PR): free, blocks, read again on every view (a shot may be added later).
  const checkVisual = async (repo: string, sha: string, changes: AgentChanges, folder: string, pr: AgentPr | null, spec: RepoSpec | null): Promise<void> => {
    const ui = visualResult(changes.files)
    // Other places for screenshots are read only when there is a UI change to check.
    const result = ui === null ? null : visualResult(changes.files, await readVisualEvidence({ folder, branch: changes.branch, pr, spec, gh: deps.gh }).catch(() => ({ reportShots: 0, prLink: false })))
    if (result !== null) await deps.store.put(repo, sha, { slot: "visual", state: result.state, summary: result.summary, source: { kind: "got6" } })
  }

  const context = async (agent: SnapshotAgent): Promise<Context | null> => {
    const place = await locate(agent)
    if (place === null) return null
    const { folder, changes } = place
    const { id: repo, spec } = await repoOf(agent.cwd)
    const sha = changes.commits[0]?.sha ?? changes.base.sha
    await checkSlop(repo, sha, place)
    const pr = deps.prOf(agent.cwd) ?? null
    // The screenshot rule is the workflow pack's. A repo's own CI check in that slot still counts either way.
    const pack = deps.workflowPackOf?.(agent) ?? true
    if (pack) await checkVisual(repo, sha, changes, folder, pr, spec)
    const settings = deps.store.settings(repo)
    const finder = deps.skillFinder(agent.agentType)
    const repoChecks = await (deps.readRepoChecks ?? readRepoChecks)(folder).catch(() => ({ skills: [], hooks: [] }))
    const installed = skillFound(await (deps.skillLister?.(agent.agentType)() ?? Promise.resolve([])).catch(() => []))
    // A skill both installed and in the repo is one entry.
    const repoSkills = (await repoSkillFound(repoChecks.skills, finder)).filter((entry) => !installed.some((have) => have.slot === entry.slot && have.source.kind === "skill" && entry.source.kind === "skill" && have.source.name === entry.source.name))
    const found: Found[] = [...installed, ...repoSkills, ...hookFound(repoChecks.hooks), ...workflowFound(await (deps.readWorkflows ?? readWorkflows)(folder).catch(() => []))]
    const readKey = `${repo}@${sha}`
    const last = ciRead.get(readKey)
    if (pr !== null && spec !== null && deps.gh !== null && (last === undefined || (last.pending && now() - last.at >= CI_RETRY_MS))) {
      const read = await readCi(deps.gh, spec, pr.number)
      if (read.ok) {
        ciRead.set(readKey, { at: now(), pending: read.results.some((result) => result.state === "running") })
        for (const result of read.results) await deps.store.put(repo, sha, result)
        found.push(...read.found)
      }
    }
    // Pack off: a stored Got6 screenshot result (from when it was on) is left out, so an old fail never blocks.
    const cached = deps.store.results(repo, sha).filter((result) => pack || !isOwnVisual(result))
    // A CI result seen once stays known even when the checks are not read again.
    for (const result of cached) if (result.source.kind === "ci" && !found.some((entry) => entry.slot === result.slot && JSON.stringify(entry.source) === JSON.stringify(result.source))) found.push({ slot: result.slot, source: result.source })
    const plans = planGate({ size: prSize(changes.files).size, found, settings })
    return { repo, sha, folder, spec, changes, plans, found, results: cached, settings, pr }
  }

  const withHealth = async (agent: SnapshotAgent, ctx: Context): Promise<{ results: SlotResult[]; health: Health | null }> => {
    const health = await deps.health(ctx.changes.branch).catch(() => null)
    const results = [...ctx.results]
    const plan = ctx.plans.find((entry) => entry.slot === "health")
    // Asked-for checks with no report yet show as running.
    for (const entry of ctx.plans) {
      for (const source of deps.store.asked(ctx.repo, ctx.sha, entry.slot)) {
        if (!results.some((result) => result.slot === entry.slot && JSON.stringify(result.source) === JSON.stringify(source))) results.push({ slot: entry.slot, state: "running", summary: `Asked ${agent.name}.`, source })
      }
    }
    if (plan?.got6 === true && health !== null) {
      const badge = healthBadge(health)
      results.push({ slot: "health", state: badge.loud ? "warn" : "pass", summary: badge.text, source: { kind: "got6" } })
    }
    return { results, health }
  }

  return {
    async view(agent) {
      const ctx = await context(agent)
      if (ctx === null) return null
      const { results, health } = await withHealth(agent, ctx)
      const card = buildPrCard({ size: prSize(ctx.changes.files), plans: ctx.plans, results, health, files: ctx.changes.files, assumptions: deps.store.assumptions(ctx.repo, ctx.sha) })
      const pending = ctx.plans.filter((plan) => plan.ask.some((source) => !results.some((result) => result.slot === plan.slot && JSON.stringify(result.source) === JSON.stringify(source) && !isInterrupted(result)))).map((plan) => plan.slot)
      return { repo: ctx.repo, sha: ctx.sha, branch: ctx.changes.branch, pr: ctx.pr, settings: ctx.settings, card, results, pending }
    },

    async ask(agent) {
      const ctx = await context(agent)
      if (ctx === null) return { ok: false, error: "no_checkout" }
      const wanted: Ask[] = ctx.plans.flatMap((plan) => plan.ask.map((source): Ask => ({ slot: plan.slot, source })))
      // Saved as asked before anything is typed, so a second click or a retry never asks twice.
      const claimed = await deps.store.claim(ctx.repo, ctx.sha, wanted)
      if (claimed.length === 0) return { ok: false, error: "nothing_to_ask" }
      askedAt.set(agent.paneId, { repo: ctx.repo, sha: ctx.sha, sessionId: agent.sessionId })
      const sent = await deps.send(agent, gatePrompt(claimed)).catch((): SendOutcome => ({ ok: false, status: 500, error: "failed" }))
      if (!sent.ok) {
        await deps.store.release(ctx.repo, ctx.sha, claimed.map((ask) => ask.slot))
        return { ok: false, error: "send_failed" }
      }
      return { ok: true, asked: [...new Set(claimed.map((ask) => ask.slot))] }
    },

    async record(paneId, sessionId, report) {
      const at = askedAt.get(paneId)
      if (at === undefined || at.sessionId !== sessionId) return "No gate check was asked of you."
      if (report.assumptions !== undefined) await deps.store.setAssumptions(at.repo, at.sha, report.assumptions)
      if (report.slot === undefined || report.state === undefined || report.summary === undefined || !isGateSlot(report.slot)) return null
      const sources = deps.store.asked(at.repo, at.sha, report.slot)
      const source: SlotSource | undefined = (report.by === "skill" ? sources.find((entry) => entry.kind === "skill") : report.by === "got6" ? sources.find((entry) => entry.kind === "got6") : undefined) ?? sources[0]
      if (source === undefined) return `${report.slot} was not asked of you.`
      const result: SlotResult = { slot: report.slot, state: report.state, summary: report.summary, source, ...(report.severe === true ? { severe: true } : {}) }
      if (report.slot !== "tests") {
        await deps.store.put(at.repo, at.sha, result)
        return null
      }
      const retry = deps.store.retry(at.repo, at.sha)
      if (retry === "sent") {
        // The one retry is back: a pass is flaky, so it only warns.
        await deps.store.setRetry(at.repo, at.sha, "done")
        await deps.store.put(at.repo, at.sha, result.state === "pass" ? { ...result, state: "warn", summary: `Passed on retry: ${result.summary}`.slice(0, MAX_SUMMARY) } : result)
        return null
      }
      // The first failure runs again once; if that cannot go out, the failure stands.
      if (result.state === "fail" && retry === "none" && deps.sendRetry !== undefined && (await deps.store.startRetry(at.repo, at.sha))) {
        await deps.store.put(at.repo, at.sha, { ...result, state: "running", summary: "Failed; running once more." })
        const sent = await deps.sendRetry(paneId, sessionId, retryPrompt(result.summary)).catch(() => false)
        if (sent) return null
        await deps.store.setRetry(at.repo, at.sha, "none")
      }
      await deps.store.put(at.repo, at.sha, result)
      return null
    },

    async brief(agent) {
      const view = await this.view(agent)
      return view === null ? null : { agent: agent.name, verdict: view.card.verdict, health: view.card.health }
    },

    async settings(agent) {
      const { id } = await repoOf(agent.cwd)
      return { repo: id, settings: deps.store.settings(id) }
    },

    defaults: () => deps.store.defaults(),
    setDefaults: (settings) => deps.store.setDefaults(settings),

    async setSettings(agent, settings) {
      const { id } = await repoOf(agent.cwd)
      await deps.store.setSettings(id, settings)
      return true
    },
  }
}

// Called after a report: once every asked check is back, the PR card goes on the lead's list, once per commit.
// The lead's one summary line comes first, also once per commit.
export async function raiseCardWhenDone(deps: Pick<GateDeps, "store" | "raise" | "spaceOf" | "say">, gate: QualityGate, agent: SnapshotAgent): Promise<boolean> {
  const view = await gate.view(agent)
  if (view === null || view.card.verdict.running > 0 || view.card.verdict.interrupted > 0 || view.pending.length > 0) return false
  if (deps.say !== undefined && (await deps.store.lined(view.repo, view.sha))) await deps.say(agent, gateDoneLine(view.branch, view.results)).catch(() => undefined)
  if (deps.raise === undefined) return false
  if (!(await deps.store.carded(view.repo, view.sha))) return false
  const title = view.branch ?? "branch"
  await deps.raise(gateDecision({ agent, space: deps.spaceOf?.(agent) ?? "", view: view.card, results: view.results, health: view.card.health, pr: view.pr === null ? null : `#${view.pr.number}`, title }))
  return true
}
