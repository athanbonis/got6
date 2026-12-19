import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from "react"
import type { AccountUsage, Agent, AgentUsage, UsageAlert } from "../../src/shared/types.js"
import { formatTime } from "./format.js"
import { showNotification, windowUnfocused } from "./notify.js"
import { alertText, contextLabel, contextLevel, contextLimitFor, contextTip, limitParts, shouldNotifyAlert, usageHeading, type ContextLimit } from "./usage.js"
import { type AccountBars, accountBars, accountsLabel, type UsageBar, type UsageBars } from "./usageBars.js"

// Spaces where the owner turned the 85% handover off; given by the app.
export const HandoverOffContext = createContext<ReadonlySet<string>>(new Set())

// What an agent's context hover names as its limit.
export function useContextLimit(agent: Pick<Agent, "workspaceId" | "deskLead"> | undefined): ContextLimit {
  const off = useContext(HandoverOffContext)
  return agent === undefined ? "compact" : contextLimitFor(agent, !off.has(agent.workspaceId))
}

// focusable: false inside a popup that already has its own text; the lead's bar has no hover text.
export function ContextBar({ usage, focusable = true, limit = "compact" }: { usage: AgentUsage | null; focusable?: boolean; limit?: ContextLimit }) {
  const percent = usage?.contextPercent ?? null
  if (usage === null || percent === null) return null
  const text = contextLabel(percent)
  return (
    <span
      className={`context-bar context-${contextLevel(percent)}`}
      role="img"
      aria-label={text}
      title={focusable && limit !== "none" ? (contextTip(usage, Date.now(), limit) ?? text) : undefined}
      tabIndex={focusable ? 0 : undefined}
    >
      <span className="context-fill" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      <span className="context-tip" aria-hidden="true">
        {Math.round(percent)}%
      </span>
    </span>
  )
}

// Wraps an agent's avatar: hovering or focusing it shows the context bar and its tip.
// children gets the popup's id for aria-describedby; undefined when nothing is known.
export function ContextPeek({ usage, limit = "compact", children }: { usage: AgentUsage | null; limit?: ContextLimit; children: (describedBy: string | undefined) => ReactNode }) {
  const id = useId()
  const tip = usage === null ? null : contextTip(usage, Date.now(), limit)
  if (tip === null) return <>{children(undefined)}</>
  return (
    <span className="context-peek">
      {children(id)}
      <span id={id} role="tooltip" className="context-peek-pop">
        <ContextBar usage={usage} focusable={false} />
        <span className="small">{tip}</span>
      </span>
    </span>
  )
}

function accountLine(account: AccountUsage, now: number): string | null {
  const parts = limitParts(account, now)
  const heading = usageHeading(account.owner)
  if (parts === null) return account.problem === null ? null : `${heading}: ${account.problem}`
  return `${heading} ${parts.windows.map((window) => `${window.label} ${window.percent}%`).join(" · ")}${parts.stale ? ` (${parts.stale})` : ""}`
}

// The compact lines in the profile bar, one per account; hidden when nothing is known.
export function UsageLine({ accounts, now }: { accounts: readonly AccountUsage[]; now: number }) {
  return accounts.map((account, index) => {
    const line = accountLine(account, now)
    if (line === null) return null
    const stale = limitParts(account, now)?.stale ?? null
    return (
      <span key={account.owner ?? index} className={`muted small truncate usage-line${stale ? " usage-stale" : ""}`}>
        {line}
      </span>
    )
  })
}

export function usageLabel(accounts: readonly AccountUsage[], now: number): string | null {
  return accountsLabel(accountBars(accounts, now))
}

export function UsageMeter({ bar }: { bar: UsageBar }) {
  return (
    <span
      className={`usage-meter usage-${bar.level}`}
      role="meter"
      aria-label={bar.meterLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(bar.fill * 100)}
      aria-valuetext={bar.valueText}
    >
      <span className="usage-meter-fill" style={{ width: `${bar.fill * 100}%` }} />
    </span>
  )
}

// Full bars per account in the profile menu.
// extra: more under an account's bars (the Usage page's chart).
export function UsageDetails({ accounts, now, extra }: { accounts: readonly AccountUsage[]; now: number; extra?: (owner: string | null) => ReactNode }) {
  return accountBars(accounts, now).map((group, index) => <AccountDetails key={group.key} group={group} labelId={`usage-label-${index}`} extra={extra} />)
}

function AccountDetails({ group, labelId, extra }: { group: AccountBars; labelId: string; extra?: (owner: string | null) => ReactNode }) {
  const { usage, problem } = group
  return (
    <div className="usage-details" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="muted small">
        {usageHeading(group.owner)}
      </span>
      {problem !== null && <p className="muted small">{problem}.</p>}
      {usage !== null && <UsageWindows usage={usage} />}
      {extra?.(group.owner)}
    </div>
  )
}

function UsageWindows({ usage }: { usage: UsageBars }) {
  return (
    <>
      <ul className={`usage-windows${usage.stale ? " usage-stale" : ""}`}>
        {usage.bars.map((bar) => (
          <li key={bar.label} className="small usage-window">
            <span>{bar.name}</span>
            <UsageMeter bar={bar} />
            <span className="muted" aria-hidden="true">
              {bar.valueText}
            </span>
          </li>
        ))}
      </ul>
      {usage.stale && <p className="muted small">Last report {usage.stale}.</p>}
    </>
  )
}

export function UsageAlertLine({ alert }: { alert: UsageAlert }) {
  const at = new Date(alert.at).toISOString()
  return (
    <li className="quiet-line">
      <span className="quiet-text">{alertText(alert)}</span>
      <time className="note-time" dateTime={at}>
        {formatTime(at)}
      </time>
    </li>
  )
}

interface AlertNotifyOptions {
  alerts: UsageAlert[] | null
  enabled: boolean
  openSpaceId: string | null
  onActivity: boolean
  spaceLabel: (workspaceId: string) => string
  onOpen: (alert: UsageAlert) => void
}

// Alerts present at the first load never notify, so a reload does not repeat them.
export function useUsageAlertNotifications({ alerts, enabled, openSpaceId, onActivity, spaceLabel, onOpen }: AlertNotifyOptions): void {
  const notified = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (alerts === null) return
    if (notified.current === null) {
      notified.current = new Set(alerts.map((alert) => alert.id))
      return
    }
    const shown = notified.current
    for (const alert of alerts) {
      if (shouldNotifyAlert({ enabled, hidden: windowUnfocused(), openSpaceId, onActivity, notified: shown, alert })) {
        const title = alert.kind === "context" ? `${alert.agentName} in ${spaceLabel(alert.workspaceId)}` : "Usage limit"
        showNotification({ title, body: alertText(alert), tag: `got6:${alert.id}` }, () => onOpen(alert))
      }
      shown.add(alert.id)
    }
  }, [alerts, enabled, openSpaceId, onActivity, spaceLabel, onOpen])
}
