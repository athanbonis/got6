import type { TalkPoll } from "../../src/shared/talk.js"
import type { SentenceFeed } from "./sentenceFeed.js"
import { draftToSay, replyToSay } from "./talkSpeech.js"

// Talk mode: follows the lead's answer to one talk message and feeds its sentences to the voice, each once: finished
// sentences of the draft while the lead writes, then the rest when the reply is in. The server answers only about the
// turn that answers this message, so a reply to an earlier message is never read. Ends the feed when that turn
// ended, or when stopped.

// How often the page asks while it waits: well under the 2 s state poll, and a small, local request.
export const TALK_POLL_MS = 300

export interface FollowDeps {
  poll: (after: string) => Promise<TalkPoll | null>
  schedule: (run: () => void, ms: number) => () => void
}

export interface FollowEvents {
  // Sentences were handed to the voice; early when they came from the draft, before the turn ended.
  said?: (sentences: readonly string[], early: boolean) => void
  // The turn ended (the chat can show its reply now).
  replied?: () => void
}

// after: the stored talk message; null when it was held, so there is nothing to follow. Returns stop.
export function followAnswer(after: string | null, feed: SentenceFeed, deps: FollowDeps, events: FollowEvents = {}): () => void {
  let said: string[] = []
  let over = false
  let cancel: () => void = () => undefined
  const finish = (): void => {
    over = true
    cancel()
    feed.end()
  }
  const say = (sentences: readonly string[], early: boolean): void => {
    if (sentences.length === 0) return
    said = [...said, ...sentences]
    feed.push(sentences)
    events.said?.(sentences, early)
  }
  const tick = async (): Promise<void> => {
    if (over) return
    if (after === null) return finish()
    const poll = await deps.poll(after)
    if (over) return
    if (poll !== null) {
      if (poll.reply !== null) say(replyToSay(poll.reply, said), false)
      else if (poll.draft !== null) say(draftToSay(poll.draft, said), true)
      if (poll.done) {
        finish()
        events.replied?.()
        return
      }
    }
    cancel = deps.schedule(() => void tick(), TALK_POLL_MS)
  }
  void tick()
  return finish
}
