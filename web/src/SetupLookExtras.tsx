import { useEffect, useState, type ReactNode } from "react"
import type { SettingId, SettingsView, SettingValue } from "../../src/shared/got6Settings.js"
import { notificationPermission, readNotifyPref, requestNotifications, saveNotifyPref } from "./notify.js"
import { ThemePicker } from "./SettingsExtras.js"
import { BackButton, type StepProps } from "./SetupSteps.js"
import { VoiceModelDownload } from "./VoiceModelDownload.js"
import { downloadNote } from "./voiceDownload.js"
import { hasWebGpu } from "./voiceEngine.js"
import { chooseModel } from "./voiceModel.js"
import { extraRows, notifyText, settingNow } from "./welcomeExtras.js"

export interface SetupSettings {
  view: SettingsView | null
  saving: SettingId | null
  save: (id: SettingId, value: SettingValue) => Promise<void>
}

function Actions({ onDone, onSkip, onBack }: StepProps) {
  return (
    <div className="dialog-actions setup-actions">
      <BackButton onBack={onBack} />
      <button type="button" className="btn send" onClick={onDone}>
        Next
      </button>
      <button type="button" className="btn" onClick={onSkip}>
        Skip
      </button>
    </div>
  )
}

function Row({ name, note, beta = false, children }: { name: string; note: string; beta?: boolean; children: ReactNode }) {
  return (
    <div className="setup-row setup-toggle">
      <div>
        <p className="setup-line">
          {name}
          {beta && <> <span className="tag beta">Beta</span></>}
        </p>
        <p className="muted small setup-line">{note}</p>
      </div>
      {children}
    </div>
  )
}

function Switch({ label, on, disabled, onClick }: { label: string; on: boolean; disabled: boolean; onClick: () => void }) {
  return <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick} />
}

export function LookStep({ settings, ...actions }: StepProps & { settings: SetupSettings }) {
  const theme = settingNow(settings.view, "theme")
  const chime = settingNow(settings.view, "leadSound")
  const busy = settings.saving !== null
  return (
    <>
      <p className="muted small">Pick a theme: it applies right away, so you see it behind this window. You can change it any time.</p>
      <div className="setup-picks">
        <ThemePicker value={theme.value} disabled={theme.locked || busy} save={settings.save} collapse />
      </div>
      <Row name="Chime" note="Short sound when the lead writes and Got6 is in the background.">
        <Switch label="Chime" on={chime.value === true} disabled={chime.locked || busy} onClick={() => void settings.save("leadSound", chime.value !== true)} />
      </Row>
      <Actions {...actions} />
    </>
  )
}

// Voice input: off by default. On saves the setting and offers the model download. The page gets the policy the speech
// runtime needs when setup closes (SetupDialog reloads it then).
function VoiceRow({ settings }: { settings: SetupSettings }) {
  const voice = settingNow(settings.view, "voiceOn")
  const [gpu, setGpu] = useState(false)
  useEffect(() => {
    void hasWebGpu().then(setGpu)
  }, [])
  const on = voice.value === true
  const model = chooseModel("auto", gpu)
  return (
    <>
      <Row name="Voice input" note={`Talk instead of typing. ${downloadNote(model.megabytes)}`}>
        <Switch label="Voice input" on={on} disabled={voice.locked || settings.saving !== null} onClick={() => void settings.save("voiceOn", !on)} />
      </Row>
      {on && <VoiceModelDownload modelId={model.manifestId} megabytes={model.megabytes} />}
    </>
  )
}

export function ExtrasStep({ settings, ...actions }: StepProps & { settings: SetupSettings }) {
  const [permission, setPermission] = useState(notificationPermission)
  const [pref, setPref] = useState(readNotifyPref)
  const accounts = settingNow(settings.view, "multiAccounts")
  const busy = settings.saving !== null
  const notifyOn = pref && permission === "granted"

  const toggleNotify = async (): Promise<void> => {
    if (notifyOn) {
      setPref(false)
      saveNotifyPref(false)
      return
    }
    const next = await requestNotifications()
    setPermission(next)
    setPref(next === "granted")
    saveNotifyPref(next === "granted")
  }

  return (
    <>
      <p className="muted small">All optional. Each one can wait.</p>
      {extraRows().map((row) =>
        row === "voice" ? (
          <VoiceRow key={row} settings={settings} />
        ) : row === "notifications" ? (
          <Row key={row} name="Notifications" note={notifyText(permission, pref)}>
            <Switch label="Notifications" on={notifyOn} disabled={permission === "unsupported" || permission === "denied"} onClick={() => void toggleNotify()} />
          </Row>
        ) : row === "accounts" ? (
          <Row key={row} name="Multiple accounts" note="Several logins per agent kind. Off: one account per kind." beta>
            <Switch label="Multiple accounts" on={accounts.value === true} disabled={accounts.locked || busy} onClick={() => void settings.save("multiAccounts", accounts.value !== true)} />
          </Row>
        ) : null,
      )}
      <Actions {...actions} />
    </>
  )
}
