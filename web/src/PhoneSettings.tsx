import { useCallback, useEffect, useState } from "react"
import type { PhoneAccessView } from "../../src/shared/phone.js"
import { cancelPairing, fetchPhoneAccess, removeAllDevices, removeDevice, setPhoneAccess, startPairing } from "./phoneApi.js"
import { addressPill, codeForDisplay, countdownText, defaultAddress, deviceState, minutesText, PLAIN_HTTP_WARNING, sessionLeftText, turnOnErrorText } from "./phoneView.js"
import { qrPath } from "./qrPath.js"

const POLL_MS = 2000

interface Pairing {
  code: string
  url: string
  expiresAt: number
  // Devices already paired when the code went up; a new id means the phone made it.
  before: readonly string[]
}

// Settings > Phone and other devices: off by default; one private address; pairing with a one-time code.
export function PhoneSettings() {
  const [view, setView] = useState<PhoneAccessView | null>(null)
  const [failed, setFailed] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchPhoneAccess()
    setFailed(!result.ok)
    if (!result.ok) return
    setView(result.value)
    setAddress((current) => current ?? defaultAddress(result.value.addresses, result.value.address))
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  // While a code is up: tick the countdown and watch for the new phone.
  useEffect(() => {
    if (pairing === null) return
    const timer = window.setInterval(() => {
      setNow(Date.now())
      void load()
    }, POLL_MS / 2)
    return () => window.clearInterval(timer)
  }, [pairing, load])
  useEffect(() => {
    if (pairing === null || view === null) return
    // Done when a phone paired, the code ran out, or wrong codes ended it (the server's code is no longer this one).
    const ended = view.pairing?.expiresAt !== pairing.expiresAt
    if (view.devices.some((device) => !pairing.before.includes(device.id)) || ended || now >= pairing.expiresAt) setPairing(null)
  }, [pairing, view, now])

  const run = async (action: () => Promise<{ ok: true; value: PhoneAccessView } | { ok: false; error: string }>, failText: (error: string) => string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await action()
    setBusy(false)
    if (result.ok) setView(result.value)
    else setError(failText(result.error))
  }
  const pair = async (): Promise<void> => {
    if (busy || view === null) return
    setBusy(true)
    setError(null)
    const result = await startPairing()
    setBusy(false)
    if (result.ok) {
      // The view first, so it already holds this code when the box opens.
      await load()
      setNow(Date.now())
      setPairing({ ...result.value, before: view.devices.map((device) => device.id) })
    } else setError("Could not start pairing. Try again.")
  }
  const stopPairing = (): void => {
    setPairing(null)
    void cancelPairing().then(() => load())
  }

  if (view === null) return failed ? <p className="inline-error small">Could not load phone access.</p> : <p className="muted">Loading…</p>
  const allowed = view.addresses.filter((row) => row.allowed)
  const paused = view.pausedUntil !== null && view.pausedUntil > now
  return (
    <>
      <div className="card">
        <div className="row" id="settings-row-phoneAccess">
          <div>
            <span className="name">Phone access</span>
            <span className="tag">Beta</span>
          </div>
          <div className="ctl">
            <button
              type="button"
              className="sw"
              role="switch"
              aria-checked={view.on}
              aria-label="Phone access"
              disabled={busy || (!view.on && address === null)}
              onClick={() => void run(() => setPhoneAccess(!view.on, address), turnOnErrorText)}
            />
          </div>
          <div className="desc">Reach your Lead from a phone on your own network. Off by default. Phones see only the Lead: its chat, Decision cards and "Where we stand".</div>
        </div>
        <div className="row">
          <div>
            <span className="name">Listen on</span>
          </div>
          <div className="desc">Only private addresses (home or office network, Tailscale). Never a public one. Got6 keeps listening on this computer too.</div>
          <div className="phone-wide phone-addr" role="radiogroup" aria-label="Address">
            {allowed.length === 0 && <p className="muted small phone-wide">No private address found</p>}
            {view.addresses.map((row) => {
              const pill = addressPill(row)
              return (
                <label key={row.address} className={!row.allowed ? "off" : row.address === address ? "sel" : undefined}>
                  <input type="radio" name="phone-address" value={row.address} checked={row.address === address} disabled={busy || view.on || !row.allowed} onChange={() => setAddress(row.address)} />
                  <span>
                    <code>{row.address}</code> {row.adapter}
                  </span>
                  <span className={`conn-pill ${pill.tone}`}>{pill.text}</span>
                  {row.why !== null && <span className="why">{row.why}</span>}
                </label>
              )
            })}
          </div>
        </div>
        <p className="banner warn small phone-wide" role="note">
          {PLAIN_HTTP_WARNING}
        </p>
        {view.note !== null && <p className="banner small">{view.note}</p>}
        {view.url !== null && (
          <div className="row">
            <div>
              <span className="name">Phones open</span>
            </div>
            <div className="ctl">
              <code>{view.url}</code>
            </div>
          </div>
        )}
        {error !== null && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
        {view.on && (
          <div className="row phone-pairing">
            <div>
              <span className="name">Pair a phone</span>
            </div>
            {pairing === null && (
              <div className="ctl">
                <button type="button" className="btn primary" disabled={busy || view.url === null} onClick={() => void pair()}>
                  Pair a phone
                </button>
              </div>
            )}
            <div className="desc">One code, good for a short while. The phone types it, or scans the QR code.</div>
            {pairing !== null && (
              <div className="phone-wide">
                <PairingBox pairing={pairing} now={now} triesLeft={view.pairing?.triesLeft ?? null} onCancel={stopPairing} />
              </div>
            )}
            {paused && pairing === null && <p className="muted small phone-wide">Phones can't pair for {minutesText((view.pausedUntil ?? now) - now)}: too many wrong codes.</p>}
          </div>
        )}
        <div className="row">
          <div>
            <span className="name">Paired devices</span>
          </div>
          {view.devices.length > 1 && (
            <div className="ctl">
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run(removeAllDevices, () => "Could not remove. Try again.")}>
                Remove all
              </button>
            </div>
          )}
          <div className="desc">A phone stays signed in for 4 hours without use, and 7 days at most. Removing it signs it out at once.</div>
          {view.devices.length === 0 && <p className="muted small phone-wide">None.</p>}
          {view.devices.length > 0 && (
            <div className="phone-wide phone-devs">
              {view.devices.map((device) => (
                <div className="phone-dev" key={device.id}>
                  <div>
                    {device.name}
                    <small>
                      Last seen {new Date(device.lastSeen).toLocaleString()} from {device.lastIp}; {sessionLeftText(device.endsAt, now)}.
                    </small>
                  </div>
                  <span className={`conn-pill ${deviceState(device, now) === "Active" ? "available" : "not_available"}`}>{deviceState(device, now)}</span>
                  <button type="button" className="btn danger" disabled={busy} onClick={() => void run(() => removeDevice(device.id), () => "Could not remove. Try again.")}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        {view.log.length > 0 && (
          <details className="row phone-log-row">
            <summary>Recent phone access events</summary>
            <ul className="phone-log">
              {view.log.map((entry, index) => (
                <li key={`${entry.at}-${index}`}>
                  <span>{new Date(entry.at).toLocaleString()}</span> {entry.text}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </>
  )
}

function PairingBox({ pairing, now, triesLeft, onCancel }: { pairing: Pairing; now: number; triesLeft: number | null; onCancel: () => void }) {
  const qr = qrPath(pairing.url)
  return (
    <div className="phone-pair-box">
      <svg viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} width="150" height="150" role="img" aria-label="QR code with the pairing link" shapeRendering="crispEdges">
        <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#fff" />
        <path d={qr.d} fill="#000" />
      </svg>
      <div>
        <p className="phone-code" aria-label="Pairing code">
          {codeForDisplay(pairing.code)}
        </p>
        <p className="muted small">
          Scan with the phone's camera, or open {pairing.url.split("#")[0]} and type the code. Works once, for {countdownText(pairing.expiresAt - now)} more{triesLeft === null ? "" : `, ${triesLeft} tries`}.
        </p>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}
