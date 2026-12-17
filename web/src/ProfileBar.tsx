import type { AvatarChoice } from "../../src/shared/avatars.js"
import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from "react"
import { ActionIcon } from "./ActionIcon.js"
import { Avatar } from "./Avatar.js"
import type { AccountUsage } from "../../src/shared/types.js"
import { PROFILE_ITEMS_AFTER_USAGE, PROFILE_ITEMS_BEFORE_USAGE, type ProfileItem, type ProfileItemId } from "./profileMenu.js"
import { UsageDetails, UsageLine, usageLabel } from "./UsageMeters.js"

interface ProfileBarProps {
  name: string
  connected: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  avatar: AvatarChoice | null
  // The header: opens Settings, Profile.
  onProfile: () => void
  onItem: (id: ProfileItemId) => void
  // The bar button; App moves focus here before opening another dialog over the menu.
  buttonRef: RefObject<HTMLButtonElement | null>
  accounts: readonly AccountUsage[]
  // On a phone the menu also has Usage; elsewhere the top bar opens it.
  phone: boolean
}

export function ProfileBar(props: ProfileBarProps) {
  const { name, connected, open, onOpenChange, buttonRef, accounts } = props
  const now = Date.now()
  const usage = usageLabel(accounts, now)
  const wrap = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>("button")?.focus()
    const onPointer = (event: MouseEvent): void => {
      if (event.target instanceof Node && wrap.current?.contains(event.target)) return
      onOpenChange(false)
    }
    document.addEventListener("mousedown", onPointer)
    return () => document.removeEventListener("mousedown", onPointer)
  }, [open, onOpenChange])

  const closeToButton = (): void => {
    buttonRef.current?.focus()
    onOpenChange(false)
  }

  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape") return
    event.preventDefault()
    closeToButton()
  }

  // Tabbing out closes the menu; a click elsewhere is handled by the mousedown listener.
  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget
    if (open && next instanceof Node && !wrap.current?.contains(next)) onOpenChange(false)
  }

  const item = (entry: ProfileItem) => (
    <button
      key={entry.id}
      type="button"
      className="menu-item"
      aria-haspopup={entry.popup ? "dialog" : undefined}
      onClick={() => {
        closeToButton()
        props.onItem(entry.id)
      }}
    >
      <ActionIcon name={entry.icon} />
      <span className="menu-label">{entry.label}</span>
      {entry.id === "shortcuts" && <kbd>?</kbd>}
    </button>
  )

  return (
    <div className="profile" ref={wrap} onBlur={onBlur}>
      {open && (
        <div ref={panel} className="profile-menu" role="dialog" aria-label="Profile and settings" onKeyDown={onPanelKey}>
          <button
            type="button"
            className="menu-item profile-menu-head"
            onClick={() => {
              closeToButton()
              props.onProfile()
            }}
          >
            <Avatar name={name} size="large" me avatar={props.avatar} />
            <span className="truncate profile-name">{name}</span>
          </button>
          {PROFILE_ITEMS_BEFORE_USAGE.filter((entry) => props.phone || entry.phoneOnly !== true).map(item)}
          <UsageDetails accounts={accounts} now={now} />
          {PROFILE_ITEMS_AFTER_USAGE.map(item)}
        </div>
      )}
      <button
        ref={buttonRef}
        type="button"
        className="profile-bar"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${name}, ${connected ? "Engine running" : "Engine not running"}.${usage ? ` ${usage}.` : ""} Profile and settings`}
        onClick={() => onOpenChange(!open)}
      >
        <Avatar name={name} size="large" me avatar={props.avatar} />
        <span className="profile-text">
          <span className="truncate profile-name">{name}</span>
          <span className="muted small truncate profile-status">
            <span className={`dot ${connected ? "dot-working" : "dot-closed"}`} aria-hidden="true" />
            {connected ? "Engine running" : "Engine not running"}
          </span>
          <UsageLine accounts={accounts} now={now} />
        </span>
      </button>
    </div>
  )
}
