import { isUpdateView } from "../../src/shared/update.js"

// What shows next to the Check for updates button. Pure. An update found also shows the update notice.

export const CHECK_FAILED_TEXT = "Could not check for updates. Try again."

// reply: the server's update view, or false when the check failed.
export function checkResultText(reply: unknown): string {
  if (!isUpdateView(reply)) return CHECK_FAILED_TEXT
  if (reply.available) return reply.next === null ? "New version found." : `New version ${reply.next} found.`
  const running = reply.version ?? reply.current
  return running === null ? "You're up to date." : `You're up to date (${running}).`
}
