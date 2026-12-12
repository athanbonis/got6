// Talk mode (beta), between the server and the page. Agent-neutral.

// The note a message said in Talk carries to the lead, on the wire only, like the tone reminder. The stored message
// keeps the owner's words.
export const TALK_NOTE = "Talk mode, from Got6: answer in 1-3 short spoken sentences. No lists, code or links."

// What the page polls (GET /api/lead/talk?after=<message id>) while it waits for the lead's answer to a talk message.
// It is about the one turn that answers the talk message, never a turn the lead was still on when it was sent.
export interface TalkPoll {
  // What that turn has written so far; null when none, or when the lead's kind gives its reply at turn end only.
  draft: string | null
  // That turn's reply once it ended; null until then, or when it wrote none.
  reply: string | null
  // That turn ended, or there is nothing to wait for.
  done: boolean
}
