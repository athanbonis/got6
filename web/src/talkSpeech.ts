import { replySentences } from "./speechText.js"

// Talk mode: what to say of the lead's answer, from its draft while it is written and from the reply once stored.
// Pure. Sentences are said once each, in order: whatever was said already is never said again.

// The draft's sentences that are finished: every one but the last, which may still grow.
export function finishedSentences(draft: string): string[] {
  return replySentences(draft).slice(0, -1)
}

function startsWith(sentences: readonly string[], said: readonly string[]): boolean {
  return said.length <= sentences.length && said.every((sentence, index) => sentences[index] === sentence)
}

// New finished sentences in the draft. None when the draft no longer starts with what was said: the lead began a new
// message (after a tool call, say), so the rest waits for the stored reply.
export function draftToSay(draft: string, said: readonly string[]): string[] {
  const finished = finishedSentences(draft)
  return startsWith(finished, said) ? finished.slice(said.length) : []
}

// What is left once the reply is whole: its sentences after those said, or all of them when what was said came from
// an earlier message of the same turn (then it was a lead-in, such as "Let me check.").
export function replyToSay(reply: string, said: readonly string[]): string[] {
  const all = replySentences(reply)
  return startsWith(all, said) ? all.slice(said.length) : all
}

// The page gives up waiting when the lead is idle with no reply for this long (a turn that ended without one).
export const IDLE_GIVE_UP_MS = 4000
