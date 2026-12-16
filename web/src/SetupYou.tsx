import { useEffect, useId, useRef, useState } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { GALLERY } from "../../src/shared/galleryThemes.js"
import { THEMES } from "../../src/shared/themes.js"
import { Avatar } from "./Avatar.js"
import { avatarErrorText, setMyAvatar } from "./avatarApi.js"
import { AvatarPickerDialog } from "./AvatarPickerDialog.js"
import { customThemeById, loadCustomThemes, useCustomThemes } from "./customThemesStore.js"
import { modeCards, pickMode } from "./leadModeView.js"
import { Choices, Fold, Option, Switch } from "./SetupParts.js"
import { FIRST_THEMES, lookSummary } from "./setupSummary.js"
import type { SettingsState } from "./useSettings.js"
import { leadPermissionCards, settingNow } from "./welcomeExtras.js"

interface SetupYouProps {
  me: { displayName: string; avatar: AvatarChoice | null }
  name: string
  error: string | null
  onName: (name: string) => void
  open: boolean
  onOpen: (open: boolean) => void
  // Goes up when the footer found a problem with the name: the field takes focus.
  focusName: number
  picking: boolean
  onPicking: (picking: boolean) => void
  onChanged: () => void
  settings: SettingsState
}

function ThemeChoices({ settings }: { settings: SettingsState }) {
  const custom = useCustomThemes()
  const theme = settingNow(settings.view, "theme")
  const isFirst = FIRST_THEMES.some((first) => first.id === theme.value)
  const [more, setMore] = useState(false)
  // A chosen theme is never hidden.
  const open = more || !isFirst
  useEffect(() => {
    if (!custom.loaded) void loadCustomThemes()
  }, [custom.loaded])
  const rest = [...THEMES, ...GALLERY, ...custom.themes].filter((other) => !FIRST_THEMES.some((first) => first.id === other.id))
  const shown = open ? [...FIRST_THEMES, ...rest] : FIRST_THEMES
  return (
    <Choices label="Theme" choices={shown.map(({ id, name }) => ({ id, name, pressed: id === theme.value }))} locked={theme.locked} busy={settings.saving !== null} onPick={(id) => void settings.save("theme", id)}>
      {isFirst && (
        <button type="button" className="setup-choice" aria-expanded={open} onClick={() => setMore(!more)}>
          {open ? "Fewer" : "More…"}
        </button>
      )}
    </Choices>
  )
}

// Name and avatar, the lead's permission and character, theme and chime. Each choice saves at once; the name saves with
// the main button.
export function SetupYou({ me, name, error, onName, open, onOpen, focusName, picking, onPicking, onChanged, settings }: SetupYouProps) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [avatar, setAvatar] = useState(me.avatar)
  useEffect(() => {
    if (focusName > 0) field.current?.focus()
  }, [focusName])
  const permission = settingNow(settings.view, "leadPermissionMode")
  const mode = settingNow(settings.view, "leadMode")
  const chime = settingNow(settings.view, "leadSound")
  const busy = settings.saving !== null
  const permissions = leadPermissionCards(permission.value)
  const modes = modeCards(mode.value)
  const picked = modes.find((card) => card.pressed)
  return (
    <>
      <Fold title="You and your look" summary={lookSummary({ name, permission: permission.value, mode: mode.value, theme: settingNow(settings.view, "theme").value, custom: customThemeById })} open={open} onOpen={onOpen}>
        <Option label="Your name" htmlFor={`${id}-name`}>
          <Avatar name={name.trim() || me.displayName} size="small" me avatar={avatar} />
          <input ref={field} id={`${id}-name`} className="field setup-name" type="text" value={name} aria-invalid={error !== null} aria-describedby={error === null ? undefined : `${id}-error`} onChange={(event) => onName(event.target.value)} />
          <button type="button" className="btn" aria-haspopup="dialog" onClick={() => onPicking(true)}>
            Choose avatar…
          </button>
          {error !== null && (
            <p className="inline-error setup-wide" id={`${id}-error`} role="alert">
              {error}
            </p>
          )}
        </Option>
        <Option label="Lead">
          <Choices label="Lead" choices={permissions} locked={permission.locked} busy={busy} onPick={(value) => void settings.save("leadPermissionMode", value)} />
          <p className="muted small setup-wide">{permissions.find((card) => card.pressed)?.blurb}</p>
        </Option>
        <Option label="Character">
          <Choices label="Character" choices={modes} locked={mode.locked} busy={busy} onPick={(value) => void pickMode(settings.save, value)} />
          <p className="muted small setup-wide">
            {picked?.blurb}
            {picked?.beta === true && " Beta."}
          </p>
        </Option>
        <Option label="Theme">
          <ThemeChoices settings={settings} />
        </Option>
        <Option label="Chime">
          <Switch label="Chime" on={chime.value === true} locked={chime.locked} busy={busy} onClick={() => void settings.save("leadSound", chime.value !== true)} />
          <span className="muted small">When the lead writes and Got6 is in the background.</span>
        </Option>
      </Fold>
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
          onClose={() => onPicking(false)}
        />
      )}
    </>
  )
}
