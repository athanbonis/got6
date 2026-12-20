import { useEffect, useRef, useState } from "react"
import { ActionIcon } from "./ActionIcon.js"
import { copyText } from "./clipboard.js"
import { COPY_HINT_MS, COPY_STATUS_MS, type CopyState } from "./copyCode.js"

// Copies, then says "Copied" (or that it could not) for a moment.
export function useCopy(): { state: CopyState; copy: (text: string) => void } {
  const [state, setState] = useState<CopyState>("idle")
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = (text: string): void => {
    void copyText(text).then((copied) => {
      setState(copied ? "copied" : "failed")
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setState("idle"), copied ? COPY_STATUS_MS : COPY_HINT_MS)
    })
  }
  return { state, copy }
}

// The copy icon under a reply; a check and "Copied" for a moment after.
export function CopyButton({ state, onCopy }: { state: CopyState; onCopy: () => void }) {
  const copied = state === "copied"
  return (
    <button type="button" className="act icon-only" aria-label={copied ? "Copied" : "Copy"} title={copied ? "Copied" : "Copy"} onClick={onCopy}>
      <ActionIcon name={copied ? "check" : "copy"} size={18} />
      {copied && (
        <span className="act-note" aria-hidden="true">
          Copied
        </span>
      )}
    </button>
  )
}
