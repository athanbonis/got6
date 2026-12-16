import { useEffect, useRef, useState } from "react"
import type { HooksView } from "../../src/shared/firstRun.js"
import { plural } from "../../src/shared/foundProjects.js"
import { hooksText } from "./firstRun.js"
import { applyHooks } from "./setupApi.js"
import { CopyCommand, Fold } from "./SetupParts.js"

export interface HooksFound {
  view: HooksView
  // This computer's owner has to run the clean-up in a terminal.
  manual: boolean
}

// Older versions added hooks and a status line to the Claude Code settings. This lists them and removes them, but only
// after "Yes, remove". Shown only when such entries were found.
export function SetupCleanup({ found, onCleaned }: { found: HooksFound; onCleaned: () => void }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(found.view)
  const [phase, setPhase] = useState<"idle" | "confirm" | "running">("idle")
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const start = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const line = useRef<HTMLParagraphElement>(null)
  const focusNext = useRef<"start" | "cancel" | "line" | null>(null)
  useEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next !== null) ({ start, cancel, line })[next].current?.focus()
  })

  const run = async (): Promise<void> => {
    if (phase === "running") return
    setPhase("running")
    const applied = await applyHooks()
    focusNext.current = "line"
    setPhase("idle")
    if (!applied.ok) return setResult({ ok: false, text: applied.detail })
    setView(applied.view)
    setResult({ ok: true, text: applied.lines.join(" ") || hooksText(applied.view.state) })
    if (applied.view.state === "clean") onCleaned()
  }

  const summary = view.state === "found" ? `${plural(view.items.length, "old entry", "old entries")} in your Claude Code settings` : hooksText(view.state)
  return (
    <Fold title="Clean up" summary={summary} open={open} onOpen={setOpen}>
      {view.state === "found" && (
        <>
          <p className="small">{hooksText("found")}</p>
          <ul className="small setup-entries">
            {view.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      )}
      {result !== null && (
        <p ref={line} tabIndex={-1} className={result.ok ? "small" : "inline-error"} role={result.ok ? "status" : "alert"}>
          {result.text}
        </p>
      )}
      {view.state === "found" && found.manual && (
        <p className="small">
          To remove them, run this in a terminal: <CopyCommand command="got6 setup" />
        </p>
      )}
      {view.state === "found" &&
        !found.manual &&
        (phase === "idle" ? (
          <p className="setup-card-row">
            <button
              ref={start}
              type="button"
              className="btn"
              onClick={() => {
                focusNext.current = "cancel"
                setPhase("confirm")
              }}
            >
              Remove them…
            </button>
          </p>
        ) : (
          <div className="setup-card-row">
            <span className="small setup-wide">This changes your Claude Code settings; a backup is made first. Go ahead?</span>
            <button type="button" className="btn" aria-disabled={phase === "running" || undefined} onClick={() => void run()}>
              {phase === "running" ? "Removing…" : "Yes, remove"}
            </button>
            <button
              ref={cancel}
              type="button"
              className="btn"
              aria-disabled={phase === "running" || undefined}
              onClick={() => {
                if (phase === "running") return
                focusNext.current = "start"
                setPhase("idle")
              }}
            >
              Cancel
            </button>
          </div>
        ))}
    </Fold>
  )
}
