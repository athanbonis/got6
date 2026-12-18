import type { ReactNode } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { AvatarArt } from "./AvatarArt.js"
import { ShellMark } from "./ShellMark.js"
import { AVATAR_BACKGROUNDS, initials, shownAvatar } from "./avatarFace.js"

interface AvatarProps {
  name: string
  size: "large" | "small"
  // The saved choice; null is the default (a face from the name, or my initials).
  avatar?: AvatarChoice | null
  // My own face keeps one colour that no agent gets.
  me?: boolean
  muted?: boolean
  // The lead: the shell instead of a face.
  lead?: boolean
  // A status dot shown on the corner; it keeps its own accessible name.
  badge?: ReactNode
}

export function Avatar({ name, size, avatar = null, me = false, muted = false, lead = false, badge }: AvatarProps) {
  const picture = shownAvatar(name, avatar, me)
  const className = `avatar avatar-${size}${muted ? " avatar-muted" : ""}`
  const face =
    lead ? (
      <span className={`${className} avatar-lead`} aria-hidden="true">
        <ShellMark size={size === "large" ? 30 : 20} />
      </span>
    ) : picture !== null ? (
      <span className={className} style={{ background: AVATAR_BACKGROUNDS[picture] }} aria-hidden="true">
        <AvatarArt id={picture} />
      </span>
    ) : me ? (
      <span className={`${className} avatar-me`} aria-hidden="true">
        {initials(name)}
      </span>
    ) : (
      <span className={`${className} avatar-initials`} aria-hidden="true">
        {initials(name)}
      </span>
    )
  return (
    <span className="avatar-wrap">
      {face}
      {badge !== undefined && <span className="avatar-badge">{badge}</span>}
    </span>
  )
}
