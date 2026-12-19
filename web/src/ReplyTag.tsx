import { useEffect, useRef, useState, type RefObject } from "react"
import { isReplyUsage, type ReplyUsage } from "../../src/shared/replyUsage.js"
import { fetchReplyUsage } from "./api.js"
import { BottomSheet } from "./BottomSheet.js"
import { receiptRows, tagText } from "./receiptText.js"

// What a reply cost never changes once it is written: fetched once per reply, null (no tag) kept too.
const known = new Map<string, ReplyUsage | null>()

export function useReplyUsage(messageId: string | undefined): ReplyUsage | null {
  const [usage, setUsage] = useState<ReplyUsage | null>(() => (messageId === undefined ? null : (known.get(messageId) ?? null)))
  useEffect(() => {
    if (messageId === undefined) return setUsage(null)
    if (known.has(messageId)) return setUsage(known.get(messageId) ?? null)
    let live = true
    void fetchReplyUsage(messageId).then((found) => {
      if (found !== null && !isReplyUsage(found)) return
      known.set(messageId, found)
      if (live) setUsage(found)
    })
    return () => {
      live = false
    }
  }, [messageId])
  return usage
}

// The quiet tag under a lead reply; a tap opens the receipt. No measured usage: no tag.
export function ReplyTag({ messageId }: { messageId: string }) {
  const usage = useReplyUsage(messageId)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (usage === null) return null
  return (
    <>
      <button ref={button} type="button" className="reply-tag" aria-haspopup="dialog" aria-label={`Receipt: ${tagText(usage)}`} onClick={() => setOpen(true)}>
        {tagText(usage)}
      </button>
      {open && <Receipt usage={usage} opener={button} onClose={() => setOpen(false)} />}
    </>
  )
}

function Receipt({ usage, opener, onClose }: { usage: ReplyUsage; opener: RefObject<HTMLElement | null>; onClose: () => void }) {
  return (
    <BottomSheet label="Receipt" title="Receipt" opener={opener} onClose={onClose}>
      <div className="rc">
        <table>
          <tbody>
            {receiptRows(usage).map((row) => (
              <tr key={row.label}>
                <td>{row.strong === true ? <b>{row.label}</b> : row.label}</td>
                <td className={row.muted === true ? "muted" : undefined}>
                  {row.strong === true ? <b>{row.value}</b> : row.value}
                  {row.note !== undefined && <span className="muted"> {row.note}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">Saved needs a baseline run of the same turn; none is measured yet.</p>
      </div>
    </BottomSheet>
  )
}
