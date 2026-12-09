import { useEffect, useId, useState } from "react"
import type { BuiltInExtension, ExtensionSummary, ExtensionsView, InstalledExtension } from "../../src/shared/extensions.js"
import { Dialog } from "./Dialog.js"
import { ExtensionSetup } from "./ExtensionSetup.js"
import { actionText, commandLine, extensionErrorText, extensionStateText, programText, setupText } from "./extensions.js"
import { fetchExtensions, installExtension, previewExtension, removeExtension, saveExtensionSettings, setBuiltInOn, setExtensionOn, setExtensionsEnabled } from "./extensionsApi.js"

interface ExtensionsDialogProps {
  // After anything changed, so Lead reloads its panels.
  onChanged: () => void
  onClose: () => void
}

type Preview = { summary: ExtensionSummary; hash: string }

// The confirm screen: everything it runs and needs, before anything runs.
function Confirm({ preview, busy, onInstall, onCancel }: { preview: Preview; busy: boolean; onInstall: () => void; onCancel: () => void }) {
  const { summary } = preview
  return (
    <div className="ext-confirm">
      <h3>
        {summary.name} <span className="muted small">{summary.version} · local folder</span>
      </h3>
      {summary.description !== "" && <p>{summary.description}</p>}
      <p className="muted small">{summary.folder}</p>
      <h4>What it runs</h4>
      <ul className="ext-commands">
        {summary.commands.map((command) => (
          <li key={command.id}>
            <span className="muted small">{command.id}</span> <code>{commandLine(command.argv)}</code>
          </li>
        ))}
      </ul>
      <p className="muted small">In the extension folder, without a shell. "node" is Got6's own Node.</p>
      <h4>On Lead</h4>
      {summary.panels.length === 0 ? (
        <p className="muted small">No panels.</p>
      ) : (
        <ul>
          {summary.panels.map((panel) => (
            <li key={panel.id}>
              {panel.title} <span className="muted small">runs {panel.command} at most every {panel.refreshSeconds} s while Lead is open{panel.reads !== undefined && `, and gets the last reply of the agent its ${panel.reads} action started`}</span>
            </li>
          ))}
        </ul>
      )}
      <h4>Actions</h4>
      {summary.actions.length === 0 ? (
        <p className="muted small">No actions.</p>
      ) : (
        <>
          <ul>
            {summary.actions.map((action) => (
              <li key={action.id}>
                {action.label} <span className="muted small">{actionText(action)}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">Only when you click. The folder must be a git checkout inside ~/Got6 or a folder you set below. Any other start option is refused.</p>
          <p className="small">Start options it may pass:</p>
          <ul>
            {summary.startOptions.map((option) => (
              <li key={option.kind} className="small">
                {option.kind}: <code>{option.text}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      {summary.setup !== null && (
        <>
          <h4>Setup</h4>
          <p>
            {summary.setup.label} <span className="muted small">{setupText(summary.setup)}</span>
          </p>
        </>
      )}
      {summary.settings.length > 0 && (
        <>
          <h4>Settings</h4>
          <ul>
            {summary.settings.map((setting) => (
              <li key={setting.id}>
                {setting.label} <span className="muted small">{setting.type}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {summary.unused.length > 0 && <p className="muted small">Not used by this Got6 yet: {summary.unused.join(", ")}.</p>}
      <h4>Needs</h4>
      {summary.programs.length === 0 ? (
        <p className="muted small">No other programs.</p>
      ) : (
        <ul>
          {summary.programs.map((check) => (
            <li key={check.name} className={check.state === "found" ? undefined : "inline-error"}>
              {programText(check)}
            </li>
          ))}
        </ul>
      )}
      <p className="small">It runs as you, with your files, network and sign-ins. Got6 cannot check what it does. Install only what you trust.</p>
      <p className="muted small">Got6 runs the code in this folder as it is; only extension.json is checked for changes.</p>
      <div className="dialog-actions">
        <button type="button" className="btn" disabled={busy} onClick={onInstall}>
          Yes, install
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

// The owner's values for what the extension declares; folder ones are also where its actions may prepare folders.
function Settings({ extension, busy, onSave }: { extension: InstalledExtension; busy: boolean; onSave: (values: Record<string, string>) => void }) {
  const id = useId()
  const [values, setValues] = useState<Record<string, string>>(extension.values)
  const settings = extension.summary?.settings ?? []
  if (settings.length === 0) return null
  return (
    <form
      className="manage-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(values)
      }}
    >
      {settings.map((setting) => (
        <div key={setting.id}>
          <label htmlFor={`${id}-${setting.id}`}>{setting.label}</label>
          <input id={`${id}-${setting.id}`} className="field" value={values[setting.id] ?? ""} placeholder={setting.type === "folder" ? "Full path" : ""} autoComplete="off" spellCheck={false} onChange={(event) => setValues({ ...values, [setting.id]: event.target.value })} />
        </div>
      ))}
      <div className="dialog-actions">
        <button type="submit" className="btn small" disabled={busy}>
          Save settings
        </button>
      </div>
    </form>
  )
}

function Installed({ extension, busy, onToggle, onCheck, onRemove, onSave, onSetUp }: { extension: InstalledExtension; busy: boolean; onToggle: () => void; onCheck: () => void; onRemove: (data: "keep" | "delete") => void; onSave: (values: Record<string, string>) => void; onSetUp: () => void }) {
  const [asking, setAsking] = useState(false)
  const note = extensionStateText(extension.state)
  const missing = extension.summary?.programs.filter((check) => check.state !== "found") ?? []
  const setup = extension.state === "ready" && extension.on ? (extension.summary?.setup ?? null) : null
  return (
    <li className="ext-item">
      <div>
        <b>{extension.name}</b> {extension.summary && <span className="muted small">{extension.summary.version}</span>} {!extension.on && <span className="muted small">· off</span>}
      </div>
      <div className="muted small truncate">{extension.folder}</div>
      {note !== null && <p className="inline-error small">{note}</p>}
      {missing.map((check) => (
        <p key={check.name} className="inline-error small">
          {programText(check)}
        </p>
      ))}
      {setup !== null && <ExtensionSetup name={extension.name} label={setup.label} onDone={onSetUp} />}
      {extension.state === "ready" && <Settings key={JSON.stringify(extension.values)} extension={extension} busy={busy} onSave={onSave} />}
      <div className="dialog-actions">
        {extension.state === "ready" ? (
          <button type="button" className="btn small" disabled={busy} onClick={onToggle}>
            {extension.on ? "Turn off" : "Turn on"}
          </button>
        ) : (
          <button type="button" className="btn small" disabled={busy} onClick={onCheck}>
            Check again
          </button>
        )}
        {!asking ? (
          <button type="button" className="btn small danger" disabled={busy} onClick={() => setAsking(true)}>
            Remove
          </button>
        ) : (
          <>
            <span className="small">Also delete its saved data?</span>
            <button type="button" className="btn small" disabled={busy} onClick={() => onRemove("keep")}>
              Remove, keep data
            </button>
            <button type="button" className="btn small danger" disabled={busy} onClick={() => onRemove("delete")}>
              Remove and delete data
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </>
        )}
      </div>
    </li>
  )
}

// One that ships with Got6: shown as built in, with one switch.
function BuiltIn({ item, busy, onToggle }: { item: BuiltInExtension; busy: boolean; onToggle: () => void }) {
  const id = useId()
  return (
    <li className="ext-item">
      <div>
        <b id={id}>{item.name}</b> <span className="muted small">{item.version} · built in</span>
      </div>
      <div className="muted small">{item.description}</div>
      {item.missing.length > 0 && <p className="inline-error small">Needs {item.missing.join(", ")}, which was not found.</p>}
      <button type="button" role="switch" className="switch" aria-checked={item.on} aria-labelledby={id} disabled={busy} onClick={onToggle}>
        {item.on ? "On" : "Off"}
      </button>
    </li>
  )
}

// Extensions (beta): the switch, what is installed, and adding a local folder through the confirm screen.
export function ExtensionsDialog({ onChanged, onClose }: ExtensionsDialogProps) {
  const id = useId()
  const [view, setView] = useState<ExtensionsView | null>(null)
  const [folder, setFolder] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (): Promise<void> => {
    const result = await fetchExtensions()
    if (result.ok) setView(result.view)
    else setError(extensionErrorText(result))
  }
  useEffect(() => {
    void load()
  }, [])

  const run = async (action: () => Promise<string | null>, changed = true): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const failed = await action()
    setBusy(false)
    if (failed !== null) return setError(failed)
    await load()
    if (changed) onChanged()
  }

  const check = (path: string): Promise<void> =>
    run(async () => {
      setFolder(path)
      const result = await previewExtension(path.trim())
      if (!result.ok) return extensionErrorText(result)
      setPreview({ summary: result.summary, hash: result.hash })
      return null
    }, false)

  const install = (): Promise<void> =>
    run(async () => {
      if (preview === null) return null
      const result = await installExtension(preview.summary.folder, preview.hash)
      if (!result.ok) return extensionErrorText(result)
      setPreview(null)
      setFolder("")
      return null
    })

  const enabled = view?.enabled ?? false
  return (
    <Dialog label="Extensions (beta)" size="large" onClose={() => !busy && onClose()}>
      <h2 className="dialog-title">Extensions (beta)</h2>
      <div className="theme-picker">
        <span id={`${id}-on`} className="muted small">
          Add panels and actions to Lead from a local folder. Off: nothing runs.
        </span>
        <button type="button" role="switch" className="switch" aria-checked={enabled} aria-labelledby={`${id}-on`} disabled={view === null || busy} onClick={() => void run(async () => {
          const result = await setExtensionsEnabled(!enabled)
          setPreview(null)
          return result.ok ? null : extensionErrorText(result)
        })}>
          {enabled ? "On" : "Off"}
        </button>
      </div>
      {enabled && view !== null && preview === null && (
        <>
          {view.builtIn.length > 0 && (
            <ul className="ext-list">
              {view.builtIn.map((item) => (
                <BuiltIn
                  key={item.name}
                  item={item}
                  busy={busy}
                  onToggle={() => void run(async () => {
                    const result = await setBuiltInOn(item.name, !item.on)
                    return result.ok ? null : extensionErrorText(result)
                  })}
                />
              ))}
            </ul>
          )}
          {view.extensions.length === 0 ? (
            <p className="muted small">None added from a folder.</p>
          ) : (
            <ul className="ext-list">
              {view.extensions.map((extension) => (
                <Installed
                  key={extension.name}
                  extension={extension}
                  busy={busy}
                  onToggle={() => void run(async () => {
                    const result = await setExtensionOn(extension.name, !extension.on)
                    return result.ok ? null : extensionErrorText(result)
                  })}
                  onCheck={() => void check(extension.folder)}
                  onRemove={(data) => void run(async () => {
                    const result = await removeExtension(extension.name, data)
                    return result.ok ? null : extensionErrorText(result)
                  })}
                  onSave={(values) => void run(async () => {
                    const result = await saveExtensionSettings(extension.name, values)
                    return result.ok ? null : extensionErrorText(result)
                  })}
                  onSetUp={() => {
                    void load()
                    onChanged()
                  }}
                />
              ))}
            </ul>
          )}
          <form
            className="manage-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (folder.trim() !== "") void check(folder)
            }}
          >
            <label htmlFor={`${id}-folder`}>Add from a folder</label>
            <input id={`${id}-folder`} className="field" value={folder} placeholder="Full path to a folder with extension.json" autoComplete="off" spellCheck={false} onChange={(event) => setFolder(event.target.value)} />
            <div className="dialog-actions">
              <button type="submit" className="btn" disabled={busy || folder.trim() === ""}>
                Check
              </button>
            </div>
          </form>
        </>
      )}
      {enabled && preview !== null && <Confirm preview={preview} busy={busy} onInstall={() => void install()} onCancel={() => setPreview(null)} />}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {preview === null && (
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
      )}
    </Dialog>
  )
}
