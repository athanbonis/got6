import { ACCESS_TEXT } from "./access.js"
import type { SendError } from "./api.js"

export const SEND_ERRORS: Record<Exclude<SendError, "switch_pending" | "handover_pending">, string> = {
  spend_cap: "This agent is at its daily token cap. Your message was not sent; answer the card on the Lead page, or raise the cap in the project settings.",
  invalid: "The message is empty or too long.",
  setting_up: "The agent's worktree is still being set up. Send again when it's done.",
  got6_command: "Got6 does that command itself. Try again in a moment.",
  hold_failed: "Got6 is updating and could not keep the message. Try again.",
  image_missing: "An attached image is gone. Remove it and attach it again.",
  images_unsupported: "This agent type can't take images yet.",
  reply_missing: "The message you replied to is gone.",
  not_latest: "That's no longer the latest message.",
  agent_changed: "That agent has restarted since it wrote this.",
  start_refused: "The agent could not start. Its chat says why.",
  gone: "That agent's tab is closed.",
  blocked: "The agent is blocked. Answer its question first.",
  unsupported: "This agent type can't be messaged yet.",
  engine: "The engine did not take the message. Try again.",
  network: "Could not reach Got6. Try again.",
  ...ACCESS_TEXT,
}

export function sendErrorText(error: SendError, name: string): string {
  if (error === "switch_pending") return `${name} is switching models. Your message was not sent; try again in a moment.`
  if (error === "handover_pending") return `${name} is handing over to a fresh session. Your message was not sent; try again in a moment.`
  return SEND_ERRORS[error]
}
