import type { Message, TranscriptItem } from "../../shared/types.js"

// A user line in an agent's transcript is what Got6 sent: the owner's words plus any start context, lead intro,
// decisions or notes it added. Details shows only the owner's words: the longest stored prompt the line contains.
export function ownerWordsOnly(items: readonly TranscriptItem[], prompts: readonly string[]): TranscriptItem[] {
  const typed = prompts.map((text) => text.trim()).filter((text) => text !== "")
  return items.map((item) => {
    if (item.role !== "user") return item
    const match = typed.filter((text) => item.text.includes(text)).sort((a, b) => b.length - a.length)[0]
    return match === undefined || match === item.text ? item : { ...item, text: match }
  })
}

// The pane's stored prompts, in any order.
export function promptsOf(messages: readonly Message[], paneId: string): string[] {
  return messages.flatMap((message) => (message.kind === "prompt" && message.paneId === paneId ? [message.text] : []))
}
