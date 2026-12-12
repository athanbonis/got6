// Sentences for a voice to read, given all at once (a Read aloud click) or as they come (Talk mode, while the lead
// writes). The reader takes them in order; once ended and empty, it is done.
export interface SentenceFeed {
  push(sentences: readonly string[]): void
  // Puts sentences back in front (a voice that broke mid-reply hands its unread ones to another).
  unshift(sentences: readonly string[]): void
  // No more will come. Pushes after this are ignored.
  end(): void
  // The next sentence, waiting for one; null once ended and empty.
  next(): Promise<string | null>
  // The next sentence if there is one now; null once ended and empty; undefined when none has come yet.
  take(): string | null | undefined
  // Ended and empty.
  done(): boolean
}

export function sentenceFeed(initial: readonly string[] = [], ended = false): SentenceFeed {
  const queue = [...initial]
  let closed = ended
  let waiting: ((sentence: string | null) => void) | null = null
  const wake = (): void => {
    if (waiting === null) return
    const sentence = queue.shift()
    if (sentence === undefined && !closed) return
    const resolve = waiting
    waiting = null
    resolve(sentence ?? null)
  }
  return {
    push(sentences) {
      if (closed) return
      queue.push(...sentences)
      wake()
    },
    unshift(sentences) {
      queue.unshift(...sentences)
      wake()
    },
    end() {
      closed = true
      wake()
    },
    next() {
      const sentence = queue.shift()
      if (sentence !== undefined) return Promise.resolve(sentence)
      if (closed) return Promise.resolve(null)
      // One reader at a time: an earlier wait is ended.
      waiting?.(null)
      return new Promise((resolve) => {
        waiting = resolve
      })
    },
    take() {
      const sentence = queue.shift()
      if (sentence !== undefined) return sentence
      return closed ? null : undefined
    },
    done: () => closed && queue.length === 0,
  }
}
