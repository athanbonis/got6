import { useCallback, useEffect, useRef, useState } from "react"
import type { AppState } from "../../src/shared/types.js"
import {
  notificationContent,
  notificationPermission,
  notifySwitch,
  readNotifyPref,
  requestNotifications,
  saveNotifyPref,
  shouldNotify,
  showNotification,
  windowUnfocused,
} from "./notify.js"
import { playChime, readLeadSound, shouldChime } from "./leadChime.js"
import { acknowledgedIds } from "./replies.js"

const BLOCKED_NOTE = "Blocked in the browser settings."

export interface Notifications {
  on: boolean
  note: string | null
  toggle: () => Promise<void>
}

export function useNotifications(state: AppState | null, openSpaceId: string | null, openFromNotification: (spaceId: string) => void, onLead = false): Notifications {
  const [notifyPref, setNotifyPref] = useState(readNotifyPref)
  const [notifyNote, setNotifyNote] = useState<string | null>(null)
  const notified = useRef<Set<string> | null>(null)
  const startedAt = useRef<string | null>(null)
  const notifyView = notifySwitch(notifyPref, notificationPermission())

  // History loaded at start-up never notifies; later messages notify at most once each.
  useEffect(() => {
    if (!state) return
    if (notified.current === null) {
      notified.current = new Set(state.messages.map((message) => message.id))
      startedAt.current = state.messages.reduce<string | null>((max, message) => (max === null || message.at > max ? message.at : max), null)
      return
    }
    const shown = notified.current
    const enabled = notifyView.on
    const acknowledgedNow = acknowledgedIds(state.reactions)
    const leadPaneId = state.leadDesk?.paneId ?? null
    const sound = readLeadSound()
    let chime = false
    for (const message of state.messages) {
      if (shouldChime({ sound, hidden: windowUnfocused(), message, notified: shown, leadPaneId, after: startedAt.current })) chime = true
      if (shouldNotify({ enabled, hidden: windowUnfocused(), openSpaceId, message, notified: shown, acknowledged: acknowledgedNow, after: startedAt.current, onLead, leadPaneId: state.leadDesk?.paneId ?? null })) {
        const label = state.spaces.find((space) => space.id === message.workspaceId)?.label ?? message.workspaceId
        const agent = state.agents.find((candidate) => candidate.paneId === message.paneId)
        showNotification(notificationContent(message, label, agent), () => openFromNotification(message.workspaceId))
      }
      shown.add(message.id)
    }
    if (chime) playChime()
  },[state, notifyView.on, openSpaceId, openFromNotification, onLead])

  const toggle = useCallback(async () => {
    if (notifyView.on) {
      setNotifyPref(false)
      saveNotifyPref(false)
      setNotifyNote(null)
      return
    }
    const permission = await requestNotifications()
    const on = permission === "granted"
    setNotifyPref(on)
    saveNotifyPref(on)
    setNotifyNote(permission === "denied" ? BLOCKED_NOTE : permission === "unsupported" ? "Not available in this browser." : null)
  }, [notifyView.on])

  return { on: notifyView.on, note: notifyNote ?? (notifyView.blocked ? BLOCKED_NOTE : null), toggle }
}
