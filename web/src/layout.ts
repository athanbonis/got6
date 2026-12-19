import type { Message, Space } from "../../src/shared/types.js"
import type { Route } from "./route.js"

// An item from the address must fit the state: its message in its space, or a known space when not loaded.
export function activityTarget(route: Route, messages: Message[], spaces: Space[]): { spaceId: string; messageId: string; loaded: boolean } | null {
  if (route.view !== "activity" || !route.item) return null
  const { spaceId, messageId } = route.item
  if (spaceId === "" || messageId === "") return null
  const message = messages.find((candidate) => candidate.id === messageId)
  if (message !== undefined) return message.workspaceId === spaceId ? { spaceId, messageId, loaded: true } : null
  return spaces.some((space) => space.id === spaceId) ? { spaceId, messageId, loaded: false } : null
}

// Keeps Tab inside an overlay: the index to move to, or null to let the browser move.
export function trapTarget(count: number, index: number, backwards: boolean): number | null {
  if (count === 0) return null
  if (index === -1) return backwards ? count - 1 : 0
  if (backwards) return index === 0 ? count - 1 : null
  return index === count - 1 ? 0 : null
}
