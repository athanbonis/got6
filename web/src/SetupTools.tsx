import { useEffect, useRef, useState } from "react"
import type { CheckId } from "../../src/shared/firstRun.js"
import { useOnHost } from "./onHost.js"
import { fetchCheck } from "./setupApi.js"
import { CopyCommand, SetupIcon, Spinner } from "./SetupParts.js"
import { isOfferedTag, TOOL_IDS, toolsView, type ToolCard, type ToolStates } from "./toolsView.js"
import { ToolMark } from "./ToolMark.js"
import { TOOL_MARKS } from "./toolMarks.js"

function InstallLink({ id, link }: { id: CheckId; link: string }) {
  return (
    <a className="link-button" href={link} target="_blank" rel="noopener noreferrer">
      {TOOL_MARKS[id].name} install page
    </a>
  )
}

// Git and the GitHub CLI: a card only when one needs the owner, or the optional one is not there.
function NeedsCard({ card, dark, busy, onCheck }: { card: ToolCard; dark: boolean; busy: boolean; onCheck: () => void }) {
  const onHost = useOnHost()
  const name = TOOL_MARKS[card.id].name
  const offered = card.optional && isOfferedTag(card.tag)
  return (
    <div className={offered ? "setup-card optional" : "setup-card"} role="group" aria-label={name}>
      <ToolMark id={card.id} dark={dark} size={26} />
      <div className="setup-card-body">
        <p className="setup-card-title">
          <b>{name}</b>
          <span className={offered ? "setup-optional" : "setup-needs"}>{card.tag}</span>
        </p>
        <p className="small">
          {card.text}
          {!onHost && card.command !== null && " The terminal is on the PC."}
        </p>
        <div className="setup-card-row">
          {card.command !== null && <CopyCommand command={card.command} />}
          {card.link !== null && <InstallLink id={card.id} link={card.link} />}
          <button type="button" className="btn small" aria-label={`Check ${name} again`} aria-disabled={busy || undefined} onClick={() => !busy && onCheck()}>
            {busy ? "Checking…" : "Check again"}
          </button>
        </div>
      </div>
    </div>
  )
}

// Got6's own tools on this computer: git (needed) and the GitHub CLI (optional), in one line. Checking changes nothing.
export function SetupTools({ dark }: { dark: boolean }) {
  const [states, setStates] = useState<ToolStates>({})
  // Tools being checked again; they stay until the answer is in.
  const [again, setAgain] = useState<ReadonlySet<CheckId>>(new Set())
  const line = useRef<HTMLDivElement>(null)
  const hadFocus = useRef(false)
  const check = async (id: CheckId): Promise<void> => {
    const answer = (await fetchCheck(id)) ?? "failed"
    hadFocus.current = document.activeElement?.closest(".setup-card") != null
    setStates((current) => ({ ...current, [id]: answer }))
    setAgain((current) => new Set([...current].filter((other) => other !== id)))
  }
  const checkAgain = (id: CheckId): void => {
    if (again.has(id)) return
    setAgain((current) => new Set(current).add(id))
    void check(id)
  }
  useEffect(() => {
    for (const id of TOOL_IDS) void check(id)
  }, [])
  // A card that went away took the focus with it: keep it here.
  useEffect(() => {
    if (hadFocus.current && (document.activeElement === null || document.activeElement === document.body)) line.current?.focus()
    hadFocus.current = false
  }, [states])

  const view = toolsView(states)
  return (
    <>
      <div className="ag-git" ref={line} tabIndex={-1} role="group" aria-label="Git and GitHub">
        {view.names.map(({ id }) => (
          <span key={id} className="it">
            <ToolMark id={id} dark={dark} size={18} />
            {TOOL_MARKS[id].name}
          </span>
        ))}
        {view.signedIn !== null && <span className="muted small">{view.signedIn}</span>}
        <span className={`ag-status ${view.mark === "ok" ? "ok" : view.mark === "needs" ? "need" : "busy"}`} role="status">
          {view.mark === "checking" ? <Spinner /> : <SetupIcon name={view.mark === "ok" ? "check" : "warn"} />}
          {view.say}
        </span>
      </div>
      {view.cards.map((card) => (
        <NeedsCard key={card.id} card={card} dark={dark} busy={again.has(card.id)} onCheck={() => checkAgain(card.id)} />
      ))}
    </>
  )
}
