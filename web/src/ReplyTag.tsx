import { useEffect, useRef, useState, type RefObject } from "react"
import { isReplyUsage, type ReplyUsage } from "../../src/shared/replyUsage.js"
import { fetchReplyUsage } from "./api.js"
import { BottomSheet } from "./BottomSheet.js"
import { tap } from "./haptics.js"
import { receiptRows, tagText } from "./receiptText.js"

// What a reply cost never changes once it is written, so a found value is kept. "Nothing yet" is not kept:
// a live reply's usage can land just after the reply, so it is asked again a little later.
const known = new Map<string, ReplyUsage>()
const RETRY_MS = [4_000, 15_000]

export function useReplyUsage(messageId: string | undefined): ReplyUsage | null {
  const [usage, setUsage] = useState<ReplyUsage | null>(() => (messageId === undefined ? null : (known.get(messageId) ?? null)))
  useEffect(() => {
    if (messageId === undefined) return setUsage(null)
    const cached = known.get(messageId)
    if (cached !== undefined) return setUsage(cached)
    setUsage(null)
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = (attempt: number): void => {
      void fetchReplyUsage(messageId).then((found) => {
        if (!live) return
        if (found !== null && isReplyUsage(found)) {
          known.set(messageId, found)
          setUsage(found)
          return
        }
        const wait = RETRY_MS[attempt]
        if (wait !== undefined) timer = setTimeout(() => ask(attempt + 1), wait)
      })
    }
    ask(0)
    return () => {
      live = false
      if (timer !== undefined) clearTimeout(timer)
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
      <button ref={button} type="button" className="reply-tag" aria-haspopup="dialog" aria-label={`Receipt: ${tagText(usage)}`} onClick={() => { tap(); setOpen(true) }}>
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
