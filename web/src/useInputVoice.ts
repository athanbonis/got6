import type { RefObject } from "react"
import { applyEdit } from "./composeFormat.js"
import { useVoice, type Voice } from "./useVoice.js"

// Voice for a plain one-line input that keeps its text in the owner's state.
export function useInputVoice(input: RefObject<HTMLInputElement | null>, setText: (text: string) => void): Voice {
  return useVoice({
    getField: () => {
      const element = input.current
      if (element === null) return null
      const end = element.value.length
      return { value: element.value, start: element.selectionStart ?? end, end: element.selectionEnd ?? end }
    },
    apply: (edit) => {
      const element = input.current
      if (element === null) return
      setText(applyEdit(element.value, edit))
      // Once the new text is in the box, the caret goes after the transcript.
      requestAnimationFrame(() => input.current?.setSelectionRange(edit.selectionStart, edit.selectionEnd))
    },
  })
}
