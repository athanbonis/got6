import { useLayoutEffect, useRef, useState } from "react"
import type { PendingPermission } from "../../src/shared/types.js"
import { CodeBlock } from "./CodeBlock.js"
import { permissionDetails } from "./permissionText.js"
import { isHandheld } from "./phoneScreen.js"
import { scrollEdges } from "./scrollEdges.js"

// The whole call an agent asks to run. On a phone a long one is cut by the screen, so it says so, and `onUnread` keeps
// Allow off until its end has been on screen. Deny never waits.
export function AskCall({ ask, className, onUnread }: { ask: PendingPermission; className: string; onUnread: (unread: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const text = permissionDetails(ask)
  const [unread, setUnread] = useState(false)
  // The call shown in full; another call starts folded again.
  const [openText, setOpenText] = useState<string | null>(null)
  const open = openText === text
  const told = useRef(onUnread)
  told.current = onUnread

  // Before paint, so Allow is never on for a moment over a cut call.
  useLayoutEffect(() => {
    const pre = box.current?.querySelector("pre")
    if (!pre) return
    let read = false
    const check = (): void => {
      if (!read && pre.clientHeight > 0) read = !scrollEdges({ start: pre.scrollTop, size: pre.clientHeight, full: pre.scrollHeight }).after
      const left = !read && isHandheld()
      setUnread(left)
      told.current(left)
    }
    check()
    pre.addEventListener("scroll", check, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check)
    observer?.observe(pre)
    return () => {
      pre.removeEventListener("scroll", check)
      observer?.disconnect()
    }
  }, [text, open])

  return (
    <div ref={box} className={`ask-call${open ? " open" : ""}${unread ? " cut" : ""}`}>
      <CodeBlock text={text} className={className} boxClassName="permission-call-box" />
      {unread && (
        <div className="ask-more">
          <span>↓ There is more. Read to the end to allow.</span>
          <button type="button" className="btn small" onClick={() => setOpenText(text)}>
            Show all
          </button>
        </div>
      )}
    </div>
  )
}
