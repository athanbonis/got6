import { useEffect, useState } from "react"
import type { PhoneAccessView } from "../../src/shared/phone.js"
import { type SetupInfo, TAILSCALE_DOWNLOAD } from "../../src/shared/phoneServe.js"
import { copyText } from "./clipboard.js"
import "./serveSetup.css"
import { fetchServeHealth, fetchTailscale, setServeAccess } from "./phoneApi.js"
import { turnOnErrorText } from "./phoneView.js"
import { qrPath } from "./qrPath.js"
import { commandStep, nameChanged, nameStep, phoneStep, prefillName, reachLine, SERVE_CHECK_MS, tailscaleStep } from "./serveSetupView.js"

// Settings > Devices > Setup: reach this PC over Tailscale HTTPS. Got6 shows the command; the owner runs it.
export function ServeSetup({ view, load, onLater, onAdd }: { view: PhoneAccessView; load: () => Promise<PhoneAccessView | null>; onLater: () => void; onAdd: () => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [health, setHealth] = useState<{ reachable: boolean } | null>(null)

  // Tailscale is read every few seconds while this is open, so each step ticks by itself once done.
  useEffect(() => {
    let stopped = false
    const look = async (): Promise<void> => {
      const result = await fetchTailscale()
      if (!stopped && result.ok) setInfo(result.value)
    }
    void look()
    const timer = window.setInterval(() => void look(), SERVE_CHECK_MS)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [])

  const command = commandStep(view, info?.host.platform)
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
  const phone = phoneStep(info)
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
          {ts.command !== null && <CopyCommand command={ts.command} />}
          {ts.link !== null && <OutLink {...ts.link} />}
        </div>
      </div>
      <div className={`serve-step${name.done ? " done" : ""}`}>
        <span className="serve-mark">{name.done ? "✓" : "2"}</span>
        <div>
          <strong>HTTPS name</strong>
          <p className="muted small">{name.line}</p>
          {name.link !== null && <OutLink {...name.link} />}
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
              <CopyCommand command={command} />
              {reach !== null && (
                <p className={`serve-reach ${reach.tone}`} role="status">
                  {reach.text}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      <div className={`serve-step${phone.done ? " done" : reach?.tone === "ok" ? "" : " later"}`}>
        <span className="serve-mark">{phone.done ? "✓" : "4"}</span>
        <div>
          <strong>Tailscale on your phone</strong>
          <p className="muted small">{phone.line}</p>
          {!phone.done && <DownloadQr />}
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

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  return (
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
  )
}

function OutLink({ href, text }: { href: string; text: string }) {
  return (
    <a className="btn serve-link" href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  )
}

// The phone app's download page as a QR code, for the phone's camera.
function DownloadQr() {
  const qr = qrPath(TAILSCALE_DOWNLOAD)
  return (
    <svg className="serve-qr" viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} width="120" height="120" role="img" aria-label="QR code for the Tailscale download page" shapeRendering="crispEdges">
      <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#fff" />
      <path d={qr.d} fill="#000" />
    </svg>
  )
}
