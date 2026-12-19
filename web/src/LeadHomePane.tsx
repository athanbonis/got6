import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react"
import type { Decision, LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { ProjectsDrawer } from "./ProjectsDrawer.js"
import type { BoardCard } from "./boardCards.js"
import type { ExtraLine } from "./Channel.js"
import { HeldJobs } from "./HeldJobs.js"
import type { CardContext, ConversationTarget } from "./LeadCards.js"
import { OwnerGreeting, useOwnerGreeting } from "./OwnerGreeting.js"
import { cardDomId, chatCards, FIRST_RUN_EXAMPLES, isFirstRun, landingDue, leadNewId, leadNotResponding, readLeadSeen, writeLeadSeen, otherPrefix, projectLines, readRailFolded, writeRailFolded, type ProjectLine } from "./leadChat.js"
import { leadSentence, type HomeCounts, type HomeSections } from "./leadHome.js"
import type { SpendCapCard } from "../../src/shared/spendCap.js"
import { answerCap } from "./leadDeskApi.js"
import { DecisionDeck } from "./DecisionDeck.js"
import { deckAsks, deckIdOfKey } from "./deckCards.js"
import { LeadIcon } from "./LeadIcon.js"
import { MicButton, VoiceNote } from "./MicButton.js"
import { useInputVoice } from "./useInputVoice.js"
import { ProgressStrip } from "./ProgressStrip.js"
import { ShellBackdrop, ShellLanding } from "./shell/ShellStage.js"
import { spaceRows, workingBySpace } from "./shell/shellSpaceRows.js"
import { chooseLayers, overallState, shellSummary, spaceActivities, withAsks } from "./shell/shellLayers.js"
import { backdropMode } from "./shell/shellIdle.js"
import { useShellIdle } from "./shell/useShellIdle.js"
import { useShellState } from "./shell/useShellState.js"
import { LeadLanding, type SendOutcome } from "./LeadLanding.js"
import { LeadChatContext } from "./leadMention.js"
import { LeadSpaceChipsContext, messageSpaces } from "./leadSpaceChips.js"
import { useDone } from "./LeadEvents.js"
import { createStandAsk } from "./standAsk.js"
import { useAwayMs } from "./useAwayMs.js"
import { LeadModeLabel, LeadModeSwitch } from "./LeadModeSwitch.js"
import { LeadShellFrame } from "./leadShell/LeadShellFrame.js"
import { newShellActive } from "./leadShell/leadShellMachine.js"
import { leadStatusLine } from "./leadShell/leadShellStatus.js"
import { useLeadShell } from "./leadShellPref.js"
import "./chatBubbles.css"
import "./today.css"
import "./leadHome.css"

export type { ConversationTarget } from "./LeadCards.js"

// What the app's send through the job route gave: ok once the server kept it, and a line to show.
export interface AskResult {
  ok: boolean
  note: string | null
}

// The lead's own chat, built by the app with the desk channel's message box.
export interface LeadChatSlot {
  extraLines: readonly ExtraLine[]
  prefill: { text: string; n: number } | null
  // The Decisions deck, right over the box.
  deck: ReactNode
  // The note a failed "Where we stand" leaves, on the working line's row at its right.
  statusAside: ReactNode
  // "Where we stand", at the right end of the box's formatting row: asks the lead.
  standButton: ReactNode
  // The first lead message since Lead was last on screen, fixed when Lead opens.
  newId: string | null
  // The big shell, in the feed while the chat is empty.
  emptyArt: ReactNode
  // "" while the greeting stands in for the empty line.
  emptyText?: string
  // "/status" in the box: asks the lead where we stand.
  // Resolves to the outcome, or null when an ask was already going.
  onStatus: () => Promise<{ ok: boolean } | null>
}

function ignore(): void {}

interface LeadHomeProps {
  view: LeadDeskView | undefined
  lead: Agent | undefined
  // The desk space's id, left out of Projects.
  deskId: string | null
  sections: HomeSections
  counts: HomeCounts
  cards: readonly BoardCard[]
  agents: readonly Agent[]
  spaces: readonly Space[]
  asks: readonly PendingPermission[]
  // Agents paused at their token cap.
  caps?: readonly SpendCapCard[]
  messages: readonly Message[]
  // The lead's own messages in its chat, oldest first, without Got6's notes (never shown).
  leadMessages: readonly Message[]
  // The owner is writing a long message in the box: the deck folds to one line.
  typingLong: boolean
  loaded: boolean
  engineUp: boolean
  now: number
  // The first-run box's draft, kept by the app (the box while no lead runs keeps it too).
  text: string
  onText: (text: string) => void
  // Sends to the lead through the job route, which starts it if needed.
  onAsk: (text: string) => Promise<AskResult>
  starting: boolean
  // Starts the lead as opening the desk does; stays on Lead.
  onStartLead: () => void
  onOpenSpace: (workspaceId: string) => void
  // Opens a space on its Progress tab.
  onOpenProgress: (workspaceId: string) => void
  // Phones: opens the list of spaces.
  onOpenSpaces: () => void
  onOpenConversation: (target: ConversationTarget) => void
  onChanged: () => void
  // Opens Settings on the profile.
  onOpenSettings: () => void
  // There is a lead to type to; else the box goes through the job route.
  chatReady: boolean
  // The calm view's box: to the lead by the normal send path, or the job route while no lead runs.
  onSendLead: (text: string) => Promise<SendOutcome>
  renderChat: (slot: LeadChatSlot) => ReactNode
  // While no lead runs: the same message box, sending through the job route (which starts the lead).
  renderAsk: (prefill: { text: string; n: number } | null) => ReactNode
  // Talk mode's button (nothing unless it is on), on the empty page too, so a first conversation can start by talking.
  talkButton?: ReactNode
  // Phones: the place in the top bar for the spaces button; null until it is mounted. Absent elsewhere: they get their own rail.
  railSlot?: HTMLElement | null
  // A link or Back asked for the shell's rings (desktop, new shell); onRingsShown clears the request.
  showRings?: boolean
  onRingsShown?: () => void
  // Phones: the space sidebar, shown in the drawer that button opens.
  sidebar?: ReactNode
  // Phones: where the Lead's Auto goes, in the top bar's right zone.
  liveSlot?: HTMLElement | null
}

// The "Where we stand" button and /status: ask the lead in its chat through the normal send; one ask at a time.
function useStandAsk(send: (text: string) => Promise<SendOutcome>) {
  const latest = useRef(send)
  latest.current = send
  const ask = useMemo(() => createStandAsk((text) => latest.current(text)), [])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const press = async (): Promise<SendOutcome | null> => {
    const pending = ask()
    setBusy(true)
    const outcome = await pending
    // null: a press while one was going; the first press settles the state.
    if (outcome === null) return null
    setBusy(false)
    setNote(outcome.ok ? null : (outcome.note ?? "Not sent."))
    return outcome
  }
  return { busy, note, press }
}

function leadNameOf(lead: Agent | undefined): string {
  return lead?.name ?? "Got6"
}

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function ProjectTile({ line, folded }: { line: ProjectLine; folded: boolean }) {
  return (
    <span className="lead-em" aria-hidden="true">
      {line.emoji !== "" ? line.emoji : (
        <span className="lead-tile" style={{ "--h": line.hue } as CSSProperties}>
          {line.mono}
        </span>
      )}
      {folded && <span className={`lead-st lead-badge ${line.tone}`} />}
    </span>
  )
}

function ProjectsRail({ lines, onOpenSpace, onAdd }: { lines: readonly ProjectLine[]; onOpenSpace: (workspaceId: string) => void; onAdd: () => void }) {
  const [folded, setFolded] = useState(() => readRailFolded(storage()))
  const fold = (next: boolean): void => {
    setFolded(next)
    writeRailFolded(storage(), next)
  }
  if (lines.length === 0) return null
  return (
    <aside className={`lead-rail${folded ? " folded" : ""}`} aria-label="Projects">
      <div className="lead-rail-h">
        {!folded && <span>Projects</span>}
        <button type="button" className="icon-btn lead-rail-fold" aria-expanded={!folded} aria-label={folded ? "Show projects" : "Fold projects"} title={folded ? "Show projects" : "Fold projects"} onClick={() => fold(!folded)}>
          <LeadIcon name="collapse" />
        </button>
      </div>
      <ul className="lead-rail-list">
        {lines.map((line) => {
          const label = `${line.name}: ${line.state}`
          return (
            <li key={line.id}>
              <button type="button" className="lead-pj" aria-label={label} title={folded ? label : undefined} onClick={() => onOpenSpace(line.id)}>
                <ProjectTile line={line} folded={folded} />
                {!folded && (
                  <>
                    <b className="lead-pj-nm">{line.name}</b>
                    <span className={`lead-pj-n${line.tone === "needs" ? " needs" : ""}${line.tone === "idle" ? " quiet" : ""}`}>{line.state}</span>
                    <span className={`lead-st ${line.tone}`} aria-hidden="true" />
                  </>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" className="lead-pj-add" title="Ask Got6 to add a project" aria-label="Add a project" onClick={onAdd}>
        <span aria-hidden="true">+</span>
        {!folded && <span>Add a project</span>}
      </button>
    </aside>
  )
}

// Sends through the job route: the first-run box, and the box while there is no lead to type to.
function useAsk(props: LeadHomeProps, onSent: () => void) {
  const sending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const submit = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault()
    if (sending.current || props.text.trim() === "") return
    sending.current = true
    setBusy(true)
    setNote(null)
    // The app clears the box only once the server kept it.
    const result = await props.onAsk(props.text.trim())
    sending.current = false
    setBusy(false)
    setNote(result.note === null ? null : { text: result.note, error: !result.ok })
    if (result.ok) onSent()
  }
  return { busy, note, submit }
}

function AskNote({ note, id }: { note: { text: string; error: boolean } | null; id: string }) {
  if (note === null) return null
  return (
    <p className={note.error ? "inline-error" : "muted small"} id={id} role={note.error ? "alert" : "status"}>
      {note.text}
    </p>
  )
}

export function FirstRun({ props, onSent, greeting }: { props: LeadHomeProps; onSent: () => void; greeting: ReactNode }) {
  const { busy, note, submit } = useAsk(props, onSent)
  const input = useRef<HTMLInputElement>(null)
  const voice = useInputVoice(input, props.onText)
  const id = useId()
  return (
    <div className="lead-hello">
      <span className="lead-av big" aria-hidden="true">
        <LeadIcon name="spark" />
      </span>
      {greeting ?? (
        <>
          <h1>Hi, I'm Got6. What should we get done?</h1>
          <p className="lead-hello-sub">I run the agents; you make the calls.</p>
        </>
      )}
      <form className="lead-big" onSubmit={(event) => void submit(event)}>
        <input
          ref={input}
          value={props.text}
          placeholder="What do you want to do?"
          aria-label="What should Got6 get done?"
          aria-describedby={note !== null ? `${id}-note` : undefined}
          autoComplete="off"
          readOnly={busy}
          onChange={(event) => props.onText(event.target.value)}
        />
        <MicButton voice={voice} />
        {props.talkButton}
        {/* aria-disabled while sending: disabling the pressed button would drop focus. */}
        <button type="submit" className="btn primary" disabled={!props.engineUp} aria-disabled={busy || undefined}>
          <LeadIcon name="send" />
          {busy ? "Sending…" : "Send"}
        </button>
      </form>
      <VoiceNote voice={voice} />
      <AskNote note={note} id={`${id}-note`} />
      <div className="lead-examples">
        {FIRST_RUN_EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            className="lead-example"
            onClick={() => {
              props.onText(example)
              input.current?.focus()
            }}
          >
            {example}
          </button>
        ))}
      </div>
      <p className="lead-hello-fine">Got6 asks before anything risky. You answer every Allow / Deny.</p>
    </div>
  )
}

// Nothing sits in Lead's stream: Permissions and Decisions are cards in the deck; what the lead did is on the Activity page.
const NO_LINES: readonly ExtraLine[] = []

// The calm view after time away (the "away" setting, 30 minutes by default); the last view time is kept while Lead is on screen.
function useLanding(awayMs: number) {
  const [auto, setAuto] = useState(() => landingDue(readLeadSeen(storage()), Date.now()))
  const current = useRef(awayMs)
  current.current = awayMs
  useEffect(() => {
    const mark = (): void => {
      if (document.visibilityState === "visible") writeLeadSeen(storage(), Date.now())
    }
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") return
      if (landingDue(readLeadSeen(storage()), Date.now(), current.current)) setAuto(true)
      mark()
    }
    mark()
    const timer = window.setInterval(mark, 60_000)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      mark()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])
  return { shown: auto, close: () => setAuto(false) }
}

export function LeadHome(props: LeadHomeProps) {
  const { view, lead, loaded } = props
  const leadName = leadNameOf(lead)
  const [sent, setSent] = useState(false)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null)
  // Read before useLanding marks Lead seen again.
  const [seenAtOpen] = useState(() => readLeadSeen(storage()))
  const landing = useLanding(useAwayMs())
  const closeLanding = landing.close
  // Text typed on the calm view goes into the chat's box, in front of what is there.
  // Handed over once the box is mounted: a box takes only a prefill that changes after it mounts.
  const carried = useRef<string | null>(null)
  useEffect(() => {
    if (landing.shown) return
    const text = carried.current
    carried.current = null
    if (text !== null) setPrefill((current) => ({ text, n: (current?.n ?? 0) + 1 }))
  }, [landing.shown])
  const stand = useStandAsk(props.onSendLead)
  const decisions: readonly Decision[] = view?.decisions ?? []
  // The deck card an "Open" on the calm view asked for.
  const [startId, setStartId] = useState<string | null>(null)
  const [newId, setNewId] = useState<{ id: string | null } | null>(null)
  // Fixed once the lead's messages are in, so arriving messages do not move it.
  if (newId === null && props.chatReady && props.leadMessages.length > 0) setNewId({ id: leadNewId(props.leadMessages, seenAtOpen) })
  const onOther = (title: string): void => setPrefill((current) => ({ text: otherPrefix(title), n: (current?.n ?? 0) + 1 }))
  const context: CardContext = { leadName, engineUp: props.engineUp, now: props.now, agents: props.agents, messages: props.messages, onChanged: props.onChanged, onOpenConversation: props.onOpenConversation, onOther }
  const cards = chatCards(props.sections, decisions)
  // Permissions (Allow / Deny) and Decisions show once, in the deck.
  const asks = deckAsks(props.sections.blocking)
  // Jobs held for the lead show over the box only while there are any (HeldJobs is empty otherwise).
  const down = leadNotResponding({ deskOn: view !== undefined, lead, starting: props.starting })
  const deck = (
    <>
      {down && (
        <p className="lead-down muted small" role="status">
          {leadName} isn't responding ·{" "}
          <button type="button" className="link small" disabled={!props.engineUp} onClick={props.onStartLead}>
            Restart
          </button>
        </p>
      )}
      {view &&<HeldJobs view={view} lead={lead} engineUp={props.engineUp} starting={props.starting} onStart={props.onStartLead} onChanged={props.onChanged} />}
      <DecisionDeck decisions={decisions} asks={asks} {...(props.caps === undefined ? {} : { caps: props.caps })} onCap={answerCap} context={context} folded={props.typingLong} startId={startId} />
    </>
  )
  const statusAside =
    stand.note !== null ? (
      <span className="inline-error small" role="alert">
        {stand.note}
      </span>
    ) : undefined
  // Narrow boxes hide the text and keep the icon (chatBubbles.css, .stand-btn).
  const standButton = (
    <span className="lead-aside">
      {props.railSlot === undefined && <LeadModeSwitch />}
      <button type="button" className="link small stand-btn" title="Where we stand?" disabled={!props.engineUp} aria-disabled={stand.busy || undefined} onClick={() => void stand.press()}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M2 13h12M4 13V8M8 13V3M12 13V6" />
      </svg>
      <span className="stand-label">Where we stand?</span>
      </button>
    </span>
  )
  const extraLines = NO_LINES
  const doneEntries = useDone()
  const chipSets = useMemo(() => messageSpaces(props.leadMessages, doneEntries, props.spaces, props.deskId), [props.leadMessages, doneEntries, props.spaces, props.deskId])
  const spaceChips = useMemo(() => ({ sets: chipSets, open: props.onOpenSpace }), [chipSets, props.onOpenSpace])
  const projects = projectLines({ spaces: props.spaces, deskId: props.deskId, cards: props.cards, asks: props.asks, decisions })
  const hello = useOwnerGreeting(props.engineUp, props.leadMessages.length, sent)
  const greeting = hello.show ? <OwnerGreeting onSettings={props.onOpenSettings} onDismiss={hello.dismiss} /> : null
  const first = loaded && isFirstRun(props.spaces, props.deskId, props.leadMessages.length, sent, props.engineUp)
  // The Shell: one layer per space; centred on an empty chat or after idle time, not mounted while the chat is in use (the calm landing has its own).
  const spaceView = useMemo(() => spaceRows({ spaces: props.spaces, agents: props.agents, asks: props.asks, decisions, deskId: props.deskId }), [props.spaces, props.agents, props.asks, decisions, props.deskId])
  const activities = useMemo(() => spaceActivities(projects, props.agents, workingBySpace(spaceView)), [projects, props.agents, spaceView])
  const shellLayers = useMemo(() => withAsks(chooseLayers(activities), props.asks.length), [activities, props.asks.length])
  const shellState = useShellState(overallState(activities, props.asks.length))
  const shellSays = shellSummary(activities, props.asks.length)
  const idle = useShellIdle(!first && !(landing.shown && loaded))
  const leadShellOn = useLeadShell()
  // The new lead shell: on a phone its button sits in the top bar, on desktop in a row of its own; it carries its own shell, so the old backdrop and empty art stay off.
  const newShell = newShellActive({ pref: leadShellOn, first, landing: landing.shown && loaded })
  const shellMode = newShell ? "none" : backdropMode({ empty: props.chatReady && props.leadMessages.length === 0, centred: idle.centred, covered: (landing.shown && loaded) })
  const reveal = (key: string | null, text: string): void => {
    closeLanding()
    if (key !== null) setStartId(deckIdOfKey(key))
    if (text.trim() !== "") carried.current = text
    if (key !== null) window.setTimeout(() => document.getElementById(cardDomId(key))?.scrollIntoView({ block: "center" }), 120)
  }
  const drawer = props.railSlot === undefined ? null : (
    <ProjectsDrawer lines={projects} slot={props.railSlot}>
      {props.sidebar}
    </ProjectsDrawer>
  )
  if (first)
    return (
      <main className="channel lead-home first" aria-label="Lead">
        <FirstRun props={props} onSent={() => setSent(true)} greeting={greeting} />
        {drawer}
      </main>
    )
  const sentence = leadSentence(props.counts)
  const chat = (
      <div className="lead-chat">
          {props.railSlot === undefined && <ProgressStrip spaces={props.spaces} agents={props.agents} messages={props.messages} deskId={props.deskId} onOpen={props.onOpenProgress} />}
          {props.chatReady ? (
            <LeadChatContext.Provider value={leadName}>
              <LeadSpaceChipsContext.Provider value={spaceChips}>{props.renderChat({ extraLines, prefill, deck, statusAside, standButton, emptyArt: greeting !== null ? greeting : shellMode === "empty" ? <ShellLanding place="empty" state={shellState} layers={shellLayers} summary={shellSays} /> : null, ...(greeting !== null ? { emptyText: "" } : {}), newId: newId?.id ?? null, onStatus: () => stand.press() })}</LeadSpaceChipsContext.Provider>
            </LeadChatContext.Provider>
          ) : (
            <>
              <ol className="feed lead-feed-plain">
                {extraLines.length === 0 && <li className="muted empty">Nothing from {leadName} yet. Tell it what to get done.</li>}
                {extraLines.map((line) => (
                  <li key={line.key} className="feed-extra">
                    {line.node}
                  </li>
                ))}
              </ol>
              {deck}
              {props.renderAsk(prefill)}
            </>
          )}
        </div>
  )
  const addProject = (): void => setPrefill((current) => ({ text: "Add a project: ", n: (current?.n ?? 0) + 1 }))
  return (
    <main className={`channel lead-home${projects.length > 0 && props.railSlot === undefined ? " with-rail" : ""}`} aria-label="Lead">
      {shellMode === "idle" && <ShellBackdrop state={shellState} layers={shellLayers} summary={shellSays} exploded={idle.exploded} moving={idle.moving} onToggle={idle.toggle} />}
      <div className={`lead-main${idle.centred ? " shell-centred" : ""}`}>
        {!props.engineUp && (
          <p className="lead-down muted small" role="status">
            The engine is down. Decisions and history show as last seen.
          </p>
        )}
        {landing.shown && loaded ? (
          <LeadLanding cards={cards} messages={props.leadMessages} state={`${sentence.marked === null ? "" : sentence.marked}${sentence.rest}`} context={context} onReveal={reveal} onSend={props.onSendLead} graph={<ShellLanding state={shellState} layers={shellLayers} summary={shellSays} />} onStand={stand.press} />
        ) : (
          <>
        {newShell ? (
          <LeadShellFrame layers={shellLayers} state={shellState} summary={shellSays} statusLine={leadStatusLine(activities, props.asks.length)} needs={props.asks.length > 0} headSlot={props.railSlot ?? null} onOpenSpace={props.onOpenSpace} onOpenSpaces={props.onOpenSpaces} spaceView={spaceView} showRings={props.showRings ?? false} onRingsShown={props.onRingsShown ?? ignore}>
            {chat}
          </LeadShellFrame>
        ) : (
          chat
        )}
          </>
        )}
      </div>
      {drawer ?? <ProjectsRail lines={projects} onOpenSpace={props.onOpenSpace} onAdd={addProject} />}
      {props.railSlot !== undefined && props.liveSlot !== undefined && <LeadModeLabel slot={props.liveSlot} />}
    </main>
  )
}
