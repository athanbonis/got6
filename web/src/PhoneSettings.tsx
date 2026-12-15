import { useCallback, useEffect, useState } from "react"
import type { PhoneAccessView } from "../../src/shared/phone.js"
import { Dialog } from "./Dialog.js"
import { asksBeforeScope, codeLeftText, type DeviceRow, deviceLine, type DeviceScope, FULL_ACCESS_WARNING, pairAddress, pairingOutcome, SCOPE_LABEL, SCOPES, scopeOf, scopeText } from "./deviceView.js"
import { cancelPairing, fetchPhoneAccess, type PairingStart, removeAllDevices, removeDevice, setDeviceScope, setPhoneAccess, startPairing } from "./phoneApi.js"
import { addressPill, codeForDisplay, defaultAddress, minutesText, PLAIN_HTTP_WARNING, turnOnErrorText } from "./phoneView.js"
import { qrPath } from "./qrPath.js"

const TICK_MS = 1000

type Pairing = PairingStart & {
  // Devices already paired when the code went up; a new id means the device made it.
  before: readonly string[]
}

type Result = { ok: true; value: unknown } | { ok: false; error: string }

// Settings > Devices: off by default; one private address; devices added from this computer with a one-time code.
export function PhoneSettings() {
  const [view, setView] = useState<PhoneAccessView | null>(null)
  const [failed, setFailed] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [raising, setRaising] = useState<DeviceRow | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async (): Promise<PhoneAccessView | null> => {
    const result = await fetchPhoneAccess()
    setFailed(!result.ok)
    if (!result.ok) return null
    setView(result.value)
    setAddress((current) => current ?? defaultAddress(result.value.addresses, result.value.address))
    return result.value
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  // While Add device is open: tick the countdown and watch for the new device.
  useEffect(() => {
    if (!adding) return
    const timer = window.setInterval(() => {
      setNow(Date.now())
      void load()
    }, TICK_MS)
    return () => window.clearInterval(timer)
  }, [adding, load])

  const run = async (action: () => Promise<Result>, failText: (error: string) => string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await action()
    setBusy(false)
    if (!result.ok) setError(failText(result.error))
    await load()
  }

  const changeScope = (id: string, scope: DeviceScope): void => void run(() => setDeviceScope(id, scope), () => "Could not change it. Try again.")

  if (view === null) return failed ? <p className="inline-error small">Could not load devices.</p> : <p className="muted">Loading…</p>
  const allowed = view.addresses.filter((row) => row.allowed)
  const paused = view.pausedUntil !== null && view.pausedUntil > now
  const devices = view.devices as DeviceRow[]
  return (
    <>
      <div className="card">
        <div className="row" id="settings-row-phoneAccess">
          <div>
            <span className="name">Device access</span>
            <span className="tag">Beta</span>
          </div>
          <div className="ctl">
            <button
              type="button"
              className="sw"
              role="switch"
              aria-checked={view.on}
              aria-label="Device access"
              disabled={busy || (!view.on && address === null)}
              onClick={() => void run(() => setPhoneAccess(!view.on, address), turnOnErrorText)}
            />
          </div>
          <div className="desc">Reach Got6 from your other devices on your own network. Off by default. Each device gets Full access or Lead only.</div>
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
              <span className="name">Devices open</span>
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
      </div>
      <div className="card">
        <div className="row">
          <div>
            <span className="name">Devices</span>
          </div>
          <div className="ctl device-ctl">
            {devices.length > 1 && (
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run(removeAllDevices, () => "Could not remove. Try again.")}>
                Remove all
              </button>
            )}
            <button type="button" className="btn primary" disabled={busy || !view.on || view.url === null} onClick={() => setAdding(true)}>
              Add device
            </button>
          </div>
          <div className="desc">{view.on ? "Only this computer can add devices or change what they reach. Removing one signs it out at once." : "Turn on device access to add one."}</div>
          {paused && !adding && <p className="muted small phone-wide">Devices can't pair for {minutesText((view.pausedUntil ?? now) - now)}: too many wrong codes.</p>}
          {devices.length === 0 && <p className="muted small phone-wide">None yet.</p>}
          {devices.length > 0 && (
            <div className="phone-wide phone-devs">
              {devices.map((device) => (
                <div className="phone-dev" key={device.id}>
                  <div>
                    {device.name}
                    <small>{deviceLine(device, now)}</small>
                  </div>
                  <select
                    aria-label={`What ${device.name} reaches`}
                    value={scopeOf(device.scope)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = scopeOf(event.target.value)
                      if (asksBeforeScope(scopeOf(device.scope), next)) setRaising(device)
                      else changeScope(device.id, next)
                    }}
                  >
                    {SCOPES.map((scope) => (
                      <option key={scope} value={scope}>
                        {SCOPE_LABEL[scope]}
                      </option>
                    ))}
                  </select>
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
            <summary>Recent</summary>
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
      {raising !== null && (
        <Dialog label="Give Full access" size="narrow" onClose={() => setRaising(null)}>
          <div className="device-add">
            <h2 className="dialog-title">Give {raising.name} Full access?</h2>
            <p className="banner warn small" role="note">
              {FULL_ACCESS_WARNING}
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn ghost" onClick={() => setRaising(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => {
                  changeScope(raising.id, "full")
                  setRaising(null)
                }}
              >
                Give Full access
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {adding && <AddDeviceDialog view={view} now={now} load={load} onTick={() => setNow(Date.now())} onClose={() => setAdding(false)} />}
    </>
  )
}

function AddDeviceDialog({ view, now, load, onTick, onClose }: { view: PhoneAccessView; now: number; load: () => Promise<PhoneAccessView | null>; onTick: () => void; onClose: () => void }) {
  const [scope, setScope] = useState<DeviceScope>("full")
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = useCallback(
    async (chosen: DeviceScope): Promise<void> => {
      setBusy(true)
      setError(null)
      const before = (await load())?.devices.map((device) => device.id) ?? []
      const result = await startPairing(chosen)
      if (result.ok) {
        // The view first, so it already holds this code when the countdown starts.
        await load()
        onTick()
        setPairing({ ...result.value, before })
      } else setError("Could not make a code. Try again.")
      setBusy(false)
    },
    [load, onTick],
  )
  const outcome = pairing === null ? null : pairingOutcome(pairing, view, now)
  useEffect(() => {
    if (outcome === "paired") onClose()
  }, [outcome, onClose])

  const close = (): void => {
    if (outcome === "open") void cancelPairing().then(() => load())
    onClose()
  }
  const pick = (chosen: DeviceScope): void => {
    if (busy || chosen === scope) return
    // A code for the other choice ends; the new one is only made when asked for, after its text is read.
    if (outcome === "open") void cancelPairing().then(() => load())
    setPairing(null)
    setScope(chosen)
  }
  return (
    <Dialog label="Add a device" size="wide" onClose={close}>
      <div className="device-add">
        <h2 className="dialog-title">Add a device</h2>
        <p className="muted">Pick what it reaches and make a code. Then scan it with the device's camera, or open the address there and type the code.</p>
        <span className="device-seg" role="group" aria-label="What it reaches">
          {SCOPES.map((option) => (
            <button key={option} type="button" aria-pressed={scope === option} disabled={busy} onClick={() => pick(option)}>
              {SCOPE_LABEL[option]}
            </button>
          ))}
        </span>
        <p className="muted small">{scopeText(scope)}</p>
        {scope === "full" && (
          <p className="banner warn small" role="note">
            {FULL_ACCESS_WARNING}
          </p>
        )}
        {pairing !== null && <CodeBox pairing={pairing} now={now} ended={outcome === "ended"} triesLeft={view.pairing?.triesLeft ?? null} />}
        {error !== null && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <span className="muted small device-only-here">New devices can only be added from this computer.</span>
          <button type="button" className={pairing === null ? "btn primary" : "btn"} disabled={busy} onClick={() => void start(scope)}>
            {pairing === null ? "Make a code" : "New code"}
          </button>
          <button type="button" className="btn ghost" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function CodeBox({ pairing, now, ended, triesLeft }: { pairing: Pairing; now: number; ended: boolean; triesLeft: number | null }) {
  const qr = pairing.pairUrl === null ? null : qrPath(pairing.pairUrl)
  return (
    <div className={`phone-pair-box${ended ? " ended" : ""}`}>
      {qr !== null && (
        <svg viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} width="150" height="150" role="img" aria-label="QR code with the pairing link" shapeRendering="crispEdges">
          <rect x="-2" y="-2" width={qr.size + 4} height={qr.size + 4} fill="#fff" />
          <path d={qr.d} fill="#000" />
        </svg>
      )}
      <div>
        <p className="muted small">Code</p>
        <p className="phone-code" aria-label="Pairing code">
          {codeForDisplay(pairing.code)}
        </p>
        {pairing.pairUrl !== null && (
          <>
            <p className="muted small">Open on the device</p>
            <p>
              <code>{pairAddress(pairing.pairUrl)}</code>
            </p>
          </>
        )}
        <p className="muted small">
          {ended ? "This code ended. Make a new one." : codeLeftText(pairing.expiresAt, now)}
          {!ended && triesLeft !== null ? `, ${triesLeft} tries` : ""}
        </p>
      </div>
    </div>
  )
}
