import { useState } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import type { ProfileResult } from "./api.js"
import { Avatar } from "./Avatar.js"
import { NameEditor } from "./NameEditor.js"

// What the owner can do from the profile and the app, set in Settings instead of the profile menu.
export interface ProfileSettingsProps {
  name: string
  avatar: AvatarChoice | null
  onSaveName: (name: string) => Promise<ProfileResult>
  onChangeAvatar: () => void
  notifications: boolean
  notificationsNote: string | null
  onToggleNotifications: () => void
  onOpenPeople: () => void
  onOpenExtensions: () => void
}

function OpenRow({ id, name, note, button, onOpen }: { id: string; name: string; note: string; button: string; onOpen: () => void }) {
  return (
    <div className="row" id={`settings-row-${id}`}>
      <div>
        <span className="name">{name}</span>
      </div>
      <div className="ctl">
        <button type="button" className="reset" aria-haspopup="dialog" onClick={onOpen}>
          {button}
        </button>
      </div>
      <div className="desc">{note}</div>
    </div>
  )
}

export function ProfileSection({ name, avatar, onSaveName, onChangeAvatar }: Pick<ProfileSettingsProps, "name" | "avatar" | "onSaveName" | "onChangeAvatar">) {
  // null when the name field is not open.
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="card">
      <div className="row" id="settings-row-profileName">
        <div>
          <span className="name">Name</span>
        </div>
        <div className="ctl profile-ctl">
          <Avatar name={name} size="large" me avatar={avatar} />
          {draft === null ? (
            <>
              <span className="truncate profile-name">{name}</span>
              <button type="button" className="reset" onClick={() => setDraft(name)}>
                Edit name
              </button>
            </>
          ) : (
            <NameEditor draft={draft} onDraft={setDraft} onSave={onSaveName} onSaved={() => setDraft(null)} onCancel={() => setDraft(null)} />
          )}
        </div>
        <div className="desc">Shown to your agents and in chat. Empty uses the default.</div>
      </div>
      <OpenRow id="profileAvatar" name="Avatar" note="The picture next to your name." button="Change avatar…" onOpen={onChangeAvatar} />
    </div>
  )
}

export function NotificationsRow({ on, note, onToggle }: { on: boolean; note: string | null; onToggle: () => void }) {
  return (
    <div className="row" id="settings-row-notifications">
      <div>
        <span id="notify-label" className="name">
          Notifications
        </span>
      </div>
      <div className="ctl">
        <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby="notify-label" onClick={onToggle}>
          {on ? "On" : "Off"}
        </button>
      </div>
      <div className="desc" role="status">
        {note ?? "Desktop alerts when an agent needs you and Got6 is in the background."}
      </div>
    </div>
  )
}

export function PeopleSection({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="card">
      <OpenRow id="people" name="People" note="Invite people and see who is in your spaces." button="Open People…" onOpen={onOpen} />
    </div>
  )
}

export function ExtensionsSection({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="card">
      <OpenRow id="extensions" name="Extensions (beta)" note="Install, turn on or remove add-ons." button="Open Extensions…" onOpen={onOpen} />
    </div>
  )
}
