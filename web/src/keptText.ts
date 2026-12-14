// Typed text on a device page, held outside the app so a sign-out or a scope change does not drop it.
// Memory only, for the life of the tab: pairing again here puts it back in its boxes, and the pair page shows it to copy.
export interface KeptText {
  // The app's channel and drawer boxes: useDrafts keeps its drafts in this map itself.
  drafts: Map<string, string>
  // Other boxes: the Lead's ask box, the Lead only page's box and typed card answers.
  boxes: Map<string, string>
}

export const LEAD_ASK_BOX = "lead-ask"
export const PHONE_LEAD_BOX = "phone-lead"

export function cardBox(decisionId: string): string {
  return `card:${decisionId}`
}

export function keptText(): KeptText {
  return { drafts: new Map(), boxes: new Map() }
}

export function keepBox(kept: KeptText, key: string, text: string): void {
  if (text === "") kept.boxes.delete(key)
  else kept.boxes.set(key, text)
}

// What has not been sent yet, once each, blank boxes left out.
export function unsentTexts(maps: ReadonlyArray<ReadonlyMap<string, string>>): string[] {
  const texts = maps.flatMap((map) => [...map.values()]).filter((text) => text.trim() !== "")
  return [...new Set(texts)]
}
