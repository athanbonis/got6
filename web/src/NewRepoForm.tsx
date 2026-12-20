import { useId } from "react"

interface NewRepoFormProps {
  // The name field while it is open; null when closed (only the "New repo" link shows).
  name: string | null
  onName: (name: string | null) => void
  onCreate: (name: string) => void
  busy: boolean
  disabled: boolean
  // Where the new repo goes, for the hint: "attached here" or "added to this list".
  where: string
}

// "New repo": git init and an empty first commit in Got6's repos folder. Shared by Repos and Extra repos.
export function NewRepoForm({ name, onName, onCreate, busy, disabled, where }: NewRepoFormProps) {
  const id = useId()
  if (name === null)
    return (
      <div className="space-panel-actions">
        <button type="button" className="link-button" disabled={disabled || busy} onClick={() => onName("")}>
          New repo
        </button>
      </div>
    )
  return (
    <form
      className="space-panel-actions"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && name.trim() !== "") onCreate(name.trim())
      }}
    >
      <label className="small" htmlFor={`${id}-new`}>
        New repo name
      </label>
      <input
        id={`${id}-new`}
        className="field"
        value={name}
        maxLength={80}
        placeholder="billing-api"
        disabled={disabled}
        readOnly={busy}
        spellCheck={false}
        autoFocus
        onChange={(event) => onName(event.target.value)}
      />
      <button type="submit" className="btn" disabled={disabled || busy || name.trim() === ""}>
        {busy ? "Working…" : "Create repo"}
      </button>
      <button type="button" className="btn" disabled={busy} onClick={() => onName(null)}>
        Cancel
      </button>
      <p className="muted small">An empty git repo in Got6's repos folder, with one empty first commit, {where}. Needs git.</p>
    </form>
  )
}
