// Per chat, the files its messages showed as preview chips, over the whole history, not only the pages a phone loaded.
// A reply whose turn wrote one of them stores it as updated, and the chat shows that chip again under the reply.
import { chipTargets, fileKey } from "../../shared/previewChips.js"
import type { Message } from "../../shared/types.js"

export interface PreviewedFiles {
  // all: the store's messages before this reply; they only grow, so each is read once.
  updatedFor(all: readonly Message[], paneId: string, text: string, wrote: readonly string[]): string[]
}

export function createPreviewedFiles(): PreviewedFiles {
  // Pane → file key → the first chip that showed it, as that chip opens it.
  const shown = new Map<string, Map<string, string>>()
  let read = 0

  function note(message: Message): void {
    // A quiet reply is never shown, so neither are its chips.
    if ((message.kind !== "reply" && message.kind !== "prompt") || (message.kind === "reply" && message.quiet === true)) return
    let files = shown.get(message.paneId)
    if (files === undefined) shown.set(message.paneId, (files = new Map()))
    for (const target of [...chipTargets(message.text), ...(message.kind === "reply" ? (message.updated ?? []) : [])]) {
      const key = fileKey(target)
      if (!files.has(key)) files.set(key, target)
    }
  }

  return {
    updatedFor(all, paneId, text, wrote) {
      // Started again from the top if the list got shorter (another store).
      if (all.length < read) {
        shown.clear()
        read = 0
      }
      for (; read < all.length; read++) note(all[read])
      if (wrote.length === 0) return []
      const files = shown.get(paneId)
      // A file the reply names has its own chip already.
      const own = new Set(chipTargets(text).map(fileKey))
      const out: string[] = []
      for (const file of wrote) {
        const key = fileKey(file)
        const earlier = own.has(key) ? undefined : files?.get(key)
        if (earlier !== undefined && !out.includes(earlier)) out.push(earlier)
      }
      return out
    },
  }
}
