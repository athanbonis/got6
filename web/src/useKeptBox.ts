import { createContext, useCallback, useContext, useState } from "react"
import { keepBox, keptText, type KeptText } from "./keptText.js"

// Where boxes keep typed text: this page's own map, or on a device page the one that outlives the app.
export const KeptTextContext = createContext<KeptText>(keptText())

// A text box whose text outlives the box: a card that comes back after a refusal, or a device that was signed out,
// finds it again. "" clears it. Written at once, not in an effect, so a box that is closing can't put old text back.
export function useKeptBox(key: string): [string, (text: string) => void] {
  const kept = useContext(KeptTextContext)
  const [text, setText] = useState(() => kept.boxes.get(key) ?? "")
  const set = useCallback(
    (next: string): void => {
      keepBox(kept, key, next)
      setText(next)
    },
    [kept, key],
  )
  return [text, set]
}
