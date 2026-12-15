import { useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import type { FormatStyle } from "./composeFormat.js"

interface Button {
  style: FormatStyle
  label: string
  keys: string
  aria: string
  icon: ReactNode
}

const LIST_ICON = (numbered: boolean): ReactNode => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M6 4h8M6 8h8M6 12h8" />
    {numbered ? (
      <text x="0" y="14" fontSize="5" fill="currentColor" stroke="none">
        <tspan x="0.5" y="5.5">1</tspan>
        <tspan x="0.5" y="9.5">2</tspan>
        <tspan x="0.5" y="13.5">3</tspan>
      </text>
    ) : (
      <path d="M2 4h.01M2 8h.01M2 12h.01" strokeWidth="2.5" />
    )}
  </svg>
)

const LINK_ICON: ReactNode = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1" />
  </svg>
)

const BUTTONS: readonly Button[] = [
  { style: "bold", label: "Bold", keys: "Ctrl+B", aria: "Control+B", icon: <b>B</b> },
  { style: "italic", label: "Italic", keys: "Ctrl+I", aria: "Control+I", icon: <i>I</i> },
  { style: "strike", label: "Strikethrough", keys: "Ctrl+Shift+X", aria: "Control+Shift+X", icon: <s>S</s> },
  { style: "code", label: "Code", keys: "Ctrl+E", aria: "Control+E", icon: <code>{"</>"}</code> },
  { style: "link", label: "Link", keys: "Ctrl+K", aria: "Control+K", icon: LINK_ICON },
  { style: "bullet", label: "Bulleted list", keys: "Ctrl+Shift+8", aria: "Control+Shift+8", icon: LIST_ICON(false) },
  { style: "numbered", label: "Numbered list", keys: "Ctrl+Shift+7", aria: "Control+Shift+7", icon: LIST_ICON(true) },
]

// The phone's row over selected text: typing "- " or "1. " starts a list there.
export const SELECTION_STYLES: readonly FormatStyle[] = ["bold", "italic", "strike", "code", "link"]

const STEP: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 }

export function FormatBar({ active, disabled, onFormat, aside, only }: { active: ReadonlySet<FormatStyle>; disabled: boolean; onFormat: (style: FormatStyle) => void; aside?: ReactNode; only?: readonly FormatStyle[] }) {
  const shown = only === undefined ? BUTTONS : BUTTONS.filter((button) => only.includes(button.style))
  const [current, setCurrent] = useState(0)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const move = (index: number): void => {
    setCurrent(index)
    buttons.current[index]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = STEP[event.key]
    if (step !== undefined) move((current + step + shown.length) % shown.length)
    else if (event.key === "Home") move(0)
    else if (event.key === "End") move(shown.length - 1)
    else return
    event.preventDefault()
  }
  const bar = (
    <div className="format-bar" role="toolbar" aria-label="Formatting" onKeyDown={onKeyDown}>
      {shown.map((button, index) => (
        <button
          key={button.style}
          ref={(element) => {
            buttons.current[index] = element
          }}
          type="button"
          className="icon-btn format-btn"
          tabIndex={index === current ? 0 : -1}
          aria-label={button.label}
          aria-pressed={active.has(button.style)}
          aria-keyshortcuts={button.aria}
          title={`${button.label} (${button.keys})`}
          disabled={disabled}
          // Keeps the caret and selection in the message box.
          onMouseDown={(event) => event.preventDefault()}
          onFocus={() => setCurrent(index)}
          onClick={() => onFormat(button.style)}
        >
          {button.icon}
        </button>
      ))}
    </div>
  )
  // An aside (the Lead's "Where we stand?") shares the row at its right, outside the toolbar's arrow keys.
  if (!aside) return bar
  return (
    <div className="format-row">
      {bar}
      {aside}
    </div>
  )
}
