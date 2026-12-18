import { shownMessageText } from "../../src/shared/replyMarkers.js"
import { isQuietReply } from "../../src/shared/quietReply.js"
import type { Agent, Message } from "../../src/shared/types.js"
import { shownAgentName } from "./agentRename.js"
import { waitsForYou } from "./derive.js"
import { previewPlainText } from "./richText.js"

const STORAGE_KEY = "got6.notifications"
const BODY_CHARS = 140

export interface NotifyInput {
  enabled: boolean
  hidden: boolean
  openSpaceId: string | null
  message: Message
  notified: ReadonlySet<string>
  acknowledged: ReadonlySet<string>
  // Only messages newer than this notify: an old one can still come into the state later.
  after?: string | null
  // The owner is on the Lead tab: the lead relays what space agents say, so only blockers and the lead itself notify.
  onLead?: boolean
  leadPaneId?: string | null
}

export function shouldNotify({ enabled, hidden, message, notified, acknowledged, after = null, onLead = false, leadPaneId = null }: NotifyInput): boolean {
  if (!enabled || notified.has(message.id) || !waitsForYou(message, acknowledged)) return false
  // The lead's quiet turns never notify.
  if (isQuietReply(message)) return false
  if (after !== null && message.at <= after) return false
  if (onLead && message.kind === "reply" && message.paneId !== leadPaneId) return false
  // While the Got6 window has focus the owner sees it in the app; a desktop notification would only interrupt.
  return hidden
}

// The window is out of view or another window has focus.
export function windowUnfocused(): boolean {
  return document.hidden || !document.hasFocus()
}

export interface NotificationContent {
  title: string
  body: string
  tag: string
}

function plainText(message: Message): string {
  return message.kind === "blocked" ? "Blocked, waiting for you" : previewPlainText(shownMessageText(message)).replace(/\s+/g, " ").trim()
}

export function notificationContent(message: Message, spaceLabel: string, agent?: Agent): NotificationContent {
  return {
    title: `${shownAgentName(message, agent)} in ${spaceLabel}`,
    body: Array.from(plainText(message)).slice(0, BODY_CHARS).join(""),
    tag: `got6:${message.id}`,
  }
}

export function parseNotifyPref(value: string | null): boolean {
  return value === "on"
}

// Storage can be blocked; the choice then lasts for this visit only.
export function readNotifyPref(): boolean {
  try {
    return parseNotifyPref(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return false
  }
}

export function saveNotifyPref(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off")
  } catch {
    // Not persisted; the choice still applies for this visit.
  }
}

export type NotifyPermission = NotificationPermission | "unsupported"

// Permission can be taken away in the browser while the choice is still on.
export function notifySwitch(pref: boolean, permission: NotifyPermission): { on: boolean; blocked: boolean } {
  const granted = permission === "granted"
  return { on: pref && granted, blocked: pref && !granted }
}

export function notificationPermission(): NotifyPermission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission
}

export function notificationsAllowed(): boolean {
  return notificationPermission() === "granted"
}

export async function requestNotifications(): Promise<NotifyPermission> {
  if (typeof Notification === "undefined") return "unsupported"
  try {
    return await Notification.requestPermission()
  } catch {
    return "denied"
  }
}

export function showNotification(content: NotificationContent, onOpen: () => void): void {
  try {
    const notification = new Notification(content.title, { body: content.body, tag: content.tag, silent: true })
    notification.onclick = () => {
      window.focus()
      onOpen()
      notification.close()
    }
  } catch {
    // Some browsers only allow notifications from a service worker; nothing else to do here.
  }
}
