import { isGot6Note } from "../../shared/got6Notes.js"
import { isQuietReply } from "../../shared/quietReply.js"
import { fold, matchesAll, normalizeSpaces } from "../../shared/searchText.js"
import type { Message } from "../../shared/types.js"

export const SEARCH_LIMIT = 50
export const MAX_SEARCH_LIMIT = 100
export const MAX_QUERY_LENGTH = 500
export const MAX_QUERY_WORDS = 20

export interface MessageSearch {
  // Newest first; words are already folded.
  find(all: readonly Message[], words: readonly string[], limit: number): Message[]
}

// Messages never change, so each text is folded once.
export function createMessageSearch(): MessageSearch {
  const folded = new Map<string, string>()
  const foldedText = (message: Exclude<Message, { kind: "blocked" }>): string => {
    let text = folded.get(message.id)
    if (text === undefined) {
      text = fold(normalizeSpaces(message.text))
      folded.set(message.id, text)
    }
    return text
  }
  return {
    find(all, words, limit) {
      const found: Message[] = []
      for (let index = all.length - 1; index >= 0 && found.length < limit; index--) {
        const message = all[index]
        // Got6's own notes to the lead are not the owner's to find.
        if (message.kind !== "blocked" && !isGot6Note(message) && !isQuietReply(message) && matchesAll(foldedText(message), words)) found.push(message)
      }
      return found
    },
  }
}
