// The working row's "Where we stand" button: asks the lead in its chat, as the owner's message.
export const STAND_QUESTION = "Where do we stand?"

export interface StandAskOutcome {
  ok: boolean
  note: string | null
}

// One ask at a time: a second press while one is going does nothing (null). Takes no text from the message box.
export function createStandAsk(send: (text: string) => Promise<StandAskOutcome>): () => Promise<StandAskOutcome | null> {
  let going = false
  return async () => {
    if (going) return null
    going = true
    try {
      return await send(STAND_QUESTION)
    } catch {
      return { ok: false, note: "Could not ask. Try again." }
    } finally {
      going = false
    }
  }
}
