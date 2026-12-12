import type { TalkPoll } from "../../src/shared/talk.js"
import type { SentenceFeed } from "./sentenceFeed.js"
import { draftToSay, IDLE_GIVE_UP_MS, replyToSay } from "./talkSpeech.js"

// Talk mode: follows the lead's answer to one talk message and feeds its sentences to the voice, each once: finished
// sentences of the draft while the lead writes, then the rest when the reply is stored. Ends the feed when the reply
// is in, when the lead went idle without one, or when stopped.

// How often the page asks while it waits: well under the 2 s state poll, and a small, local request.
export const TALK_POLL_MS = 300

export interface FollowDeps {
  poll: (after: string) => Promise<TalkPoll | null>
  schedule: (run: () => void, ms: number) => () => void
  now: () => number
}

export interface FollowEvents {
  // Sentences were handed to the voice; early when they came from the draft, before the turn ended.
  said?: (sentences: readonly string[], early: boolean) => void
  // The reply is stored (the chat can show it now).
  replied?: () => void
}

// after: the stored talk message; null when it was held, so there is nothing to follow. Returns stop.
export function followAnswer(after: string | null, feed: SentenceFeed, deps: FollowDeps, events: FollowEvents = {}): () => void {
  let said: string[] = []
  let over = false
  let cancel: () => void = () => undefined
  let idleSince: number | null = null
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
      if (poll.reply !== null) {
        say(replyToSay(poll.reply.text, said), false)
        finish()
        events.replied?.()
        return
      }
      if (poll.draft !== null) say(draftToSay(poll.draft, said), true)
      // Idle with nothing written for a while: the turn ended without a reply.
      if (!poll.busy && poll.draft === null) {
        idleSince ??= deps.now()
        if (deps.now() - idleSince >= IDLE_GIVE_UP_MS) return finish()
      } else idleSince = null
    }
    cancel = deps.schedule(() => void tick(), TALK_POLL_MS)
  }
  void tick()
  return finish
}
