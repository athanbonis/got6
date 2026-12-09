import type { Message } from "../../src/shared/types.js"

// How a message shows in a chat: mine on the right, the agent's on the left, notices full width.
export type BubbleSide = "mine" | "theirs" | "wide"

export interface BubbleLook {
  side: BubbleSide
  // The agent's small face, beside the first bubble of a run.
  avatar: boolean
  // The time shows once above a run; later bubbles show it on hover.
  time: boolean
  // The agent's name above the first bubble of a run, when more than one agent talks here.
  name: boolean
}

export function bubbleSide(kind: Message["kind"]): BubbleSide {
  if (kind === "prompt") return "mine"
  if (kind === "reply") return "theirs"
  return "wide"
}

// first: the message starts a run (same author, close in time), as chatRows decides.
// named: the chat has more than one agent, so each run says whose it is.
export function bubbleLook(kind: Message["kind"], first: boolean, named = false): BubbleLook {
  const side = bubbleSide(kind)
  return { side, avatar: side === "theirs" && first, time: first, name: side === "theirs" && first && named }
}

// More than one agent in the chat: its members, or anyone who wrote in what is loaded.
export function namesAgents(memberPaneIds: readonly string[], messages: readonly Message[]): boolean {
  const panes = new Set(memberPaneIds)
  for (const message of messages) if (message.kind !== "prompt") panes.add(message.paneId)
  return panes.size > 1
}

// A chat's action bar sits above the hovered bubble when the feed has room there, else just inside its top edge.
export function actionBarPlacement(rowTop: number, feedTop: number, barHeight: number): "above" | "inside" {
  return rowTop - barHeight >= feedTop ? "above" : "inside"
}
