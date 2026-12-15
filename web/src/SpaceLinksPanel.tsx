import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react"
import type { AutoLinkView } from "../../src/shared/autoLinks.js"
import { isLocalPagePath, MAX_LINK_LABEL, MAX_LINK_URL, MAX_LINKS, type SpaceLink } from "../../src/shared/spaceAbout.js"
import type { Space } from "../../src/shared/types.js"
import { addedByText, autoIdsWithout, ownedLinks, replyHref } from "./autoLinkRows.js"
import { LinkMark } from "./BrandIcon.js"
import { LocalPageLink } from "./LocalPageLink.js"
import { attachedRepoLinks } from "./repoLinks.js"
import { linkChip,linkEditProblem, movedLink, withLink, withoutLink } from "./spaceLinks.js"
import { useAboutSave } from "./useAboutSave.js"

interface AutoLinkRowsProps {
  spaceId: string
  rows: AutoLinkView[]
  label: string
  editing: Editing | null
  locked: boolean
  form: (current: Editing) => ReactNode
  onEdit: (next: Editing) => void
  onRemove: (id: string) => void
}

// Links Got6 added from agents' replies: who added it, a link to that reply, edit (makes it the owner's) and remove.
function AutoLinkRows({ spaceId, rows, label, editing, locked, form, onEdit, onRemove }: AutoLinkRowsProps) {
  return (
    <ol className="link-rows auto-link-rows" aria-label={label}>
      {rows.map((row) => {
        if (editing?.autoId === row.id) return <li key={row.id}>{form(editing)}</li>
        const chip = linkChip(row)
        const name = chip?.text ?? row.label
        return (
          <li key={row.id} className="link-row">
            {chip === null ? (
              <span className="link-row-name">{name}</span>
            ) : (
              <a className="link-row-name" href={chip.href} title={chip.name} aria-label={chip.name} target="_blank" rel="noopener noreferrer">
                <LinkMark brand={chip.brand} mark={chip.mark} />
                {chip.text}
              </a>
            )}
            <a className="muted small link-row-by" href={replyHref(spaceId, row)} title="Open the reply it came from">
              {addedByText(row)}
            </a>
            <span className="link-row-actions">
              <button type="button" className="icon-btn" aria-label={`Edit ${name}`} title="Edit label (makes it yours)" disabled={locked || editing !== null} onClick={() => onEdit({ index: null, link: { label: row.label, url: row.url }, autoId: row.id })}>
                ✎
              </button>
              <button type="button" className="icon-btn" aria-label={`Remove ${name}`} title="Remove (it will not be added again)" disabled={locked || editing !== null} onClick={() => onRemove(row.id)}>
                ×
              </button>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

interface SpaceLinksPanelProps {
  space: Space
  disabled: boolean
  onSaved: () => Promise<void>
}

// index null is a new link; autoId is an auto link whose label the owner edits, making it theirs.
type Editing = { index: number | null; link: SpaceLink; autoId?: string }

export function SpaceLinksPanel({ space, disabled, onSaved }: SpaceLinksPanelProps) {
  const id = useId()
  const [editing, setEditing] = useState<Editing | null>(null)
  const { saving, error, save, clearError } = useAboutSave(space.id, onSaved)
  const links = space.links
  const repos = attachedRepoLinks(space)
  const locked = disabled || saving
  const problem = editing === null ? null : linkEditProblem(links, editing.index, editing.link)

  const saveLinks = (next: SpaceLink[], removedAuto: string | null = null): Promise<boolean> => save({ topic: space.topic, links: next }, autoIdsWithout(space, removedAuto))

  const startEdit = (next: Editing): void => {
    clearError()
    setEditing(next)
  }

  const cancel = (): void => {
    clearError()
    setEditing(null)
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (editing === null || saving || problem !== null) return
    const next = editing.autoId === undefined ? withLink(links, editing.index, editing.link) : ownedLinks(links, editing.link, editing.link.label)
    if (await saveLinks(next, editing.autoId ?? null)) setEditing(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (event.key !== "Escape" || saving) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  const shown = error ?? problem
  const errorId = `${id}-error`
  const form = (current: Editing) => (
    <form className="link-edit-form" aria-label={current.autoId !== undefined ? "Edit added link" : current.index === null ? "New link" : `Edit link ${current.index + 1}`} onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown}>
      <input
        className="field link-edit-label"
        aria-label="Label"
        placeholder="Label"
        value={current.link.label}
        maxLength={MAX_LINK_LABEL}
        readOnly={saving}
        onChange={(event) => setEditing({ ...current, link: { ...current.link, label: event.target.value } })}
      />
      <input
        className="field link-edit-url"
        aria-label="Address"
        placeholder="https:// or a local .html page path"
        type="text"
        value={current.link.url}
        maxLength={MAX_LINK_URL}
        spellCheck={false}
        autoFocus
        readOnly={saving || current.autoId !== undefined}
        aria-describedby={shown !== null ? errorId : undefined}
        onChange={(event) => setEditing({ ...current, link: { ...current.link, url: event.target.value } })}
      />
      <button type="submit" className="btn" disabled={saving || problem !== null}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" className="btn" disabled={saving} onClick={cancel}>
        Cancel
      </button>
    </form>
  )

  return (
    <section className="space-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="space-panel-title">
        Links
      </h2>
      {repos.length > 0 && (
        <ol className="link-rows" aria-label="Repos">
          {repos.map((link) => {
            const chip = linkChip(link)
            return chip === null ? null : (
              <li key={link.url} className="link-row">
                <a className="link-row-name" href={chip.href} title={chip.name} aria-label={chip.name} target="_blank" rel="noopener noreferrer">
                  <LinkMark brand={chip.brand} mark={chip.mark} />
                  {chip.text}
                </a>
                <span className="muted small link-row-by">attached repo</span>
              </li>
            )
          })}
        </ol>
      )}
      {links.length === 0 && repos.length === 0 && editing === null && <p className="muted">No links yet.</p>}
      {links.length > 0 && (
        <ol className="link-rows">
          {links.map((link, index) => {
            if (editing?.index === index) return <li key={index}>{form(editing)}</li>
            const chip = linkChip(link)
            const name = chip?.text ?? link.label
            return (
              <li key={index} className="link-row">
                {isLocalPagePath(link.url) ? (
                  <LocalPageLink path={link.url} label={link.label} />
                ) : chip === null ? (
                  <span className="link-row-name">{name}</span>
                ) : (
                  <a className="link-row-name" href={chip.href} title={chip.name} aria-label={chip.name} target="_blank" rel="noopener noreferrer">
                    <LinkMark brand={chip.brand} mark={chip.mark} />
                    {chip.text}
                  </a>
                )}
                <span className="muted small link-row-url" title={link.url}>
                  {link.url}
                </span>
                <span className="link-row-actions">
                  <button type="button" className="icon-btn" aria-label={`Edit ${name}`} title="Edit" disabled={locked || editing !== null} onClick={() => startEdit({ index, link })}>
                    ✎
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Move ${name} up`} title="Move up" disabled={locked || editing !== null || index === 0} onClick={() => void saveLinks(movedLink(links, index, -1))}>
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Move ${name} down`}
                    title="Move down"
                    disabled={locked || editing !== null || index === links.length - 1}
                    onClick={() => void saveLinks(movedLink(links, index, 1))}
                  >
                    ↓
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Remove ${name}`} title="Remove" disabled={locked || editing !== null} onClick={() => void saveLinks(withoutLink(links, index))}>
                    ×
                  </button>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      {editing?.index === null && editing.autoId === undefined && form(editing)}
      {(space.autoLinks ?? []).length > 0 && (
        <AutoLinkRows spaceId={space.id} rows={space.autoLinks ?? []} label="Added by agents" editing={editing} locked={locked} form={form} onEdit={startEdit} onRemove={(id) => void saveLinks(links, id)} />
      )}
      {(space.moreLinks ?? []).length > 0 && (
        <details className="auto-links-more">
          <summary>More ({(space.moreLinks ?? []).length})</summary>
          <AutoLinkRows spaceId={space.id} rows={space.moreLinks ?? []} label="More links" editing={editing} locked={locked} form={form} onEdit={startEdit} onRemove={(id) => void saveLinks(links, id)} />
        </details>
      )}
      {shown !== null && (
        <p className="inline-error" id={errorId} role="alert">
          {shown}
        </p>
      )}
      {editing === null && (
        <button type="button" className="btn" disabled={locked || links.length >= MAX_LINKS} onClick={() => startEdit({ index: null, link: { label: "", url: "" } })}>
          Add link
        </button>
      )}
    </section>
  )
}
