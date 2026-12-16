import { useEffect, useRef, useState } from "react"
import { ALL_CHECK_IDS, type SetupCheckId } from "../../src/shared/firstRun.js"
import { InstallControl } from "./SetupInstall.js"
import { installUi, isToolId, type InstallUi } from "./installView.js"
import { useInstall } from "./useInstall.js"
import { useOnHost } from "./onHost.js"
import { fetchCheck } from "./setupApi.js"
import { CopyCommand, SetupIcon, Spinner } from "./SetupParts.js"
import { ALL_PENDING, toolsView, type OptionalTool, type ToolCard, type ToolStates } from "./setupTools.js"
import { ToolMark } from "./ToolMark.js"
import { TOOL_MARKS } from "./toolMarks.js"

function InstallLink({ id, link }: { id: SetupCheckId; link: string }) {
  return (
    <a className="link-button" href={link} target="_blank" rel="noopener noreferrer">
      {TOOL_MARKS[id].name} install page
    </a>
  )
}

interface InstallProps {
  ui: (id: SetupCheckId, missing: boolean) => InstallUi
  start: (id: SetupCheckId) => void
  cancel: () => void
}

// Install shows its own command, so the plain one is left out while it does.
const showsCommand = (ui: InstallUi): boolean => ui.kind === "offer" || ui.kind === "copy" || ui.kind === "ended"

function NeedsCard({ card, dark, busy, onCheck, install }: { card: ToolCard; dark: boolean; busy: boolean; onCheck: () => void; install: InstallProps }) {
  const onHost = useOnHost()
  const name = TOOL_MARKS[card.id].name
  const ui = install.ui(card.id, card.missing)
  const own = ui.kind !== "none" && ui.kind !== "link"
  return (
    <div className="setup-card" role="group" aria-label={name}>
      <ToolMark id={card.id} dark={dark} size={26} />
      <div className="setup-card-body">
        <p className="setup-card-title">
          <b>{name}</b>
          <span className="setup-needs">{card.tag}</span>
        </p>
        <p className="small">
          {own ? card.lead : card.text}
          {!onHost && card.command !== null && " The terminal is on the PC."}
        </p>
        <div className="setup-card-row">
          {card.command !== null && !(own && showsCommand(ui)) && ui.kind !== "running" && ui.kind !== "done" && <CopyCommand command={card.command} />}
          {card.link !== null && ui.kind === "none" && <InstallLink id={card.id} link={card.link} />}
          <button type="button" className="btn small" aria-label={`Check ${name} again`} aria-disabled={busy || undefined} onClick={() => !busy && onCheck()}>
            {busy ? "Checking…" : "Check again"}
          </button>
        </div>
        {isToolId(card.id) && <InstallControl tool={card.id} name={name} ui={ui} onStart={() => install.start(card.id)} onCancel={install.cancel} />}
      </div>
    </div>
  )
}

function OptionalRow({ tool, dark, checking, onCheck, install }: { tool: OptionalTool; dark: boolean; checking: boolean; onCheck: () => void; install: InstallProps }) {
  const name = TOOL_MARKS[tool.id].name
  const ui = install.ui(tool.id, tool.missing)
  const own = ui.kind !== "none" && ui.kind !== "link"
  return (
    <li>
      <ToolMark id={tool.id} dark={dark} size={18} />
      <b>{name}</b>
      <span className="muted small">{tool.text}</span>
      <span className={tool.command !== null && !own ? "setup-optional-acts own-line" : "setup-optional-acts"}>
        {tool.command !== null && !own && <CopyCommand command={tool.command} />}
        {tool.link !== null && ui.kind === "none" && <InstallLink id={tool.id} link={tool.link} />}
        {tool.again && ui.kind !== "running" && (
          <button type="button" className="link-button" aria-label={`Check ${name} again`} aria-disabled={checking || undefined} onClick={onCheck}>
            {checking ? "Checking…" : "Check again"}
          </button>
        )}
      </span>
      {isToolId(tool.id) && <InstallControl tool={tool.id} name={name} ui={ui} onStart={() => install.start(tool.id)} onCancel={install.cancel} />}
    </li>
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

  const onHost = useOnHost()
  const install = useInstall((tool) => void check(tool))
  const installProps: InstallProps = {
    ui: (id, missing) => installUi(install.view, id, missing, onHost, Date.now()),
    start: (id) => isToolId(id) && void install.start(id),
    cancel: () => void install.cancel(),
  }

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
              <OptionalRow key={tool.id} tool={tool} dark={dark} checking={again.has(tool.id)} onCheck={() => checkAgain(tool.id)} install={installProps} />
            ))}
          </ul>
        </div>
      </details>
      {view.cards.map((card) => (
        <NeedsCard key={card.id} card={card} dark={dark} busy={again.has(card.id)} onCheck={() => checkAgain(card.id)} install={installProps} />
      ))}
    </section>
  )
}
