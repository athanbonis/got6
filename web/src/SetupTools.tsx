import { useEffect, useRef, useState } from "react"
import { ALL_CHECK_IDS, type SetupCheckId } from "../../src/shared/firstRun.js"
import { InstallControl, SignIn } from "./SetupInstall.js"
import { createReturnWatch, installUi, isToolId, type InstallUi } from "./installView.js"
import { useInstall } from "./useInstall.js"
import { useOnHost } from "./onHost.js"
import { fetchCheck } from "./setupApi.js"
import { CopyCommand, SetupIcon, Spinner } from "./SetupParts.js"
import { AGENT_IDS, ALL_PENDING, knownSignedIn, toolsView, type ChoiceRow, type OptionalTool, type ToolCard, type ToolStates } from "./setupTools.js"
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
  // A finished install has its own place (SignInCard), so a row never gets "done".
  ui: (id: SetupCheckId, missing: boolean) => InstallUi
  problem: (id: SetupCheckId) => string | null
  start: (id: SetupCheckId) => void
  cancel: () => void
}

// Install shows its own command, so the plain one is left out while it does.
const showsCommand = (ui: InstallUi): boolean => ui.kind === "offer" || ui.kind === "copy" || ui.kind === "ended"

function Control({ id, ui, install }: { id: SetupCheckId; ui: InstallUi; install: InstallProps }) {
  if (!isToolId(id)) return null
  return <InstallControl tool={id} name={TOOL_MARKS[id].name} ui={ui} problem={install.problem(id)} onStart={() => install.start(id)} onCancel={install.cancel} />
}

// Git and the GitHub CLI: a card only when one needs the owner.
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

// No agent yet: one block, the three as choices. One is enough.
function ChoiceBlock({ rows, dark, again, onCheck, install }: { rows: ChoiceRow[]; dark: boolean; again: ReadonlySet<SetupCheckId>; onCheck: (id: SetupCheckId) => void; install: InstallProps }) {
  return (
    <div className="setup-card setup-choice" role="group" aria-label="Choose an agent">
      <SetupIcon name="warn" className="setup-needs" />
      <div className="setup-card-body">
        <p className="setup-card-title">
          <b>Choose an agent to start with</b>
          <span className="muted small">One is enough.</span>
        </p>
        <ul className="setup-choice-rows">
          {rows.map((row) => {
            const name = TOOL_MARKS[row.id].name
            const ui = install.ui(row.id, row.missing)
            const own = ui.kind !== "none" && ui.kind !== "link"
            return (
              <li key={row.id}>
                <ToolMark id={row.id} dark={dark} size={20} />
                <div className="setup-choice-main">
                  <p className="setup-choice-line">
                    <b>{name}</b>
                    {row.tag !== null && <span className="setup-needs small">{row.tag}</span>}
                    <span className="muted small">{row.line}</span>
                    {row.again && (
                      <button type="button" className="link-button" aria-label={`Check ${name} again`} aria-disabled={again.has(row.id) || undefined} onClick={() => !again.has(row.id) && onCheck(row.id)}>
                        {again.has(row.id) ? "Checking…" : "Check again"}
                      </button>
                    )}
                  </p>
                  {row.command !== null && !(own && showsCommand(ui)) && ui.kind !== "running" && <CopyCommand command={row.command} />}
                  {row.link !== null && ui.kind === "none" && <InstallLink id={row.id} link={row.link} />}
                  <Control id={row.id} ui={ui} install={install} />
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

// An agent was just installed: sign-in is the next step, in the main view.
function SignInCard({ id, dark, onOpened }: { id: SetupCheckId; dark: boolean; onOpened: (tool: SetupCheckId) => void }) {
  if (!isToolId(id)) return null
  return (
    <div className="setup-card" role="group" aria-label={TOOL_MARKS[id].name}>
      <ToolMark id={id} dark={dark} size={26} />
      <div className="setup-card-body">
        <div className="setup-install">
          <SignIn tool={id} name={TOOL_MARKS[id].name} onOpened={onOpened} />
        </div>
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
      <Control id={tool.id} ui={ui} install={install} />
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

  // After a sign-in window opened: look at that tool again when the owner comes back. Read-only, once per return.
  const watch = useRef(createReturnWatch())
  useEffect(() => {
    const away = (): void => watch.current.away()
    const back = (): void => {
      for (const tool of watch.current.back()) void check(tool)
    }
    const visibility = (): void => (document.visibilityState === "visible" ? back() : away())
    window.addEventListener("blur", away)
    window.addEventListener("focus", back)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      window.removeEventListener("blur", away)
      window.removeEventListener("focus", back)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [])

  const onHost = useOnHost()
  const install = useInstall((tool) => void check(tool))
  const now = Date.now()
  const rawUi = (id: SetupCheckId, missing: boolean): InstallUi => installUi(install.view, id, missing, onHost, now, knownSignedIn(states[id]))
  const justInstalled = AGENT_IDS.filter((id) => rawUi(id, false).kind === "done")
  const installProps: InstallProps = {
    ui: (id, missing) => {
      const ui = rawUi(id, missing)
      return ui.kind === "done" ? { kind: "none" } : ui
    },
    problem: (id) => (install.problem?.tool === id ? install.problem.text : null),
    start: (id) => isToolId(id) && void install.start(id),
    cancel: () => void install.cancel(),
  }

  const view = toolsView(states, justInstalled)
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
      {view.choice !== null && <ChoiceBlock rows={view.choice} dark={dark} again={again} onCheck={checkAgain} install={installProps} />}
      {view.signIn.map((id) => (
        <SignInCard key={id} id={id} dark={dark} onOpened={(tool) => isToolId(tool) && watch.current.opened(tool)} />
      ))}
      {view.cards.map((card) => (
        <NeedsCard key={card.id} card={card} dark={dark} busy={again.has(card.id)} onCheck={() => checkAgain(card.id)} />
      ))}
    </section>
  )
}
