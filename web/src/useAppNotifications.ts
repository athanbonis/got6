import { useCallback } from "react"
import type { AppState, UsageAlert } from "../../src/shared/types.js"
import type { Route } from "./route.js"
import { useNotifications, type Notifications } from "./useNotifications.js"
import { useSpeakReplies } from "./useSpeakReplies.js"
import { useUsageAlertNotifications } from "./UsageMeters.js"

export interface AppNotifications {
  notifications: Notifications
  alerts: UsageAlert[]
  openFromNotification: (spaceId: string) => void
}

// Message and usage alert notifications, where clicking one goes, and lead replies read aloud when that is on.
export function useAppNotifications(state: AppState | null, currentSpaceId: string | null, onActivity: boolean, navigateTo: (next: Route) => void, requestFocus: () => void, onLead = false): AppNotifications {
  const openFromNotification = useCallback(
    (spaceId: string) => {
      navigateTo({ view: "space", id: spaceId })
      requestFocus()
    },
    [navigateTo, requestFocus],
  )

  const notifications = useNotifications(state, currentSpaceId, openFromNotification, onLead)
  useSpeakReplies(state)

  const alerts = state?.alerts ?? []
  const alertSpaceLabel = useCallback((id: string) => state?.spaces.find((space) => space.id === id)?.label ?? id, [state])
  const openAlert = useCallback(
    (alert: UsageAlert) => (alert.kind === "context" ? openFromNotification(alert.workspaceId) : navigateTo({ view: "activity" })),
    [openFromNotification, navigateTo],
  )
  useUsageAlertNotifications({
    alerts: state?.alerts ?? null,
    enabled: notifications.on,
    openSpaceId: currentSpaceId,
    onActivity,
    spaceLabel: alertSpaceLabel,
    onOpen: openAlert,
  })

  return { notifications, alerts, openFromNotification }
}
