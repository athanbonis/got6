import { useRef, useState, type KeyboardEvent } from "react"
import { MAX_EMOJI } from "../../src/shared/emoji.js"
import { EMOJI_CHOICES, EMOJI_COLUMNS, emojiGridStep, isEmojiChoice } from "./emojiGrid.js"

interface EmojiPickerProps {
  value: string
  onChange: (emoji: string) => void
  disabled?: boolean
}

// Arrows move through the grid, Enter or a click picks; one cell is in the tab order.
export function EmojiPicker({ value, onChange, disabled }: EmojiPickerProps) {
  const [other, setOther] = useState(() => (isEmojiChoice(value) ? "" : value))
  const [focus, setFocus] = useState(() => Math.max(EMOJI_CHOICES.indexOf(value), 0))
  const cells = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = emojiGridStep(focus, event.key, EMOJI_CHOICES.length, EMOJI_COLUMNS)
    if (next === null) return
    event.preventDefault()
    setFocus(next)
    cells.current[next]?.focus()
  }
  const pick = (emoji: string): void => {
    setOther("")
    onChange(emoji)
  }

  return (
    <fieldset className="emoji-picker" disabled={disabled}>
      <legend className="small">Emoji</legend>
      <button type="button" className={`emoji-none${value === "" ? " chosen" : ""}`} aria-pressed={value === ""} onClick={() => pick("")}>
        None
      </button>
      <div className="emoji-grid" role="group" aria-label="Emoji choices" onKeyDown={onKeyDown}>
        {EMOJI_CHOICES.map((emoji, index) => (
          <button
            key={emoji}
            ref={(cell) => {
              cells.current[index] = cell
            }}
            type="button"
            className={`emoji-cell${value === emoji ? " chosen" : ""}`}
            aria-pressed={value === emoji}
            tabIndex={index === focus ? 0 : -1}
            onFocus={() => setFocus(index)}
            onClick={() => pick(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
      <label className="emoji-other">
        <span className="small">Other</span>
        <input
          className="field"
          value={other}
          maxLength={MAX_EMOJI}
          placeholder="Type or paste one emoji"
          onChange={(event) => {
            setOther(event.target.value)
            onChange(event.target.value)
          }}
        />
      </label>
    </fieldset>
  )
}
