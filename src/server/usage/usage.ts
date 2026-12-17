import { randomBytes } from "node:crypto"
import { isRecord } from "../../shared/guards.js"
import { adapterFor, usageOwner } from "../engine/adapters.js"
import { MAX_SAVED_ACCOUNTS, type SavedLimits } from "./limitsFile.js"
import { samplesToWrite, type LimitsSample } from "./limitsHistory.js"
import type { PlanUpdate } from "../engine/planUsage.js"
import type { EngineEvents } from "../engine/engineEvents.js"
import type { AccountUsage, AgentUsage, LimitWindow, LimitWindowName, UsageAlert, UsageLimits } from "../../shared/types.js"
import { ALERT_THRESHOLDS, crossing } from "../../shared/usageAlerts.js"
import { reportedMeter, type ContextReading } from "../../shared/contextMeter.js"

export interface UsageWindowBody {
  usedPercentage: number
  resetsAt: number
}

export interface UsageBody {
  paneId: string
  sessionId: string | null
  modelId: string | null
  // inputTokens, outputTokens and compactWindow come from newer hooks only; null when not sent.
  context: ContextReading
  limits: { fiveHour: UsageWindowBody | null; sevenDay: UsageWindowBody | null }
  costUsd: number | null
}

export interface UsageAgent {
  paneId: string
  workspaceId: string
  name: string
  agentType: string
}

export interface UsageTracker {
  report(agent: UsageAgent, body: UsageBody, now: number): void
  // A reading taken from the provider with the account's own login.
  reportPlan(update: PlanUpdate): void
  usage(paneId: string, sessionId: string | null): AgentUsage | null
  // The model id the agent last reported.
  reportedModel(paneId: string, sessionId: string | null): string | null
  // The most recently updated account's limits.
  limits(): UsageLimits | null
  accounts(): AccountUsage[]
  alerts(): UsageAlert[]
  retain(livePaneIds: readonly string[]): void
}

// Passes the usage an engine pushes to the usage tracker. Returns unsubscribe.
export function reportEngineUsage(events: Pick<EngineEvents, "subscribe">, usage: Pick<UsageTracker, "report">, findAgent: (paneId: string) => UsageAgent | undefined, now: () => number = Date.now): () => void {
  return events.subscribe((event) => {
    if (event.kind !== "usage") return
    const agent = findAgent(event.paneId)
    if (!agent) return
    const body = { paneId: agent.paneId, sessionId: event.sessionId, modelId: event.modelId, context: event.context, limits: event.limits ?? { fiveHour: null, sevenDay: null }, costUsd: event.costUsd }
    usage.report(agent, body, now())
  })
}

const MAX_ID_LENGTH = 200
const MAX_CONTEXT_TOKENS = 100_000_000
const MAX_COST_USD = 10_000_000
// Epoch seconds between 2001 and 2286: rejects milliseconds and small counters.
const MIN_EPOCH_S = 1_000_000_000
const MAX_EPOCH_S = 10_000_000_000
const MAX_ALERTS = 100
const MAX_PANES = 500
const WINDOW_NAMES: readonly LimitWindowName[] = ["fiveHour", "sevenDay"]

function isFiniteIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
}

function isPercent(value: unknown): value is number {
  return isFiniteIn(value, 0, 100)
}

function isBoundedString(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_ID_LENGTH
}

function nullableId(value: unknown): string | null | undefined {
  if (value === null) return null
  return isBoundedString(value) ? value : undefined
}

// Absent (an older hook) reads as null; present must be a token count in range.
function optionalTokens(value: unknown, min: number): number | null | undefined {
  if (value === undefined || value === null) return null
  return isFiniteIn(value, min, MAX_CONTEXT_TOKENS) ? value : undefined
}

function parseWindow(value: unknown): UsageWindowBody | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || !isPercent(value.usedPercentage) || !isFiniteIn(value.resetsAt, MIN_EPOCH_S, MAX_EPOCH_S)) return undefined
  return { usedPercentage: value.usedPercentage, resetsAt: value.resetsAt }
}

export function parseUsageBody(body: unknown): UsageBody | null {
  if (!isRecord(body) || !isBoundedString(body.paneId) || body.paneId === "") return null
  const sessionId = nullableId(body.sessionId)
  const modelId = nullableId(body.modelId)
  if (sessionId === undefined || modelId === undefined) return null
  const { context, limits, costUsd } = body
  if (!isRecord(context) || !isRecord(limits)) return null
  const size = context.size === null || isFiniteIn(context.size, 1, MAX_CONTEXT_TOKENS) ? context.size : undefined
  const usedPercentage = context.usedPercentage === null || isPercent(context.usedPercentage) ? context.usedPercentage : undefined
  const inputTokens = optionalTokens(context.inputTokens, 0)
  const outputTokens = optionalTokens(context.outputTokens, 0)
  const compactWindow = optionalTokens(context.compactWindow, 1)
  if (size === undefined || usedPercentage === undefined || inputTokens === undefined || outputTokens === undefined || compactWindow === undefined) return null
  const fiveHour = parseWindow(limits.fiveHour)
  const sevenDay = parseWindow(limits.sevenDay)
  if (fiveHour === undefined || sevenDay === undefined) return null
  if (costUsd !== null && !isFiniteIn(costUsd, 0, MAX_COST_USD)) return null
  return { paneId: body.paneId, sessionId, modelId, context: { size, usedPercentage, inputTokens, outputTokens, compactWindow }, limits: { fiveHour, sevenDay }, costUsd }
}

function toWindow(window: UsageWindowBody | null): LimitWindow | null {
  return window === null ? null : { percent: window.usedPercentage, resetsAt: window.resetsAt * 1000 }
}

type PaneEntry = { sessionId: string | null; usage: AgentUsage; fired: readonly number[]; modelId: string | null; windows?: Windows; windowsType?: string }

type Account = { agentType: string; limits: UsageLimits; problem: string | null }

type Windows = Record<LimitWindowName, LimitWindow | null>

export interface UsageTrackerOptions {
  ownerOf?: (agentType: string) => string | null
  // Multiple accounts: the account label an agent on an added account reports under; undefined means the kind's own.
  ownerOfAgent?: (agent: UsageAgent) => string | undefined
  // An agent on a provider has no Claude plan; its status-line limits are never applied to the account's bars.
  onProvider?: (agent: UsageAgent) => boolean
  // The limits saved by an earlier run, shown until an agent reports.
  saved?: readonly SavedLimits[]
  onLimits?: (accounts: SavedLimits[]) => void
  // The last history line per account from an earlier run, so the throttle carries over a restart.
  sampled?: readonly LimitsSample[]
  // Lines for limits-history.jsonl (see samplesToWrite).
  onSamples?: (lines: LimitsSample[]) => void
}

const ownerKey = (owner: string | null): string => owner ?? ""

function limitsSample(account: string, limits: UsageLimits): LimitsSample {
  return { at: limits.at, account, fiveHour: limits.fiveHour?.percent ?? null, fiveHourResetsAt: limits.fiveHour?.resetsAt ?? null, sevenDay: limits.sevenDay?.percent ?? null }
}

export function createUsageTracker(options: UsageTrackerOptions = {}): UsageTracker {
  const ownerOf = options.ownerOf ?? usageOwner
  const byPane = new Map<string, PaneEntry>()
  // By account label; the status line and the account's own login report into the same entry.
  const accounts = new Map<string, Account>()
  // By owner, then window: each account keeps its own alert state.
  const limitFired = new Map<string, readonly number[]>()
  let lastOwner: string | null = null
  for (const saved of options.saved ?? []) {
    const owner = saved.owner === undefined ? ownerOf(saved.agentType) : saved.owner
    accounts.set(ownerKey(owner), { agentType: saved.agentType, limits: { fiveHour: saved.fiveHour, sevenDay: saved.sevenDay, at: saved.at, owner }, problem: null })
    lastOwner = ownerKey(owner)
    // Seeded so a restart does not alert again for a level already passed.
    for (const name of WINDOW_NAMES) {
      const window = saved[name]
      if (window !== null) limitFired.set(`${ownerKey(owner)}:${name}`, crossing([], window.percent, ALERT_THRESHOLDS).fired)
    }
  }
  // By account label: the last history line written.
  const lastSampled = new Map<string, LimitsSample>((options.sampled ?? []).map((sample) => [sample.account, sample]))
  let alerts: UsageAlert[] = []
  // A per-run prefix: an open page's "already notified" ids must not match a restarted server's.
  const runId = randomBytes(4).toString("hex")
  let nextId = 1
  const newId = (): string => `usage-${runId}-${nextId++}`

  const entryFor = (paneId: string, sessionId: string | null): PaneEntry | null => {
    const entry = byPane.get(paneId)
    if (!entry) return null
    return sessionId !== null && entry.sessionId !== null && entry.sessionId !== sessionId ? null : entry
  }

  const addAlert = (alert: UsageAlert): void => {
    alerts = [...alerts, alert].slice(-MAX_ALERTS)
  }

  const saveAll = (): void => {
    if (!options.onLimits) return
    const list: SavedLimits[] = []
    for (const { agentType, limits } of accounts.values()) {
      if (limits.fiveHour === null && limits.sevenDay === null) continue
      list.push({ agentType, owner: limits.owner, fiveHour: limits.fiveHour, sevenDay: limits.sevenDay, at: limits.at })
    }
    options.onLimits(list.slice(-MAX_SAVED_ACCOUNTS))
  }

  const sample = (key: string, before: UsageLimits | null, limits: UsageLimits): void => {
    if (!options.onSamples) return
    const lines = samplesToWrite(lastSampled.get(key) ?? null, before === null ? null : limitsSample(key, before), limitsSample(key, limits))
    if (lines.length === 0) return
    lastSampled.set(key, lines[lines.length - 1])
    options.onSamples(lines)
  }

  // Merges reported windows into the account; returns whether anything changed.
  // A plan reading is the provider's own answer and always wins; a status line report only adds news.
  const applyWindows = (owner: string | null, agentType: string, windows: Windows, now: number, fromPlan = false): boolean => {
    const key = ownerKey(owner)
    const before = accounts.get(key)
    let limits = before?.limits ?? null
    for (const name of WINDOW_NAMES) {
      const reported = windows[name]
      if (reported === null) continue
      if (!(fromPlan ? planReplaces(limits?.[name] ?? null, reported) : replaces(limits?.[name] ?? null, reported))) continue
      limits = { fiveHour: limits?.fiveHour ?? null, sevenDay: limits?.sevenDay ?? null, [name]: reported, at: now, owner }
      const firedKey = `${key}:${name}`
      const next = crossing(limitFired.get(firedKey) ?? [], reported.percent, ALERT_THRESHOLDS)
      limitFired.set(firedKey, next.fired)
      if (next.alert !== null) addAlert({ id: newId(), kind: "limit", window: name, owner, threshold: next.alert, at: now })
    }
    if (limits === null || limits === (before?.limits ?? null)) return false
    accounts.set(key, { agentType, limits, problem: before?.problem ?? null })
    lastOwner = key
    sample(key, before?.limits ?? null, limits)
    return true
  }

  return {
    report(agent, body, now) {
      const previous = byPane.get(agent.paneId)
      let fired = previous?.fired ?? []
      const meter = (adapterFor(agent.agentType)?.contextMeter ?? reportedMeter)(body.context)
      const percent = meter.percent
      if (percent !== null) {
        const next = crossing(fired, percent, ALERT_THRESHOLDS)
        fired = next.fired
        if (next.alert !== null) {
          addAlert({ id: newId(), kind: "context", paneId: agent.paneId, workspaceId: agent.workspaceId, agentName: agent.name, threshold: next.alert, at: now })
        }
      }
      // Re-inserted so the oldest pane is first in line when the map is full.
      byPane.delete(agent.paneId)
      byPane.set(agent.paneId, { sessionId: body.sessionId, usage: { contextPercent: percent, contextSize: body.context.size, contextCompactAt: meter.compactAtPercent, at: now }, fired, modelId: body.modelId })
      for (const oldest of byPane.keys()) {
        if (byPane.size <= MAX_PANES) break
        byPane.delete(oldest)
      }
      const reported = { fiveHour: toWindow(body.limits.fiveHour), sevenDay: toWindow(body.limits.sevenDay) }
      // An idle agent repeats its last numbers; only what changed since its own previous report is news.
      const windows = options.onProvider?.(agent) === true ? { fiveHour: null, sevenDay: null } : changedWindows(previous?.windowsType === agent.agentType ? previous.windows : undefined, reported)
      byPane.set(agent.paneId, { ...byPane.get(agent.paneId)!, windows: reported, windowsType: agent.agentType })
      if (applyWindows(options.ownerOfAgent?.(agent) ?? ownerOf(agent.agentType), agent.agentType, windows, now)) saveAll()
    },
    reportPlan(update) {
      const key = ownerKey(update.accountLabel)
      if ("problem" in update) {
        const known = accounts.get(key)
        const limits = known?.limits ?? { fiveHour: null, sevenDay: null, at: update.at, owner: update.accountLabel }
        accounts.set(key, { agentType: update.kind, limits, problem: update.problem })
        return
      }
      const changed = applyWindows(update.accountLabel, update.kind, update.windows, update.at, true)
      const known = accounts.get(key)
      if (known && known.problem !== null) accounts.set(key, { ...known, problem: null })
      if (changed) saveAll()
    },
    usage(paneId, sessionId) {
      return entryFor(paneId, sessionId)?.usage ?? null
    },
    reportedModel(paneId, sessionId) {
      return entryFor(paneId, sessionId)?.modelId ?? null
    },
    limits() {
      const account = lastOwner === null ? undefined : accounts.get(lastOwner)
      return account && (account.limits.fiveHour !== null || account.limits.sevenDay !== null) ? account.limits : null
    },
    accounts: () => [...accounts.values()].map(({ limits, problem }) => ({ ...limits, problem })),
    alerts: () => [...alerts],
    retain(livePaneIds) {
      const live = new Set(livePaneIds)
      for (const paneId of byPane.keys()) {
        if (!live.has(paneId)) byPane.delete(paneId)
      }
    },
  }
}

// Two sources can round the same reset time differently; within this they name one window.
const SAME_WINDOW_MS = 2 * 60_000

// Agents report the same account limits at different moments; an idle one can repeat an older, lower value.
// Within one window usage only grows, so the higher value is the fresher one.
// The provider's reading replaces anything for the same or a later window, even when lower (a usage reset).
export function planReplaces(known: LimitWindow | null, reported: LimitWindow): boolean {
  if (known === null) return true
  if (reported.resetsAt - known.resetsAt <= -SAME_WINDOW_MS) return false
  return reported.percent !== known.percent || reported.resetsAt !== known.resetsAt
}

function sameWindow(a: LimitWindow | null, b: LimitWindow | null): boolean {
  return a !== null && b !== null && a.percent === b.percent && a.resetsAt === b.resetsAt
}

// The windows that differ from this pane's previous report; the rest are left out (null).
export function changedWindows(previous: Windows | undefined, reported: Windows): Windows {
  if (previous === undefined) return reported
  return {
    fiveHour: sameWindow(previous.fiveHour, reported.fiveHour) ? null : reported.fiveHour,
    sevenDay: sameWindow(previous.sevenDay, reported.sevenDay) ? null : reported.sevenDay,
  }
}

function replaces(known: LimitWindow | null, reported: LimitWindow): boolean {
  if (known === null || reported.resetsAt - known.resetsAt >= SAME_WINDOW_MS) return true
  return Math.abs(reported.resetsAt - known.resetsAt) < SAME_WINDOW_MS && reported.percent >= known.percent
}
