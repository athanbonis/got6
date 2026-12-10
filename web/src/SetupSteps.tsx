import { useEffect, useRef, useState } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { checkDisplayName } from "../../src/shared/displayName.js"
import { CHECK_IDS, type CheckId, type HooksView } from "../../src/shared/firstRun.js"
import { saveDisplayName } from "./api.js"
import { Avatar } from "./Avatar.js"
import { avatarErrorText, setMyAvatar } from "./avatarApi.js"
import { AvatarPickerDialog } from "./AvatarPickerDialog.js"
import { copyText } from "./clipboard.js"
import { anyPending, checkRow, hooksText, type CheckState } from "./firstRun.js"
import { ModesPicker } from "./SettingsExtras.js"
import { applyHooks, fetchCheck, fetchHooks } from "./setupApi.js"
import type { SetupSettings } from "./SetupLookExtras.js"
import { leadPermissionCards, settingNow } from "./welcomeExtras.js"

// The lead's Ask or Auto mode, the same setting as Settings > Lead.
function LeadPermissionPicker({ value, disabled, save }: { value: unknown; disabled: boolean; save: SetupSettings["save"] }) {
  return (
    <div className="modes-wrap">
      <div className="name">How your lead works</div>
      <div className="desc">Change it any time in Settings, under Lead.</div>
      <div className="modes" role="group" aria-label="Lead permission mode">
        {leadPermissionCards(value).map((card) => (
          <button key={card.id} type="button" className="mode" aria-pressed={card.pressed} disabled={disabled} onClick={() => void save("leadPermissionMode", card.id)}>
            {card.name}
            <small>{card.blurb}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

// What every step gets: finish it (done) or skip it.
export interface StepProps {
  onDone: () => void
  onSkip: () => void
  // Null on the first step.
  onBack: (() => void) | null
}

export function BackButton({ onBack, disabled = false }: { onBack: (() => void) | null; disabled?: boolean }) {
  if (onBack === null) return null
  return (
    <button type="button" className="btn setup-back" disabled={disabled} onClick={onBack}>
      Back
    </button>
  )
}

function StepActions({ primary, onPrimary, onSkip, onBack, busy = false, skipLabel = "Skip" }: { primary: string; onPrimary: () => void; onSkip: () => void; onBack: (() => void) | null; busy?: boolean; skipLabel?: string }) {
  return (
    <div className="dialog-actions setup-actions">
      <BackButton onBack={onBack} disabled={busy} />
      <button type="button" className="btn send" disabled={busy} onClick={onPrimary}>
        {primary}
      </button>
      <button type="button" className="btn" disabled={busy} onClick={onSkip}>
        {skipLabel}
      </button>
    </div>
  )
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <span className="setup-command">
      <code>{command}</code>
      <button type="button" className="btn small" onClick={() => void copyText(command).then(setCopied)}>
        {copied === true ? "Copied" : copied === false ? "Copy failed" : "Copy"}
      </button>
    </span>
  )
}

const ALL_PENDING: Record<CheckId, CheckState> = { claude: "pending", gh: "pending", git: "pending", agy: "pending", codex: "pending" }

function CheckMark({ status }: { status: "pending" | "ok" | "missing" }) {
  if (status === "pending") return <span className="setup-spinner" aria-hidden="true" />
  return (
    <span className={`setup-mark ${status}`} aria-hidden="true">
      {status === "ok" ? "✓" : "✕"}
    </span>
  )
}

export function ChecksStep({ onDone, onSkip, onBack, onOpenGuide }: StepProps & { onOpenGuide: () => void }) {
  const [checks, setChecks] = useState<Record<CheckId, CheckState>>(ALL_PENDING)
  // A new "Check again" makes answers from the round before it stale.
  const round = useRef(0)
  const load = (): void => {
    const mine = ++round.current
    setChecks(ALL_PENDING)
    for (const id of CHECK_IDS) {
      void fetchCheck(id).then((check) => {
        if (round.current === mine) setChecks((current) => ({ ...current, [id]: check ?? "failed" }))
      })
    }
  }
  useEffect(load, [])
  return (
    <>
      <p className="muted small">What Got6 needs on this computer. Nothing here changes anything. A missing tool only turns its feature off.</p>
      <p className="small">
        <button type="button" className="link-button" onClick={onOpenGuide}>
          How Got6 works
        </button>
      </p>
      <ul className="setup-list" aria-live="polite">
        {CHECK_IDS.map((id) => {
          const state = checks[id]
          const row = checkRow(id, state)
          return (
            <li key={id} className="setup-row">
              <CheckMark status={row.status} />
              <div>
                <p className={row.status === "pending" ? "muted setup-line" : "setup-line"}>
                  <span className="visually-hidden">{row.status === "ok" ? "OK: " : row.status === "missing" ? "Missing: " : ""}</span>
                  {row.text}
                </p>
                {typeof state === "object" && state.fix !== null && <p className="muted small setup-line">{state.fix}</p>}
                {typeof state === "object" && state.command !== null && <CopyCommand command={state.command} />}
              </div>
            </li>
          )
        })}
      </ul>
      <div className="dialog-actions setup-actions">
        <BackButton onBack={onBack} />
        <button type="button" className="btn send" onClick={onDone}>
          Next
        </button>
        <button type="button" className="btn" onClick={load} disabled={anyPending(checks)}>
          Check again
        </button>
        <button type="button" className="btn" onClick={onSkip}>
          Skip
        </button>
      </div>
    </>
  )
}

// Older versions added hooks and a status line to the Claude Code settings; this lists them and removes them on a confirm.
export function HooksStep({ onDone, onSkip, onBack, initial = null }: StepProps & { initial?: { view: HooksView; manual: boolean } | null }) {
  const [found, setFound] = useState<{ view: HooksView; manual: boolean } | null>(initial)
  const [confirming, setConfirming] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (initial === null) void fetchHooks().then((next) => setFound(next ?? { view: { state: "unknown", items: [] }, manual: true }))
  }, [initial])

  const run = async (): Promise<void> => {
    setRunning(true)
    const applied = await applyHooks()
    setRunning(false)
    setConfirming(false)
    if (applied.ok) {
      setFound({ view: applied.view, manual: false })
      setResult({ ok: true, text: applied.lines.join(" ") })
    } else setResult({ ok: false, text: applied.detail })
  }

  const canRun = found !== null && !found.manual && found.view.state === "found"
  return (
    <>
      {found === null ? (
        <p className="muted small setup-waiting">
          <span className="setup-spinner" aria-hidden="true" />
          Reading your Claude Code settings…
        </p>
      ) : (
        <>
          <p className="setup-line">{hooksText(found.view.state)}</p>
          {found.view.items.length > 0 && (
            <ul className="small">
              {found.view.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {found?.manual === true && (
        <p className="small">
          To check by hand, run this in a terminal: <CopyCommand command="got6 setup" />
        </p>
      )}
      {result && (
        <p className={result.ok ? "small" : "inline-error small"} role={result.ok ? "status" : "alert"}>
          {result.text}
        </p>
      )}
      {confirming ? (
        <div className="dialog-actions setup-actions">
          <span className="small">This changes your Claude Code settings; a backup is made first. Go ahead?</span>
          <button type="button" className="btn send" disabled={running} onClick={() => void run()}>
            {running ? "Removing…" : "Yes, remove"}
          </button>
          <button type="button" className="btn" disabled={running} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : canRun ? (
        <div className="dialog-actions setup-actions">
          <BackButton onBack={onBack} />
          <button type="button" className="btn send" onClick={() => setConfirming(true)}>
            Remove them…
          </button>
          <button type="button" className="btn" onClick={onSkip}>
            Skip
          </button>
        </div>
      ) : (
        <StepActions primary="Next" onPrimary={found?.view.state === "clean" ? onDone : onSkip} onSkip={onSkip} onBack={onBack} busy={found === null} />
      )}
    </>
  )
}

export function YouStep({ me, onDone, onSkip, onBack, onChanged, settings }: StepProps & { me: { displayName: string; avatar: AvatarChoice | null }; onChanged: () => void; settings: SetupSettings }) {
  const [name, setName] = useState(me.displayName)
  const [avatar, setAvatar] = useState(me.avatar)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mode = settingNow(settings.view, "leadMode")
  const leadPermission = settingNow(settings.view, "leadPermissionMode")

  const save = async (): Promise<void> => {
    const trimmed = name.trim()
    if (trimmed !== "" && checkDisplayName(trimmed) === null) return setError("Use 1 to 40 visible characters, no line breaks.")
    setSaving(true)
    const result = await saveDisplayName(trimmed)
    setSaving(false)
    if (!result.ok) return setError("Could not save the name.")
    onChanged()
    onDone()
  }

  return (
    <>
      <p className="muted small">Your name starts as your computer's user name. Shown in chat; stays on this computer.</p>
      <div className="setup-you">
        <Avatar name={name.trim() || me.displayName} size="large" me avatar={avatar} />
        <input
          className="field"
          type="text"
          aria-label="Your name"
          value={name}
          readOnly={saving}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
          Choose avatar…
        </button>
      </div>
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
      <div className="setup-picks">
        <LeadPermissionPicker value={leadPermission.value} disabled={leadPermission.locked || settings.saving !== null} save={settings.save} />
        <ModesPicker value={mode.value} disabled={mode.locked || settings.saving !== null} save={settings.save} />
      </div>
      <StepActions primary={saving ? "Saving…" : "Next"} onPrimary={() => void save()} onSkip={onSkip} onBack={onBack} busy={saving} />
      {picking && (
        <AvatarPickerDialog
          name={name.trim() || me.displayName}
          me
          current={avatar}
          onPick={async (choice) => {
            const result = await setMyAvatar(choice)
            if (!result.ok) return avatarErrorText(me.displayName, result.error)
            setAvatar(choice)
            onChanged()
            return null
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
