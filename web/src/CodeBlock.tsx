import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { ActionIcon } from "./ActionIcon.js"
import { copyText } from "./clipboard.js"
import { COPY_HINT_MS, COPY_STATUS_MS, codeToCopy, copyStatus, type CopyState } from "./copyCode.js"

// Selecting the code lets the owner copy it by hand when the clipboard is refused.
function selectContents(element: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function CopyCodeButton({ text, target }: { text: string; target: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<CopyState>("idle")
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async (): Promise<void> => {
    const copied = await copyText(codeToCopy(text))
    if (!copied && target.current !== null) selectContents(target.current)
    setState(copied ? "copied" : "failed")
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState("idle"), copied ? COPY_STATUS_MS : COPY_HINT_MS)
  }
  const status = copyStatus(state, navigator.platform ?? "")
  return (
    <span className={`code-copy${state === "idle" ? "" : " active"}`}>
      {status !== "" && (
        <span className="code-copy-status" aria-hidden="true">
          {status}
        </span>
      )}
      <button type="button" className="code-copy-button" aria-label="Copy code" title="Copy code" onClick={() => void copy()}>
        <ActionIcon name={state === "copied" ? "check" : "copy"} size={13} />
      </button>
      <span className="visually-hidden" role="status">
        {status}
      </span>
    </span>
  )
}

// A code block with a copy button in its top-right corner.
export function CodeBlock({ text, className, boxClassName = "", children }: { text: string; className: string; boxClassName?: string; children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  return (
    <div className={`code-box ${boxClassName}`.trim()}>
      <pre ref={ref} className={className} tabIndex={0}>
        {children ?? text}
      </pre>
      <CopyCodeButton text={text} target={ref} />
    </div>
  )
}

// Inline code over several lines, with the same button.
export function InlineCodeBox({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null)
  return (
    <span className="code-box inline">
      <code ref={ref} className="rt-code">
        {text}
      </code>
      <CopyCodeButton text={text} target={ref} />
    </span>
  )
}
