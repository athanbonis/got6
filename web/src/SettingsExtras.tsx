import { LOGO_CREDITS } from "../../src/shared/logoCredits.js"
import { useState } from "react"
import type { SettingId, SettingValue } from "../../src/shared/got6Settings.js"
import { GALLERY } from "../../src/shared/galleryThemes.js"
import { CREDITS, THEMES, type ThemeDef } from "../../src/shared/themes.js"
import { modeCards, modeSample, pickMode, type SaveSetting } from "./leadModeView.js"
import { ModeIcon } from "./SettingsIcons.js"
import { themeGroups } from "./themeGroups.js"

// The lead's character mode: saved when picked; the sample previews the saved one.
export function ModesPicker({ value, disabled, save }: { value: SettingValue; disabled: boolean; save: SaveSetting }) {
  return (
    <div className="modes-wrap" id="settings-row-leadMode">
      <div className="name">Character mode</div>
      <div className="desc">Pick how your lead sounds. Tone only: facts and rules stay the same. Applies from the lead's next session; a running lead is told.</div>
      <div className="modes">
        {modeCards(value).map((mode) => (
          <button key={mode.id} type="button" className="mode" aria-pressed={mode.pressed} disabled={disabled} onClick={() => void pickMode(save, mode.id)}>
            <ModeIcon id={mode.id} /> {mode.name}
            {mode.beta && <span className="tag beta">Beta</span>}
            <small>{mode.blurb}</small>
          </button>
        ))}
      </div>
      <div className="bubble">
        <div className="who">Lead, sample</div>
        <div>{modeSample(value)}</div>
      </div>
    </div>
  )
}

function ThemeCards({ themes, value, disabled, save }: { themes: readonly ThemeDef[]; value: SettingValue; disabled: boolean; save: (id: SettingId, value: SettingValue) => Promise<void> }) {
  return (
    <div className="theme-cards" role="group" aria-label="Themes">
      {themes.map((theme) => (
        <button key={theme.id} type="button" className="theme-card" aria-pressed={value === theme.id} disabled={disabled} onClick={() => void save("theme", theme.id)}>
          <span className="theme-chips" aria-hidden="true">
            {[theme.tokens.bg, theme.tokens.panel, theme.tokens.text, theme.tokens.accent].map((colour) => (
              <i key={colour} style={{ background: colour }} />
            ))}
          </span>
          {theme.name}
        </button>
      ))}
    </div>
  )
}

// collapse: the gallery sits under a "More themes (N)" toggle (the welcome flow); Settings shows both lists.
export function ThemePicker({ value, disabled, save, collapse = false }: { value: SettingValue; disabled: boolean; save: (id: SettingId, value: SettingValue) => Promise<void>; collapse?: boolean }) {
  const groups = themeGroups(THEMES, GALLERY, typeof value === "string" ? value : "")
  const [open, setOpen] = useState(groups.openAtStart)
  const gallery = <ThemeCards themes={groups.gallery} value={value} disabled={disabled} save={save} />
  return (
    <>
      <div className="desc">Built in</div>
      <ThemeCards themes={groups.builtIn} value={value} disabled={disabled} save={save} />
      {collapse ? (
        <>
          <button type="button" className="btn small theme-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Fewer themes" : groups.moreLabel}
          </button>
          {open && gallery}
        </>
      ) : (
        <>
          <div className="desc">Gallery</div>
          {gallery}
        </>
      )}
    </>
  )
}

function Licences() {
  return (
    <div className="licences" id="settings-licences">
      <div className="name">Licences</div>
      <ul>
        {[...CREDITS, ...LOGO_CREDITS].map((credit) => (
          <li key={credit.key} className="desc">
            {credit.text}
          </li>
        ))}
      </ul>
    </div>
  )
}

// Read only, so every device sees it. version: null from an older server.
export function AboutSection({ version }: { version: string | null }) {
  return (
    <>
      <div className="card">
        <div className="row" id="settings-row-about">
          <div>
            <span className="name">Got6 version</span>
          </div>
          <div className="ctl">
            <span className="fact-val">{version ?? "Not known"}</span>
          </div>
        </div>
      </div>
      <Licences />
    </>
  )
}
