import type { RefObject } from "react"
import type { Message } from "../../src/shared/types.js"
import { BottomSheet, SheetRow } from "./BottomSheet.js"
import { formatFull } from "./format.js"
import { sheetActions, type MessageActionId, type ReplyState } from "./messageActions.js"
import { useSpeechStatus } from "./speech.js"

interface MessageSheetProps {
  message: Message
  who: string
  state: Omit<ReplyState, "speaking">
  // Read aloud and Copy already sit under the reply, as icons.
  iconsBelow: boolean
  opener: RefObject<HTMLElement | null>
  onAction: (id: MessageActionId) => void
  onClose: () => void
}

// A message's actions where there is no hover: reactions on top, then one per line.
export function MessageSheet({ message, who, state, iconsBelow, opener, onAction, onClose }: MessageSheetProps) {
  const speech = useSpeechStatus()
  const { reactions, rows } = sheetActions(message.kind, { ...state, speaking: speech.speakingId === message.id }, iconsBelow)
  const pick = (id: MessageActionId): void => {
    onClose()
    onAction(id)
  }
  return (
    <BottomSheet
      label={`Message from ${who}`}
      title={
        <>
          {who} <span className="muted">{formatFull(message.at)}</span>
        </>
      }
      opener={opener}
      onClose={onClose}
    >
      {reactions.length > 0 && (
        <div className="sheet-reactions" role="group" aria-label="React">
          {reactions.map(({ id, label, emoji, disabled }) => (
            <button key={id} type="button" className="sheet-reaction" aria-label={label} aria-pressed={emoji !== undefined && state.reactions.includes(emoji)} disabled={disabled} onClick={() => pick(id)}>
              {emoji}
            </button>
          ))}
        </div>
      )}
      {rows.map(({ id, label, icon, disabled }) => (
        <SheetRow key={id} icon={icon} label={label} disabled={disabled} onClick={() => pick(id)} />
      ))}
    </BottomSheet>
  )
}
