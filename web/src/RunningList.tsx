import { useCallback, useEffect, useState } from "react"
import { fetchLeftovers, keepLeftover, leaveOrphans, stopAllLeftovers, stopLeftover, stopOrphans } from "./leftoverApi.js"
import { byAgent, itemAge, itemKey, itemTitle, stopAllText, toggled, type LeftoverItem, type LeftoverList } from "./leftoverView.js"
import "./running.css"

const REFRESH_MS = 5000

// What agents left running: a card for strays from before this start, and a "Running" list per agent.
export function RunningList() {
  const [list, setList] = useState<LeftoverList | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const load = useCallback(async (): Promise<void> => {
    const next = await fetchLeftovers()
    if (next !== null) setList(next)
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load])
  const act = async (work: () => Promise<boolean>): Promise<void> => {
    setBusy(true)
    await work()
    setBusy(false)
    setPicked(new Set())
    await load()
  }
  if (list === null || (list.running.length === 0 && list.orphans.length === 0)) return null
  const chosen = list.orphans.filter((item) => picked.has(itemKey(item)))
  const now = Date.now()
  return (
    <section className="running" aria-label="Running">
      {list.orphans.length > 0 && (
        <div className="running-orphans" role="group" aria-label="Left running">
          <p className="small">These were left running by agents that are gone. Nothing is stopped until you click.</p>
          <ul className="running-list small">
            {list.orphans.map((item) => (
              <li key={itemKey(item)}>
                <label>
                  <input type="checkbox" checked={picked.has(itemKey(item))} onChange={() => setPicked((current) => toggled(current, itemKey(item)))} /> <code>{itemTitle(item)}</code>
                </label>
                <span className="muted">
                  {item.agentName} · {itemAge(item, now)}
                </span>
              </li>
            ))}
          </ul>
          <div className="running-actions">
            <button type="button" className="act" disabled={busy} onClick={() => void act(() => stopOrphans(list.orphans))}>
              Stop all
            </button>
            <button type="button" className="act" disabled={busy || chosen.length === 0} onClick={() => void act(() => stopOrphans(chosen))}>
              Stop selected
            </button>
            <button type="button" className="act" disabled={busy} onClick={() => void act(() => leaveOrphans(list.orphans))}>
              Leave them
            </button>
          </div>
        </div>
      )}
      {list.running.length > 1 && (
        <div className="running-actions">
          <button type="button" className="act" disabled={busy} onClick={() => window.confirm(stopAllText(list.running)) && void act(() => stopAllLeftovers(list.running))}>
            Stop all
          </button>
        </div>
      )}
      {byAgent(list.running).map((group) => (
        <div key={`${group.agentId}:${group.agentName}`} className="running-agent">
          <h2 className="side-heading">Running · {group.agentName}</h2>
          <ul className="running-list small">
            {group.items.map((item) => (
              <RunningRow key={itemKey(item)} item={item} now={now} busy={busy} onAct={act} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

function RunningRow({ item, now, busy, onAct }: { item: LeftoverItem; now: number; busy: boolean; onAct: (work: () => Promise<boolean>) => Promise<void> }) {
  return (
    <li>
      <code title={item.command}>{itemTitle(item)}</code>
      <span className="muted">
        {itemAge(item, now)}
        {item.kept ? " · kept" : ""}
      </span>
      {item.notice !== null && <span className="muted">{item.notice}</span>}
      {item.notice !== null && item.keepable && (
        <button type="button" className="act" disabled={busy} onClick={() => void onAct(() => keepLeftover(item))}>
          Keep
        </button>
      )}
      <button type="button" className="act" disabled={busy} onClick={() => void onAct(() => stopLeftover(item))}>
        Stop
      </button>
    </li>
  )
}
