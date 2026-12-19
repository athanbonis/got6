import { useEffect, useState } from "react"
import { MAX_NAME, MAX_TONE, REPLY_LENGTHS, type OwnerProfile } from "../../src/shared/ownerProfile.js"
import { ownerDraftPatch, type OwnerDraft } from "./ownerProfileDraft.js"
import { fetchOwnerProfile, saveOwnerProfile } from "./ownerProfileApi.js"

const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

function draftOf(profile: OwnerProfile): OwnerDraft {
  return { ...profile, timezone: profile.timezone === "" ? browserZone() : profile.timezone }
}

// About you: a few facts the lead is told. They stay on this computer; the lead reads them at its next start.
export function OwnerProfileSection() {
  const [saved, setSaved] = useState<OwnerProfile | null>(null)
  const [draft, setDraft] = useState<OwnerDraft | null>(null)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void fetchOwnerProfile().then((view) => {
      if (view === null) return setNote({ text: "Could not load this.", error: true })
      setSaved(view.profile)
      setDraft(draftOf(view.profile))
    })
  }, [])
  if (draft === null || saved === null) return <div id="settings-row-ownerProfile">{note !== null ? <p className="inline-error small">{note.text}</p> : <p className="muted">Loading…</p>}</div>
  const patch = ownerDraftPatch(saved, draft)
  const set = (change: Partial<OwnerDraft>): void => {
    setDraft({ ...draft, ...change })
    setNote(null)
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    const done = await saveOwnerProfile(patch)
    setBusy(false)
    if (!done.ok) return setNote({ text: done.error, error: true })
    setSaved(done.view.profile)
    setDraft(draftOf(done.view.profile))
    setNote({ text: "Saved. Your lead reads it at its next start.", error: false })
  }
  return (
    <>
      <h3 className="grp-sub" id="settings-row-ownerProfile">
        About you
      </h3>
      <div className="card owner-profile">
        <div className="row">
          <label className="name" htmlFor="owner-name">
            Name
          </label>
          <div className="ctl">
            <input id="owner-name" className="field owner-field" value={draft.name} maxLength={MAX_NAME} autoComplete="off" onChange={(event) => set({ name: event.target.value })} />
          </div>
          <div className="desc">What your lead calls you.</div>
        </div>
        <div className="row">
          <label className="name" htmlFor="owner-length">
            Replies
          </label>
          <div className="ctl">
            <select id="owner-length" className="field owner-field" value={draft.length} onChange={(event) => set({ length: REPLY_LENGTHS.find((one) => one === event.target.value) ?? "" })}>
              <option value="">No preference</option>
              {REPLY_LENGTHS.map((one) => (
                <option key={one} value={one}>
                  {one[0].toUpperCase() + one.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="row">
          <label className="name" htmlFor="owner-tone">
            Tone
          </label>
          <div className="ctl">
            <input id="owner-tone" className="field owner-field" value={draft.tone} maxLength={MAX_TONE} placeholder="plain, no small talk" autoComplete="off" onChange={(event) => set({ tone: event.target.value })} />
          </div>
        </div>
        <div className="row">
          <label className="name" htmlFor="owner-projects">
            Main projects
          </label>
          <div className="ctl">
            <input id="owner-projects" className="field owner-field" value={draft.projects} placeholder="up to five, comma apart" autoComplete="off" onChange={(event) => set({ projects: event.target.value })} />
          </div>
        </div>
        <div className="row">
          <label className="name" htmlFor="owner-zone">
            Timezone
          </label>
          <div className="ctl">
            <input id="owner-zone" className="field owner-field" value={draft.timezone} placeholder="Europe/Athens" autoComplete="off" spellCheck={false} onChange={(event) => set({ timezone: event.target.value })} />
          </div>
        </div>
        <div className="row owner-save">
          <div className="ctl">
            <button type="button" className="btn primary" disabled={busy || Object.keys(patch).length === 0} onClick={() => void save()}>
              Save
            </button>
          </div>
          {note !== null && (
            <div className={note.error ? "inline-error small" : "desc"} role={note.error ? "alert" : "status"}>
              {note.text}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
