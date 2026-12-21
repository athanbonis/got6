import { useEffect, useMemo, useState } from "react"
import type { SpaceUsage, SpaceUsageReadout, UsageRange } from "../../src/server/usage/spaceUsage.js"
import type { CostReadout } from "../../src/server/usage/costReadout.js"
import { dollars } from "../../src/shared/prices.js"
import type { AccountUsage, Agent, Space } from "../../src/shared/types.js"
import { apiFetch } from "./apiFetch.js"
import { BackToChat } from "./BackToChat.js"
import { useResources } from "./resourceFeed.js"
import { memText } from "./resourceView.js"
import { accountText, accountWarning, cacheLabel, costOfPeriod, leadHeadline, leadPill, leadTurnLine, mergedPrLine, readCostReadout, readTokenReadout, tokens, type TokenReadout } from "./tokenReadoutView.js"
import { LimitsChart } from "./LimitsChart.js"
import { readLimitsHistory } from "./limitsChartModel.js"
import type { LimitsHistoryAccount } from "../../src/shared/limitsHistory.js"
import { UsageDetails } from "./UsageMeters.js"
import { agentBarPercent, chartHeights, chartTicks, chartLabel, NOT_KNOWN_NOTE, readSpaceUsage, resourceRows, rowText } from "./usageView.js"
import "./usagePage.css"

interface Loaded {
  readout: TokenReadout
  cost: CostReadout | null
  spaces: SpaceUsageReadout | null
}

function useUsage(): Loaded | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    let alive = true
    apiFetch("/api/token-readout", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return
        const body: unknown = await response.json()
        const readout = readTokenReadout(body)
        if (alive && readout !== null) setLoaded({ readout, cost: readCostReadout(body), spaces: readSpaceUsage(body) })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return loaded
}

// The accounts' 5-hour history, read once when the page opens; null until it is read.
function useLimitsHistory(): { now: number; accounts: LimitsHistoryAccount[] } | null {
  const [history, setHistory] = useState<{ now: number; accounts: LimitsHistoryAccount[] } | null>(null)
  useEffect(() => {
    let alive = true
    apiFetch("/api/limits-history", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return
        const read = readLimitsHistory(await response.json())
        if (alive && read !== null) setHistory(read)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return history
}

function Chart({ group, range }: { group: SpaceUsage; range: UsageRange }) {
  const heights = chartHeights(group.buckets)
  const ticks = chartTicks(range, group.buckets.length)
  return (
    <div className="usage-chart-wrap" role="img" aria-label={`${chartLabel(range)}: ${tokens(group.tokens)} tokens`}>
      <div className="usage-chart">
        {heights.map((height, index) => (
          <i key={index} style={{ height: `${height}%` }} />
        ))}
      </div>
      {ticks.length > 0 && (
        <div className="usage-chart-axis muted" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick.label} style={{ left: `${tick.left}%` }}>
              {tick.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function SpaceBlock({ group, range }: { group: SpaceUsage; range: UsageRange }) {
  const money = group.usd === null ? null : `about ${dollars(group.usd)}`
  return (
    <section className="usage-space" aria-label={group.label}>
      <div className="usage-space-head">
        <h3>{group.label}</h3>
        <span className="usage-space-total">
          {tokens(group.tokens)} tokens{money !== null && <span className="muted"> · {money}</span>}
        </span>
      </div>
      <p className="muted small usage-chart-label">
        {chartLabel(range)}
        {group.spaceId === null && ` · ${NOT_KNOWN_NOTE}`}
      </p>
      <Chart group={group} range={range} />
      <ul className="usage-agents small">
        {group.agents.map((agent) => (
          <li key={agent.paneId}>
            <span className="truncate">
              {agent.label} {leadPill(agent) && <span className="pill">lead</span>}
            </span>
            <span className="readout-num">{tokens(agent.tokens)}</span>
            <span className="readout-share" aria-hidden="true">
              <i style={{ width: `${agentBarPercent(group, agent.tokens)}%` }} />
            </span>
            <span className="muted usage-cache" title="Share of this agent's input read from the prompt cache">
              {cacheLabel(agent) ?? ""}
            </span>
            {accountText(agent) !== null && (
              <span className="readout-account muted small">
                <span className="readout-account-text" title={accountText(agent) ?? undefined}>
                  {accountText(agent)}
                </span>
                {accountWarning(agent) !== null && (
                  <span className="readout-account-warn" role="note" title={accountWarning(agent) ?? undefined}>
                    ⚠ not its project's account
                  </span>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Resources({ spaces, agents }: { spaces: readonly Space[]; agents: readonly Agent[] }) {
  const report = useResources()
  const rows = useMemo(() => {
    if (report === null) return []
    const label = new Map(spaces.map((space) => [space.id, space.label]))
    const of = new Map<string, { id: string; label: string }>()
    for (const agent of agents) {
      const name = label.get(agent.workspaceId)
      if (name !== undefined) of.set(agent.paneId, { id: agent.workspaceId, label: name })
    }
    return resourceRows(report, of, "Closed agents")
  }, [report, spaces, agents])
  if (report === null) return <p className="muted small">Reading…</p>
  return (
    <>
      <p className="readout-big">
        {memText(report.total.memBytes)} <span className="muted">· {report.total.cpuPercent}% CPU · {report.total.processes} processes, Got6 in all</span>
      </p>
      <ul className="usage-rows small">
        {rows.map((row) => (
          <li key={row.key}>
            <span className="truncate">{row.label}</span>
            <span className="muted">{rowText(row)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

interface UsagePageProps {
  accounts: readonly AccountUsage[]
  spaces: readonly Space[]
  agents: readonly Agent[]
  onBack: () => void
}

export function UsagePage({ accounts, spaces, agents, onBack }: UsagePageProps) {
  const [range, setRange] = useState<UsageRange>("today")
  const loaded = useUsage()
  const history = useLimitsHistory()
  const now = Date.now()
  const period = loaded?.readout[range] ?? null
  const cost = loaded?.cost ?? null
  const headline = period === null ? null : leadHeadline(period, range)
  const money = cost === null ? null : costOfPeriod(cost[range])
  const turnLine = cost === null ? null : leadTurnLine(cost)
  const prLine = cost === null ? null : mergedPrLine(cost)
  const groups = loaded?.spaces?.[range] ?? []
  return (
    <main className="channel usage-page" aria-label="Usage">
      <header className="channel-head">
        <BackToChat onBack={onBack} />
        <h1>Usage</h1>
      </header>
      <div className="usage-body">
        <section className="usage-section" aria-label="Accounts">
          <h2 className="side-heading">Accounts</h2>
          {accounts.length === 0 ? <p className="muted small">No limits known yet.</p> : <UsageDetails
              accounts={accounts}
              now={now}
              extra={(owner) => (history === null ? null : <LimitsChart samples={history.accounts.find((entry) => entry.account === (owner ?? ""))?.samples ?? []} now={history.now} />)}
            />}
        </section>
        <section className="usage-section" aria-label="Tokens">
          <div className="readout-head">
            <h2 className="side-heading">Tokens</h2>
            <div className="segmented" role="radiogroup" aria-label="Range">
              {(["today", "week"] as const).map((option) => (
                <button key={option} type="button" role="radio" aria-checked={range === option} aria-pressed={range === option} onClick={() => setRange(option)}>
                  {option === "today" ? "Today" : "7 days"}
                </button>
              ))}
            </div>
          </div>
          {period === null || period.total === 0 ? (
            <p className="muted small">{period === null ? "Reading…" : "No usage yet."}</p>
          ) : (
            <>
              <p className="readout-big">
                {tokens(period.total)} <span className="muted">tokens (input + output)</span>
              </p>
              <p className="muted small">
                {headline}
                {headline !== null && money !== null && " · "}
                {money}
              </p>
              {turnLine !== null && <p className="muted small">{turnLine}</p>}
              {prLine !== null && <p className="muted small">{prLine}</p>}
              <p className="muted small">Cache reads: {tokens(period.cacheReads)} (not counted above)</p>
            </>
          )}
        </section>
        {groups.length > 0 && (
          <section className="usage-section" aria-label="Projects">
            <h2 className="side-heading">Projects</h2>
            {groups.map((group) => (
              <SpaceBlock key={group.spaceId ?? "closed"} group={group} range={range} />
            ))}
          </section>
        )}
        <section className="usage-section" aria-label="Resources">
          <h2 className="side-heading">Resources</h2>
          <Resources spaces={spaces} agents={agents} />
        </section>
      </div>
    </main>
  )
}
