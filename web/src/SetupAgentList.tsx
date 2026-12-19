import { useId, useLayoutEffect, useRef, type ClipboardEvent } from "react"
import type { AgentChoice } from "../../src/shared/agentChoices.js"
import type { InstallUi } from "./installView.js"
import { useOnHost } from "./onHost.js"
import { agentLines, fieldNames, markOf, programOf, statusOf, toolOf } from "./setupAgents.js"
import {
  ADDRESS_EXAMPLE,
  ADDRESS_LABEL,
  AGENTS_FAILED,
  AGENTS_HINT,
  AGENTS_LOADING,
  AGENTS_TITLE,
  BETA_CHIP,
  INSTALL_PAGE,
  INSTALL_PAGE_LEAD,
  installText,
  KEY_EXAMPLE,
  KEY_HELP,
  KEY_LABEL,
  ON_THE_PC,
  PROVIDER_BETA,
  providerNeeds,
  runsThrough,
  signedInAs,
  signInText,
  STATUS,
} from "./setupAgentsText.js"
import { InstallControl, SignIn } from "./SetupInstall.js"
import { CopyCommand, SetupIcon, Spinner } from "./SetupParts.js"
import { SetupTools } from "./SetupTools.js"
import { ToolMark } from "./ToolMark.js"
import type { FieldName, SetupAgents as Agents } from "./useSetupAgents.js"

interface RowProps {
  choice: AgentChoice
  agents: Agents
}

const FIELD_TEXT: Record<FieldName, { label: string; example: string }> = { baseUrl: { label: ADDRESS_LABEL, example: ADDRESS_EXAMPLE }, keyEnv: { label: KEY_LABEL, example: KEY_EXAMPLE } }

function Again({ choice, agents }: RowProps) {
  const busy = agents.checking.has(choice.id)
  return (
    <button type="button" className="btn small" aria-label={`Check ${choice.label} again`} aria-disabled={busy || undefined} onClick={() => agents.check(choice.id)}>
      {busy ? STATUS.checking : "Check again"}
    </button>
  )
}

// What the owner has to do themselves: the server's own line, its command and its page.
function ByHand({ choice, agents }: RowProps) {
  const onHost = useOnHost()
  return (
    <>
      <p>{[choice.text, choice.fix, !onHost && choice.command !== null ? ON_THE_PC : null].filter((part) => part !== null).join(" ")}</p>
      <div className="ag-acts">
        {choice.command !== null && <CopyCommand command={choice.command} />}
        {choice.link !== null && (
          <a className="link-button" href={choice.link} target="_blank" rel="noopener noreferrer">
            Install page
          </a>
        )}
        <Again choice={choice} agents={agents} />
      </div>
    </>
  )
}

function nameOf(choice: AgentChoice, agents: Agents): string | null {
  const program = programOf(choice, agents.engine)
  return program === null ? null : (agents.choices.find((other) => other.id === program)?.label ?? program)
}

function Install({ choice, agents, ui }: RowProps & { ui: InstallUi }) {
  const tool = toolOf(choice, agents.engine)
  if (tool === null) return null
  const name = nameOf(choice, agents) ?? choice.label
  const page = (
    <>
      {installText(name)}
      {choice.link !== null && (
        <>
          {" "}
          {INSTALL_PAGE_LEAD}{" "}
          <a className="link" href={choice.link} target="_blank" rel="noopener noreferrer">
            {INSTALL_PAGE}
          </a>
          .
        </>
      )}
    </>
  )
  const text = choice.kind === "provider" ? choice.text : page
  return (
    <InstallControl tool={tool} name={name} ui={ui} text={text} problem={agents.installProblem(tool)} onStart={() => agents.install(tool)} onCancel={agents.cancelInstall}>
      <Again choice={choice} agents={agents} />
    </InstallControl>
  )
}

// Only the name of the variable that holds the key, never the key: a pasted one is refused before it is in the box.
function Fields({ choice, agents }: RowProps) {
  const id = useId()
  const values = agents.fields(choice.id)
  const dirty = agents.dirty(choice.id)
  const issue = agents.issue(choice.id)
  const saving = agents.savingFields.has(choice.id)
  const program = nameOf(choice, agents)
  const paste = (field: FieldName) => (event: ClipboardEvent<HTMLInputElement>) => {
    if (agents.look(choice.id, field, event.clipboardData.getData("text"))) event.preventDefault()
  }
  return (
    <form
      className="ag-form"
      onSubmit={(event) => {
        event.preventDefault()
        void agents.saveFields(choice.id)
      }}
    >
      <p>{program === null ? choice.text : providerNeeds(program)}</p>
      <div className="ag-fields">
        {fieldNames(choice.provider).map((field) => {
          const bad = issue?.field === field
          return (
            <div key={field} className="ag-field">
              <label htmlFor={`${id}-${field}`}>{FIELD_TEXT[field].label}</label>
              <input
                id={`${id}-${field}`}
                className="field"
                value={values[field]}
                placeholder={FIELD_TEXT[field].example}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-invalid={bad}
                aria-describedby={bad ? `${id}-issue` : `${id}-help`}
                onChange={(event) => agents.type(choice.id, field, event.target.value)}
                onPaste={paste(field)}
                onBlur={(event) => agents.look(choice.id, field, event.target.value)}
              />
            </div>
          )
        })}
      </div>
      {issue !== null ? (
        <p className="setup-failed" id={`${id}-issue`} role="alert">
          {issue.text}
        </p>
      ) : (
        !dirty && choice.provider !== null && choice.provider.keyEnv !== "" && <p className="ag-warn">{[choice.text, choice.provider.keyPresent ? null : choice.fix].filter((part) => part !== null).join(" ")}</p>
      )}
      <p className="muted" id={`${id}-help`}>
        {KEY_HELP}
      </p>
      <div className="ag-acts">
        <button type="submit" className="btn small primary" aria-label={`Save ${choice.label}`} aria-disabled={saving || undefined}>
          {saving ? "Saving…" : "Save"}
        </button>
        <Again choice={choice} agents={agents} />
      </div>
    </form>
  )
}

// What a picked row says or needs, under its line.
function Body({ choice, agents, ui }: RowProps & { ui: InstallUi }) {
  const onHost = useOnHost()
  const tool = toolOf(choice, agents.engine)
  const signIn = choice.kind === "agent" && tool !== null && onHost ? tool : null
  const account = agents.accounts.get(choice.id)
  const program = nameOf(choice, agents)
  if (ui.kind === "running") {
    return (
      <div className="ag-panel">
        <Install choice={choice} agents={agents} ui={ui} />
      </div>
    )
  }
  if (choice.provider !== null && (choice.state === "needs-config" || agents.dirty(choice.id))) {
    return (
      <div className="ag-panel">
        <Fields choice={choice} agents={agents} />
      </div>
    )
  }
  if (choice.state === "ready") {
    const lines = choice.provider === null ? [...(account === undefined ? [] : [signedInAs(account)]), ...agentLines(choice)] : [program === null ? choice.text : runsThrough(program, choice.provider.keyEnv), ...agentLines(choice), PROVIDER_BETA]
    return (
      <>
        {ui.kind === "done" && signIn !== null && (
          <div className="ag-panel">
            <SignIn tool={signIn} text={signInText(choice.label)} onOpened={agents.signInOpened}>
              <Again choice={choice} agents={agents} />
            </SignIn>
          </div>
        )}
        {lines.map((line) => (
          <p key={line} className="muted">
            {line}
          </p>
        ))}
      </>
    )
  }
  return (
    <div className="ag-panel">
      {choice.state === "sign-in" && signIn !== null ? (
        <SignIn tool={signIn} text={signInText(choice.label)} onOpened={agents.signInOpened}>
          <Again choice={choice} agents={agents} />
        </SignIn>
      ) : ui.kind !== "none" ? (
        <Install choice={choice} agents={agents} ui={ui} />
      ) : (
        <ByHand choice={choice} agents={agents} />
      )}
    </div>
  )
}

function Row({ choice, agents, dark }: RowProps & { dark: boolean }) {
  const box = useRef<HTMLInputElement>(null)
  // A button or panel that went away took the focus with it: the row's own box gets it.
  const inside = useRef(false)
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return
    inside.current = false
    box.current?.focus()
  })
  const picked = agents.picks.includes(choice.id)
  const ui = agents.installUi(choice)
  const busy = agents.checking.has(choice.id)
  const status = busy ? { text: STATUS.checking, ok: false } : statusOf(choice, nameOf(choice, agents))
  const mark = markOf(choice)
  const open = picked || ui.kind === "running"
  return (
    <li className={picked ? "ag on" : "ag"}>
      <label className="ag-line">
        <input ref={box} type="checkbox" checked={picked} onChange={() => agents.toggle(choice.id)} />
        <span className="ag-name">
          {mark !== null && <ToolMark id={mark} dark={dark} size={18} />}
          <b>{choice.label}</b>
          {choice.facts.beta && <span className="beta">{BETA_CHIP}</span>}
        </span>
        <span className={`ag-status ${busy ? "busy" : status.ok ? "ok" : "need"}`}>
          {busy ? <Spinner /> : picked && <SetupIcon name={status.ok ? "check" : "warn"} />}
          {status.text}
        </span>
      </label>
      {open && (
        <div className="ag-body" role="group" aria-label={choice.label} onFocus={() => (inside.current = true)} onBlur={() => (inside.current = false)}>
          <Body choice={choice} agents={agents} ui={ui} />
        </div>
      )}
    </li>
  )
}

// "Which agents do you use?": every agent an equal, one that works is enough. Looking and ticking change nothing.
export function SetupAgentList({ agents, dark }: { agents: Agents; dark: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  return (
    <section className="setup-sec">
      <div className="setup-sec-head">
        <h3 ref={heading} tabIndex={-1}>
          {AGENTS_TITLE}
        </h3>
        <p className="muted small">{AGENTS_HINT}</p>
      </div>
      <p className="visually-hidden" role="status">
        {agents.phase === "loading" ? AGENTS_LOADING : agents.said}
      </p>
      {agents.phase === "loading" && (
        <ul className="setup-skeleton" aria-hidden="true">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <li key={n}>
              <i />
              <b />
            </li>
          ))}
        </ul>
      )}
      {agents.phase === "failed" && (
        <div className="ag-acts ag-failed">
          <p role="alert">{AGENTS_FAILED}</p>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              agents.load()
              heading.current?.focus()
            }}
          >
            Check again
          </button>
        </div>
      )}
      {agents.phase === "ready" && (
        <ul className="ag-list" aria-label={AGENTS_TITLE}>
          {agents.choices.map((choice) => (
            <Row key={choice.id} choice={choice} agents={agents} dark={dark} />
          ))}
        </ul>
      )}
      <SetupTools dark={dark} />
    </section>
  )
}
