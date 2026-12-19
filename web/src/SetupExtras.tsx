import { useEffect, useState } from "react"
import { notificationPermission, readNotifyPref, requestNotifications, saveNotifyPref } from "./notify.js"
import { Fold, Option, Switch } from "./SetupParts.js"
import { extrasSummary } from "./setupSummary.js"
import type { SettingsState } from "./useSettings.js"
import { VoiceModelDownload } from "./VoiceModelDownload.js"
import { hasWebGpu, onPhone } from "./voiceEngine.js"
import { chooseModel } from "./voiceModel.js"
import { extraRows, notifyText, settingNow } from "./welcomeExtras.js"

// Offers the model download once voice is on. The page gets the policy the speech runtime needs when Setup closes
// (SetupDialog reloads it then).
function VoiceDownload() {
  const [gpu, setGpu] = useState(false)
  useEffect(() => {
    void hasWebGpu().then(setGpu)
  }, [])
  const model = chooseModel("auto", gpu, onPhone())
  return (
    <div className="setup-wide">
      <VoiceModelDownload modelId={model.manifestId} megabytes={model.megabytes} />
    </div>
  )
}

// All off until the owner turns one on.
export function SetupExtras({ settings }: { settings: SettingsState }) {
  const [open, setOpen] = useState(false)
  const [permission, setPermission] = useState(notificationPermission)
  const [pref, setPref] = useState(readNotifyPref)
  const voice = settingNow(settings.view, "voiceOn")
  const accounts = settingNow(settings.view, "multiAccounts")
  const busy = settings.saving !== null
  const notifyOn = pref && permission === "granted"
  const blocked = permission === "unsupported" || permission === "denied"

  const toggleNotify = async (): Promise<void> => {
    const next = notifyOn ? permission : await requestNotifications()
    const on = !notifyOn && next === "granted"
    setPermission(next)
    setPref(on)
    saveNotifyPref(on)
  }

  return (
    <Fold title="Extras" summary={extrasSummary({ voice: voice.value === true, notifications: notifyOn, accounts: accounts.value === true })} open={open} onOpen={setOpen}>
      {extraRows().map((row) =>
        row === "voice" ? (
          <Option key={row} label="Voice input">
            <Switch label="Voice input" on={voice.value === true} locked={voice.locked} busy={busy} onClick={() => void settings.save("voiceOn", voice.value !== true)} />
            <span className="muted small">Needs a one-time model download.</span>
            {voice.value === true && <VoiceDownload />}
          </Option>
        ) : row === "notifications" ? (
          <Option key={row} label="Notifications">
            <Switch label="Notifications" on={notifyOn} locked={blocked} busy={false} onClick={() => void toggleNotify()} />
            {blocked && <span className="muted small">{notifyText(permission, pref)}</span>}
          </Option>
        ) : (
          <Option key={row} label="Multiple accounts">
            <Switch label="Multiple accounts" on={accounts.value === true} locked={accounts.locked} busy={busy} onClick={() => void settings.save("multiAccounts", accounts.value !== true)} />
            <span className="muted small">Several logins per agent kind. Beta.</span>
          </Option>
        ),
      )}
    </Fold>
  )
}
