import { LEAD_REACTION_EMOJIS, type LeadReactionEmoji } from "./types.js"

// A marker line may also hold the reaction emojis the lead sometimes types beside it, in any order and spacing.
// The emojis typed beside the marker, in a fixed order; null when the text is anything more than that.
export function markerEmojis(text: string, marker: string): LeadReactionEmoji[] | null {
  // An emoji may carry a variation selector or a skin tone.
  let rest = text.toLowerCase().replace(/[\u{FE0F}\u{1F3FB}-\u{1F3FF}]/gu, "")
  const found = LEAD_REACTION_EMOJIS.filter((emoji) => rest.includes(emoji))
  for (const emoji of found) rest = rest.replaceAll(emoji, " ")
  return rest.trim() === marker ? found : null
}
