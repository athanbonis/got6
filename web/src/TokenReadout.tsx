import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { accountText, accountWarning, cacheLabel, costOfPeriod, leadHeadline, leadPill, leadTurnLine, mergedPrLine, readCostReadout, readTokenReadout, tokens, type TokenReadout as Readout } from "./tokenReadoutView.js"
import type { CostReadout } from "../../src/server/usage/costReadout.js"
import "./running.css"

// Fresh tokens (input + output) per agent, with the lead's share; cache reads on their own line.
export function TokenReadout() {
  const [readout, setReadout] = useState<Readout | null>(null)
  const [cost, setCost] = useState<CostReadout | null>(null)
  const [range, setRange] = useState<"today" | "week">("today")
  useEffect(() => {
    let alive = true
    apiFetch("/api/token-readout", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null
        const body: unknown = await response.json()
        if (alive) setCost(readCostReadout(body))
        return readTokenReadout(body)
      })
      .then((next) => alive && setReadout(next))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (readout === null) return null
  const period = readout[range]
  const headline = leadHeadline(period, range)
  const money = cost === null ? null : costOfPeriod(cost[range])
  const turnLine = cost === null ? null : leadTurnLine(cost)
  const prLine = cost === null ? null : mergedPrLine(cost)
  return (
    <section className="running token-readout" aria-label="Tokens">
      <div className="readout-head">
      <h2 className="side-heading">Tokens</h2>
      <div className="segmented" role="radiogroup" aria-label="Range">
        {(["today", "week"] as const).map((option) => (
          <button key={option} type="button" role="radio" aria-checked={range === option} onClick={() => setRange(option)}>
            {option === "today" ? "Today" : "7 days"}
          </button>
        ))}
      </div>
      </div>
      {period.total === 0 ? (
        <p className="muted small">No usage yet.</p>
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
          {turnLine !== null && <p className="muted small token-turn">{turnLine}</p>}
          {prLine !== null && <p className="muted small token-pr">{prLine}</p>}
          <ul className="running-list small">
            {period.agents.map((agent) => {
              const cache = cacheLabel(agent)
              const account = accountText(agent)
              const warning = accountWarning(agent)
              return (
                <li key={agent.paneId}>
                  <span>
                    {agent.label} {leadPill(agent) && <span className="pill">lead</span>}
                  </span>
                  <span className="readout-num">{tokens(agent.tokens)}</span>
                  <span className="readout-share" aria-hidden="true">
                    <i style={{ width: `${agent.percent}%` }} />
                  </span>
                  <span className="readout-num muted">{agent.percent}%</span>
                  <span className="muted" title="Share of this agent's input read from the prompt cache">{cache ?? ""}</span>
                  {account !== null && (
                    <span className="readout-account muted small" title={account}>
                      {account}
                      {warning !== null && (
                        <span className="readout-account-warn" role="note" title={warning}>
                          {" "}
                          ⚠ not its space's account
                        </span>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="muted small">Cache reads: {tokens(period.cacheReads)} (not counted above)</p>
        </>
      )}
    </section>
  )
}
