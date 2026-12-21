import { useState } from "react"
import { applyPaste, checkCustomTheme, fixHint, MAX_CUSTOM_THEMES, MAX_THEME_NAME, type CustomTheme } from "../../src/shared/customThemes.js"
import type { SettingId, SettingValue } from "../../src/shared/got6Settings.js"
import { ALL_THEMES, COLOUR_KEYS, contrastChecks, themeVars, type ThemeTokens } from "../../src/shared/themes.js"
import { deleteTheme, keepTheme, saveNewTheme, updateTheme, useCustomThemes } from "./customThemesStore.js"

type Save = (id: SettingId, value: SettingValue) => Promise<void>

function Preview({ tokens }: { tokens: ThemeTokens }) {
  return (
    <div className="tm-preview" style={themeVars(tokens)} aria-label="Preview">
      <div className="tm-side">
        <b>Projects</b>
        <span className="tm-active">Got6</span>
        <span>Docs</span>
      </div>
      <div className="tm-main">
        <div className="tm-msg">An agent said something, with a <a href="#preview" onClick={(event) => event.preventDefault()}>link</a>.</div>
        <div className="tm-msg tm-me">A message from you.</div>
        <div className="tm-row">
          <span className="tm-btn tm-accent">Send</span>
          <span className="tm-btn tm-needs">Needs you</span>
          <span className="tm-ok">Working</span>
          <span className="tm-warn">Careful</span>
          <span className="tm-danger">Error</span>
        </div>
        <div className="tm-muted">Muted text, like a timestamp.</div>
      </div>
    </div>
  )
}

function Checks({ tokens }: { tokens: ThemeTokens }) {
  return (
    <ul className="tm-checks" aria-label="Contrast checks">
      {contrastChecks(tokens).map((check) => (
        <li key={check.pair} className={check.pass ? "pass" : "fail"}>
          <b>{check.pass ? "Pass" : "Fail"}</b> {check.pair}, {check.ratio.toFixed(1)}:1
          {!check.pass && <small> {fixHint(tokens, check)}</small>}
        </li>
      ))}
    </ul>
  )
}

export function ThemeMaker({ current, disabled, save }: { current: SettingValue; disabled: boolean; save: Save }) {
  const { themes } = useCustomThemes()
  const [tokens, setTokens] = useState<ThemeTokens>(ALL_THEMES[0]?.tokens ?? emptyTokens())
  const [name, setName] = useState("")
  const [editing, setEditing] = useState<string | null>(null)
  const [paste, setPaste] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)

  const checked = checkCustomTheme({ name, tokens })
  const full = editing === null && themes.length >= MAX_CUSTOM_THEMES
  const canSave = checked.ok && !busy && !full

  const startFrom = (id: string): void => {
    const base = ALL_THEMES.find((theme) => theme.id === id) ?? themes.find((theme) => theme.id === id)
    if (!base) return
    setTokens({ ...base.tokens })
    setName("name" in base ? `My ${base.name}` : "")
    setEditing(null)
    setNote("")
  }
  const open = (theme: CustomTheme): void => {
    setTokens({ ...theme.tokens })
    setName(theme.name)
    setEditing(theme.id)
    setNote("")
  }
  const onPaste = (): void => {
    const done = applyPaste(tokens, paste)
    setNote(done.set.length === 0 ? "No hex colours found." : `Set ${done.set.join(", ")}.`)
    setTokens(done.tokens)
  }
  const run = async (action: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string): Promise<void> => {
    setBusy(true)
    const result = await action()
    setBusy(false)
    setNote(result.ok ? done : result.message)
  }
  const onSave = (): Promise<void> =>
    run(async () => {
      const result = editing === null ? await saveNewTheme({ name, tokens }) : await updateTheme(editing, { name, tokens })
      if (result.ok) setEditing(result.theme.id)
      return result
    }, "Saved.")
  const rename = (theme: CustomTheme): Promise<void> => {
    const next = window.prompt("New name", theme.name)
    if (next === null) return Promise.resolve()
    return run(() => updateTheme(theme.id, { name: next }), "Renamed.")
  }
  const remove = (theme: CustomTheme): Promise<void> => {
    if (!window.confirm(`Delete the theme "${theme.name}"?`)) return Promise.resolve()
    if (editing === theme.id) setEditing(null)
    return run(() => deleteTheme(theme.id), "Deleted.")
  }

  return (
    <div className="theme-maker" id="settings-theme-maker">
      <div className="name">Make your own</div>
      <div className="desc">Start from a theme, paste colours or change each one. Save is on when every pair passes the readability check.</div>
      <div className="tm-top">
        <label>
          Start from{" "}
          <select defaultValue="" onChange={(event) => startFrom(event.target.value)}>
            <option value="" disabled>
              Pick a theme
            </option>
            {ALL_THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name}
              </option>
            ))}
            {themes.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.name} (yours)
              </option>
            ))}
          </select>
        </label>
        <label>
          Name <input type="text" value={name} maxLength={MAX_THEME_NAME} onChange={(event) => setName(event.target.value)} />
        </label>
      </div>
      <div className="tm-paste">
        <textarea value={paste} rows={3} placeholder="Paste colours: #101010, #eee ... or a CSS or JSON snippet" aria-label="Paste colours" onChange={(event) => setPaste(event.target.value)} />
        <button type="button" disabled={paste.trim() === ""} onClick={onPaste}>
          Use pasted colours
        </button>
      </div>
      <div className="tm-colours">
        {COLOUR_KEYS.map((key) => (
          <label key={key}>
            <input type="color" value={tokens[key]} onChange={(event) => setTokens({ ...tokens, [key]: event.target.value })} /> {key}
          </label>
        ))}
        <label>
          scheme{" "}
          <select value={tokens.scheme} onChange={(event) => setTokens({ ...tokens, scheme: event.target.value === "light" ? "light" : "dark" })}>
            <option value="dark">dark</option>
            <option value="light">light</option>
          </select>
        </label>
        <label>
          font{" "}
          <select value={tokens.font} onChange={(event) => setTokens({ ...tokens, font: event.target.value === "serif" ? "serif" : "ui" })}>
            <option value="ui">ui</option>
            <option value="serif">serif</option>
          </select>
        </label>
        <label>
          radius <input type="number" min={0} max={24} value={tokens.radius} onChange={(event) => setTokens({ ...tokens, radius: Math.min(24, Math.max(0, Math.round(Number(event.target.value)) || 0)) })} />
        </label>
      </div>
      <Preview tokens={tokens} />
      <Checks tokens={tokens} />
      <div className="tm-actions">
        <button type="button" disabled={!canSave} onClick={() => void onSave()}>
          {editing === null ? "Save as new" : "Save changes"}
        </button>
        {editing !== null && (
          <button type="button" onClick={() => setEditing(null)}>
            Save as a copy instead
          </button>
        )}
        <span className="tm-note" role="status">
          {full ? `You have ${MAX_CUSTOM_THEMES} themes. Delete one first.` : note || (checked.ok ? "" : checked.error)}
        </span>
      </div>
      {themes.length > 0 && (
        <>
          <div className="desc">Yours</div>
          <ul className="tm-yours">
            {themes.map((theme) => (
              <li key={theme.id}>
                <span className="theme-chips" aria-hidden="true">
                  {[theme.tokens.bg, theme.tokens.panel, theme.tokens.text, theme.tokens.accent].map((colour) => (
                    <i key={colour} style={{ background: colour }} />
                  ))}
                </span>
                <b>{theme.name}</b>
                {theme.draft && <span className="tag">Draft from your lead</span>}
                {current === theme.id && <span className="tag">In use</span>}
                <button type="button" onClick={() => open(theme)}>
                  Preview
                </button>
                <button type="button" disabled={disabled} onClick={() => void save("theme", theme.id)}>
                  Apply
                </button>
                {theme.draft && (
                  <button type="button" disabled={busy} onClick={() => void run(() => keepTheme(theme.id), "Kept.")}>
                    Keep
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => void rename(theme)}>
                  Rename
                </button>
                <button type="button" disabled={busy} onClick={() => void remove(theme)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function emptyTokens(): ThemeTokens {
  return { scheme: "dark", radius: 8, font: "ui", bg: "#101010", side: "#181818", panel: "#202020", surface2: "#2a2a2a", border: "#3a3a3a", text: "#f0f0f0", muted: "#b0b0b0", accent: "#8ab4f8", accentInk: "#101010", link: "#8ab4f8", needs: "#f2b84b", needsInk: "#101010", success: "#7bd88f", warn: "#f2b84b", danger: "#ff8a80" }
}
