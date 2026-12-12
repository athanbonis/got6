// Talk mode (beta), between the server and the page. Agent-neutral.

// The note a message said in Talk carries to the lead, on the wire only, like the tone reminder. The stored message
// keeps the owner's words.
export const TALK_NOTE = "Talk mode, from Got6: answer in 1-3 short spoken sentences. No lists, code or links."

// What the page polls (GET /api/lead/talk?after=<message id>) while it waits for the lead's answer to a talk message.
export interface TalkPoll {
  // The reply text the lead's running turn has written so far; null when none, or when the lead's kind gives its
  // reply at turn end only.
  draft: string | null
  // The lead's first reply stored after the talk message; null until there is one.
  reply: { id: string; text: string } | null
  // The lead is on a turn (or Got6 has not seen it go idle yet).
  busy: boolean
}
