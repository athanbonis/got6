import { useEffect, useRef, useState } from "react"
import { ALL_CHECK_IDS, type SetupCheckId } from "../../src/shared/firstRun.js"
import { useOnHost } from "./onHost.js"
import { fetchCheck } from "./setupApi.js"
import { CopyCommand, SetupIcon, Spinner } from "./SetupParts.js"
import { ALL_PENDING, toolsView, type ToolCard, type ToolStates } from "./setupTools.js"
import { ToolMark } from "./ToolMark.js"
import { TOOL_MARKS } from "./toolMarks.js"

function InstallLink({ id, link }: { id: SetupCheckId; link: string }) {
  return (
    <a className="link-button" href={link} target="_blank" rel="noopener noreferrer">
      {TOOL_MARKS[id].name} install page
    </a>
  )
}

function NeedsCard({ card, dark, busy, onCheck }: { card: ToolCard; dark: boolean; busy: boolean; onCheck: () => void }) {
  const onHost = useOnHost()
  const name = TOOL_MARKS[card.id].name
  return (
    <div className="setup-card" role="group" aria-label={name}>
      <ToolMark id={card.id} dark={dark} size={26} />
      <div className="setup-card-body">
        <p className="setup-card-title">
          <b>{name}</b>
          <span className="setup-needs">{card.tag}</span>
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

// What Got6 needs on this computer. Checking changes nothing.
export function SetupTools({ dark }: { dark: boolean }) {
  const [states, setStates] = useState<ToolStates>(ALL_PENDING)
  // Tools being checked again; they stay until the answer is in.
  const [again, setAgain] = useState<ReadonlySet<SetupCheckId>>(new Set())
  const summary = useRef<HTMLElement>(null)
  const hadFocus = useRef(false)
  const check = async (id: SetupCheckId): Promise<void> => {
    const answer = (await fetchCheck(id)) ?? "failed"
    hadFocus.current = document.activeElement?.closest(".setup-card, .setup-optional") != null
    setStates((current) => ({ ...current, [id]: answer }))
    setAgain((current) => new Set([...current].filter((other) => other !== id)))
  }
  const checkAgain = (id: SetupCheckId): void => {
    if (again.has(id)) return
    setAgain((current) => new Set(current).add(id))
    void check(id)
  }
  useEffect(() => {
    for (const id of ALL_CHECK_IDS) void check(id)
  }, [])
  // A card or link that went away took the focus with it: keep it in this section.
  useEffect(() => {
    if (hadFocus.current && (document.activeElement === null || document.activeElement === document.body)) summary.current?.focus()
    hadFocus.current = false
  }, [states])

  const view = toolsView(states)
  return (
    <section className="setup-sec">
      <details className="setup-tools">
        <summary ref={summary}>
          <span className="setup-tools-title">
            {view.mark === "checking" ? <Spinner /> : <SetupIcon name={view.mark === "ok" ? "check" : "warn"} className={view.mark === "ok" ? "setup-ok" : "setup-needs"} />}
            <b>Check your tools</b>
            <span className="visually-hidden" role="status">
              {view.say}
            </span>
          </span>
          <ul className="setup-names" aria-label={view.mark === "checking" ? "Tools" : "Ready"}>
            {view.names.map(({ id, busy }) => (
              <li key={id}>
                {busy ? <Spinner /> : <ToolMark id={id} dark={dark} size={18} />}
                {TOOL_MARKS[id].name}
                {busy && <span className="visually-hidden"> checking</span>}
              </li>
            ))}
          </ul>
          <span className="setup-more">
            {view.optional.length} optional tools
            <SetupIcon name="chevron" className="setup-chev" />
          </span>
        </summary>
        <div className="setup-optional">
          {view.signedIn !== null && <p className="muted small">{view.signedIn}</p>}
          <ul>
            {view.optional.map((tool) => (
              <li key={tool.id}>
                <ToolMark id={tool.id} dark={dark} size={18} />
                <b>{TOOL_MARKS[tool.id].name}</b>
                <span className="muted small">{tool.text}</span>
                <span className={tool.command !== null ? "setup-optional-acts own-line" : "setup-optional-acts"}>
                  {tool.command !== null && <CopyCommand command={tool.command} />}
                  {tool.link !== null && <InstallLink id={tool.id} link={tool.link} />}
                  {tool.again && (
                    <button type="button" className="link-button" aria-label={`Check ${TOOL_MARKS[tool.id].name} again`} aria-disabled={again.has(tool.id) || undefined} onClick={() => checkAgain(tool.id)}>
                      {again.has(tool.id) ? "Checking…" : "Check again"}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </details>
      {view.cards.map((card) => (
        <NeedsCard key={card.id} card={card} dark={dark} busy={again.has(card.id)} onCheck={() => checkAgain(card.id)} />
      ))}
    </section>
  )
}
