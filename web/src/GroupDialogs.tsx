import { useState, type FormEvent } from "react"
import { checkEmoji } from "../../src/shared/emoji.js"
import { checkGroupName, type SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Space } from "../../src/shared/types.js"
import { Dialog } from "./Dialog.js"
import { EmojiPicker } from "./EmojiPicker.js"
import { createGroup, deleteGroup, moveSpaceToGroup, setSpaceEmoji, updateGroup, type GroupResult } from "./groupApi.js"
import { deleteGroupText, groupErrorText, groupNameCount, groupOf } from "./spaceGroups.js"
import type { GroupDialog } from "./useSpaceGroups.js"

interface GroupDialogsProps {
  dialog: GroupDialog | null
  groups: SpaceGroup[]
  busy: boolean
  onBusy: (busy: boolean) => void
  onDone: () => void
  onClose: () => void
}

// Runs one change; null when it went through, else the text to show.
function useSubmit(busy: boolean, onBusy: (busy: boolean) => void, onDone: () => void) {
  const [error, setError] = useState<string | null>(null)
  const submit = async (change: () => Promise<GroupResult>): Promise<void> => {
    if (busy) return
    onBusy(true)
    setError(null)
    const result = await change()
    onBusy(false)
    if (result.ok) onDone()
    else setError(groupErrorText(result.error))
  }
  return { error, setError, submit }
}

function ErrorLine({ error }: { error: string | null }) {
  return error === null ? null : (
    <p className="inline-error" role="alert">
      {error}
    </p>
  )
}

function NameCount({ name }: { name: string }) {
  const count = groupNameCount(name)
  return (
    <span className={`small ${count?.over ? "inline-error" : "muted"}`} aria-live="polite">
      {count?.text}
    </span>
  )
}

function Actions({ busy, label, danger, onClose }: { busy: boolean; label: string; danger?: boolean; onClose: () => void }) {
  return (
    <div className="dialog-actions">
      <button type="submit" className={`btn${danger ? " danger" : ""}`} disabled={busy}>
        {busy ? "Saving…" : label}
      </button>
      <button type="button" className="btn" disabled={busy} onClick={onClose}>
        Cancel
      </button>
    </div>
  )
}

function NameDialog({ group, groups, busy, onBusy, onDone, onClose }: Omit<GroupDialogsProps, "dialog"> & { group: SpaceGroup | null }) {
  const [name, setName] = useState(group?.name ?? "")
  const [emoji, setEmoji] = useState(group?.emoji ?? "")
  const { error, setError, submit } = useSubmit(busy, onBusy, onDone)
  const title = group === null ? "New group" : `Rename ${group.name}`
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault()
    const checked = checkGroupName(name, groups.filter((other) => other.id !== group?.id).map((other) => other.name))
    if (!checked.ok) return setError(groupErrorText(checked.error))
    const picked = checkEmoji(emoji)
    if (!picked.ok) return setError(groupErrorText(picked.error))
    void submit(async () => (group === null ? await createGroup(checked.name, picked.emoji) : await updateGroup(group.id, { name: checked.name, emoji: picked.emoji })))
  }
  return (
    <Dialog label={title} size="narrow" onClose={() => !busy && onClose()}>
      <form onSubmit={onSubmit}>
        <h2 className="dialog-title">{title}</h2>
        <label className="group-field">
          <span className="small">Name</span>
          <input className="field" value={name} placeholder="Migration" autoFocus aria-invalid={groupNameCount(name)?.over || undefined} onChange={(event) => setName(event.target.value)} />
          <NameCount name={name} />
        </label>
        <EmojiPicker value={emoji} onChange={setEmoji} disabled={busy} />
        <p className="muted small">Groups only change the sidebar.</p>
        <ErrorLine error={error} />
        <Actions busy={busy} label={group === null ? "Create" : "Rename"} onClose={onClose} />
      </form>
    </Dialog>
  )
}

// For a group or a space: the emoji shown before its name.
function EmojiDialog({ title, initial, save, busy, onBusy, onDone, onClose }: Omit<GroupDialogsProps, "dialog" | "groups"> & { title: string; initial: string; save: (emoji: string) => Promise<GroupResult> }) {
  const [emoji, setEmoji] = useState(initial)
  const { error, setError, submit } = useSubmit(busy, onBusy, onDone)
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault()
    const picked = checkEmoji(emoji)
    if (!picked.ok) return setError(groupErrorText(picked.error))
    void submit(() => save(picked.emoji))
  }
  return (
    <Dialog label={title} size="narrow" onClose={() => !busy && onClose()}>
      <form onSubmit={onSubmit}>
        <h2 className="dialog-title">{title}</h2>
        <EmojiPicker value={emoji} onChange={setEmoji} disabled={busy} />
        <ErrorLine error={error} />
        <Actions busy={busy} label="Save" onClose={onClose} />
      </form>
    </Dialog>
  )
}

function DeleteDialog({ group, busy, onBusy, onDone, onClose }: Omit<GroupDialogsProps, "dialog" | "groups"> & { group: SpaceGroup }) {
  const { error, submit } = useSubmit(busy, onBusy, onDone)
  const title = `Delete ${group.name}?`
  return (
    <Dialog label={title} size="narrow" onClose={() => !busy && onClose()}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit(() => deleteGroup(group.id))
        }}
      >
        <h2 className="dialog-title">{title}</h2>
        <p>{deleteGroupText(group.name, group.spaceIds.length)}</p>
        <ErrorLine error={error} />
        <Actions busy={busy} label="Delete group" danger onClose={onClose} />
      </form>
    </Dialog>
  )
}

// What the dialog picks: an existing group, no group, or a new one by name.
type Choice = { kind: "group"; id: string | null } | { kind: "new" }

function AssignDialog({ space, groups, busy, onBusy, onDone, onClose }: Omit<GroupDialogsProps, "dialog"> & { space: Space }) {
  const [chosen, setChosen] = useState<Choice>(() => ({ kind: "group", id: groupOf(space.id, groups)?.id ?? null }))
  const [newName, setNewName] = useState("")
  const { error, setError, submit } = useSubmit(busy, onBusy, onDone)
  const title = `Move ${space.label} to a group`
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault()
    if (chosen.kind === "group") return void submit(() => moveSpaceToGroup(space.id, chosen.id))
    const checked = checkGroupName(newName, groups.map((group) => group.name))
    if (!checked.ok) return setError(groupErrorText(checked.error))
    void submit(async () => {
      const created = await createGroup(checked.name)
      return created.ok ? moveSpaceToGroup(space.id, created.id) : created
    })
  }
  const isChosen = (choice: Choice): boolean => (choice.kind === "new" ? chosen.kind === "new" : chosen.kind === "group" && chosen.id === choice.id)
  const option = (key: string, choice: Choice, label: string) => (
    <label key={key} className="checkbox">
      <input type="radio" name="space-group" checked={isChosen(choice)} onChange={() => setChosen(choice)} />
      {label}
    </label>
  )
  return (
    <Dialog label={title} size="narrow" onClose={() => !busy && onClose()}>
      <form onSubmit={onSubmit}>
        <h2 className="dialog-title">{title}</h2>
        <fieldset className="group-choices" disabled={busy}>
          <legend className="small">Group</legend>
          {option("none", { kind: "group", id: null }, "No group (Projects)")}
          {groups.map((group) => option(`g-${group.id}`, { kind: "group", id: group.id }, group.name))}
          {option("new", { kind: "new" }, "New group…")}
          {chosen.kind === "new" && (
            <>
              <input className="field" aria-label="New group name" value={newName} autoFocus aria-invalid={groupNameCount(newName)?.over || undefined} onChange={(event) => setNewName(event.target.value)} />
              <NameCount name={newName} />
            </>
          )}
        </fieldset>
        <ErrorLine error={error} />
        <Actions busy={busy} label="Move" onClose={onClose} />
      </form>
    </Dialog>
  )
}

export function GroupDialogs(props: GroupDialogsProps) {
  const { dialog, ...rest } = props
  switch (dialog?.kind) {
    case undefined:
      return null
    case "create":
      return <NameDialog {...rest} group={null} />
    case "rename":
      return <NameDialog {...rest} group={dialog.group} />
    case "emoji": {
      const { group } = dialog
      return <EmojiDialog {...rest} title={`Emoji for ${group.name}`} initial={group.emoji} save={(emoji) => updateGroup(group.id, { emoji })} />
    }
    case "spaceEmoji": {
      const { space } = dialog
      return <EmojiDialog {...rest} title={`Emoji for ${space.label}`} initial={space.emoji ?? ""} save={(emoji) => setSpaceEmoji(space.id, emoji)} />
    }
    case "delete":
      return <DeleteDialog {...rest} group={dialog.group} />
    case "assign":
      return <AssignDialog {...rest} space={dialog.space} />
    default:
      dialog satisfies never
      return null
  }
}
