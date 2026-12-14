import { useEffect, useState } from "react"
import type { PhoneAccessView } from "../../src/shared/phone.js"
import type { TailscaleInfo } from "../../src/shared/phoneServe.js"
import { copyText } from "./clipboard.js"
import "./serveSetup.css"
import { fetchServeHealth, fetchTailscale, setServeAccess } from "./phoneApi.js"
import { turnOnErrorText } from "./phoneView.js"
import { commandStep, nameChanged, nameStep, prefillName, reachLine, SERVE_CHECK_MS, tailscaleStep } from "./serveSetupView.js"

// Settings > Devices > Setup: reach this PC over Tailscale HTTPS. Got6 shows the command; the owner runs it.
export function ServeSetup({ view, load, onLater, onAdd }: { view: PhoneAccessView; load: () => Promise<PhoneAccessView | null>; onLater: () => void; onAdd: () => void }) {
  const [info, setInfo] = useState<TailscaleInfo | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [health, setHealth] = useState<{ reachable: boolean } | null>(null)
  const [copied, setCopied] = useState(false)

  const look = async (): Promise<void> => {
    setInfo(null)
    const result = await fetchTailscale()
    setInfo(result.ok ? result.value : { found: false, dnsName: null, machine: null, ips: [] })
  }
  useEffect(() => {
    void look()
  }, [])

  const command = commandStep(view)
  // While the command shows: ask every few seconds whether https://<name> answers.
  useEffect(() => {
    if (command === null) return
    let stopped = false
    const check = async (): Promise<void> => {
      const result = await fetchServeHealth()
      if (!stopped) setHealth(result.ok ? result.value : { reachable: false })
    }
    void check()
    const timer = window.setInterval(() => void check(), SERVE_CHECK_MS)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [command])

  const ts = tailscaleStep(info)
  const name = nameStep(typed ?? prefillName(view, info), info)
  const save = async (): Promise<void> => {
    if (name.name === null || busy) return
    setBusy(true)
    setError(null)
    setHealth(null)
    const result = await setServeAccess(name.name)
    setBusy(false)
    if (!result.ok) setError(turnOnErrorText(result.error))
    await load()
  }
  const reach = view.hostName === null ? null : reachLine(view.hostName, health)
  return (
    <div className="card serve-setup">
      <p className="serve-kicker">Devices · Setup</p>
      <h2>Reach this PC over Tailscale</h2>
      <p className="muted">Tailscale keeps Got6 on your private network. Nothing is opened to the internet.</p>
      <div className={`serve-step${ts.done ? " done" : ""}`}>
        <span className="serve-mark">{ts.done ? "✓" : "1"}</span>
        <div>
          <strong>{ts.title}</strong>
          {ts.line !== "" && <p className="muted small">{ts.line}</p>}
          {info !== null && !info.found && (
            <button type="button" className="btn" onClick={() => void look()}>
              Check again
            </button>
          )}
        </div>
      </div>
      <div className={`serve-step${name.done ? " done" : ""}`}>
        <span className="serve-mark">{name.done ? "✓" : "2"}</span>
        <div>
          <strong>HTTPS name</strong>
          <p className="muted small">{name.line}</p>
          <div className="serve-name">
            <input
              type="text"
              aria-label="HTTPS name"
              spellCheck={false}
              autoCapitalize="off"
              value={typed ?? prefillName(view, info)}
              placeholder="studio-pc.tail4c2e.ts.net"
              onChange={(event) => setTyped(event.target.value)}
            />
            {nameChanged(view, name.name) && (
              <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
                Use this name
              </button>
            )}
          </div>
        </div>
      </div>
      <div className={`serve-step${command === null ? " later" : ""}`}>
        <span className="serve-mark">3</span>
        <div>
          <strong>Run this once in a terminal on this PC</strong>
          <p className="muted small">Got6 doesn't change your network settings itself.</p>
          {command !== null && (
            <>
              <div className="serve-cmd">
                <code>{command}</code>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void copyText(command).then((ok) => {
                      setCopied(ok)
                      window.setTimeout(() => setCopied(false), 1500)
                    })
                  }
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              {reach !== null && (
                <p className={`serve-reach ${reach.tone}`} role="status">
                  {reach.text}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onLater}>
          Later
        </button>
        <button type="button" className="btn primary" disabled={health?.reachable !== true} onClick={onAdd}>
          Add a device
        </button>
      </div>
    </div>
  )
}
