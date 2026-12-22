import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, type FormEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { Decision, LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { ProjectsDrawer } from "./ProjectsDrawer.js"
import { ProjectsRail, type RailTools } from "./ProjectsRail.js"
import { useWide } from "./useWide.js"
import { railShown } from "./railState.js"
import type { BoardCard } from "./boardCards.js"
import type { ExtraLine } from "./Channel.js"
import { HeldJobs } from "./HeldJobs.js"
import type { CardContext, ConversationTarget } from "./LeadCards.js"
import { OwnerGreeting, useOwnerGreeting } from "./OwnerGreeting.js"
import { FIRST_RUN_EXAMPLES, isFirstRun, leadNotResponding, otherPrefix, projectLines, readLeadSeen, returnView, seenToKeep, writeLeadSeen, leadNewId, newSinceLabel } from "./leadChat.js"
import { type HomeCounts, type HomeSections } from "./leadHome.js"
import type { SpendCapCard } from "../../src/shared/spendCap.js"
import { answerCap } from "./leadDeskApi.js"
import { DecisionDeck } from "./DecisionDeck.js"
import { deckAsks } from "./deckCards.js"
import { LeadIcon } from "./LeadIcon.js"
import { MicButton, VoiceNote } from "./MicButton.js"
import { useInputVoice } from "./useInputVoice.js"
import { spaceRows, workingBySpace } from "./shell/shellSpaceRows.js"
import { chooseLayers, overallState, shellSummary, spaceActivities, withAsks } from "./shell/shellLayers.js"
import { useShellState } from "./shell/useShellState.js"
import { LeadChatContext } from "./leadMention.js"
import { LeadSpaceChipsContext, messageSpaces } from "./leadSpaceChips.js"
import { useDone } from "./LeadEvents.js"
import { createStandAsk } from "./standAsk.js"
import { LeadShellFrame } from "./leadShell/LeadShellFrame.js"
import { ResearchPill, ResearchSwitch, researchLines, useResearch } from "./ResearchFirst.js"
import { nextView, railHidden, START_VIEW } from "./leadShell/leadShellMachine.js"
import { useShellAfterIdle } from "./leadShell/useShellAfterIdle.js"
import { projectProgress } from "./leadShell/shellProgress.js"
import { leadStatusLine } from "./leadShell/leadShellStatus.js"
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
  // The first lead message since Lead was last on screen: fixed when Lead opens, set again when the tab comes back after a while.
  newId: string | null
  // The divider's text ("New since 11:48"); null: the chat's own "New".
  newLabel: string | null
  // Counts up each time the tab returns with something new: the chat scrolls to the divider.
  newScroll: number
  // The big shell, in the feed while the chat is empty.
  emptyArt: ReactNode
  // "" while the greeting stands in for the empty line.
  emptyText?: string
  // "/status" in the box: asks the lead where we stand.
  // Resolves to the outcome, or null when an ask was already going.
  onStatus: () => Promise<{ ok: boolean } | null>
}

function ignore(): void {}

// How long the card a project mark brought forward stays outlined.
const SHOW_CARD_FLASH_MS = 2400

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
  // Phones: opens the list of spaces.
  onOpenSpaces: () => void
  onOpenConversation: (target: ConversationTarget) => void
  onChanged: () => void
  // The server state shown: a new object with every answer.
  snapshot: object | null
  // Asks the server now; done when that answer is in.
  onRefresh: () => Promise<void>
  // Opens Settings on the profile.
  onOpenSettings: () => void
  // There is a lead to type to; else the box goes through the job route.
  chatReady: boolean
  // "Where we stand": to the lead by the normal send path, or the job route while no lead runs.
  onSendLead: (text: string) => Promise<AskResult>
  renderChat: (slot: LeadChatSlot) => ReactNode
  // While no lead runs: the same message box, sending through the job route (which starts the lead).
  renderAsk: (prefill: { text: string; n: number } | null) => ReactNode
  // Talk mode's button (nothing unless it is on), on the empty page too, so a first conversation can start by talking.
  talkButton?: ReactNode
  // The place in the top bar for the spaces button; null until it is mounted.
  railSlot: HTMLElement | null
  // A link or Back asked for the shell's rings (desktop, new shell); onRingsShown clears the request.
  showRings?: boolean
  onRingsShown?: () => void
  // The space sidebar, shown in the drawer that button opens (phones and narrow windows).
  sidebar: ReactNode
  // Wide windows: groups, New space and the space menus, in the projects rail.
  railTools: RailTools
}

// The "Where we stand" button and /status: ask the lead in its chat through the normal send; one ask at a time.
function useStandAsk(send: (text: string) => Promise<AskResult>) {
  const latest = useRef(send)
  latest.current = send
  const ask = useMemo(() => createStandAsk((text) => latest.current(text)), [])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const press = async (): Promise<AskResult | null> => {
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
  const wide = useWide()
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

// Lead's stream holds only Research first's cards: Permissions and Decisions are cards in the deck; what the lead did is on the Activity page.
const NO_LINES: readonly ExtraLine[] = []

// Keeps the time Lead was last on screen, and when the tab comes back after a while, finds what arrived meanwhile.
function useLeadSeen(onReturn: (seenAt: number) => void): void {
  const back = useRef(onReturn)
  back.current = onReturn
  useEffect(() => {
    const keep = (leaving: boolean): void => {
      const at = seenToKeep(document.visibilityState === "visible", leaving, Date.now(), readLeadSeen(storage()))
      if (at !== null) writeLeadSeen(storage(), at)
    }
    const onChange = (): void => {
      if (document.visibilityState === "hidden") return keep(true)
      const seen = readLeadSeen(storage())
      if (seen !== null) back.current(seen)
      keep(false)
    }
    keep(false)
    const timer = window.setInterval(() => keep(false), 60_000)
    document.addEventListener("visibilitychange", onChange)
    return () => {
      keep(true)
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onChange)
    }
  }, [])
}

export function LeadHome(props: LeadHomeProps) {
  const { view, lead, loaded } = props
  const wide = useWide()
  const [shellView, sendShell] = useReducer(nextView, START_VIEW)
  const leadName = leadNameOf(lead)
  const [sent, setSent] = useState(false)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null)
  // Read before useLeadSeen marks Lead seen again.
  const [seenAtOpen] = useState(() => readLeadSeen(storage()))
  const [newId, setNewId] = useState<{ id: string | null } | null>(null)
  const [newAt, setNewAt] = useState<number | null>(seenAtOpen)
  const [newScroll, setNewScroll] = useState(0)
  const messagesNow = useRef(props.leadMessages)
  messagesNow.current = props.leadMessages
  // When the tab came back, and the last look before that.
  const returned = useRef<{ seenAt: number; at: number } | null>(null)
  const showNewSince = (seenAt: number, at: number): void => {
    const view = returnView(messagesNow.current, seenAt, at)
    if (view === null) return
    setNewId({ id: view.newId })
    setNewAt(seenAt)
    if (view.scroll) setNewScroll((count) => count + 1)
  }
  useLeadSeen((seenAt) => {
    returned.current = { seenAt, at: Date.now() }
    showNewSince(seenAt, Date.now())
  })
  const stand = useStandAsk(props.onSendLead)
  const research = useResearch()
  // The deck is mounted once, into this box. The box sits in the chat, or in the shell view while cards wait there: one deck, one set of answers.
  const [deckBox] = useState(() => {
    const box = document.createElement("div")
    box.className = "deck-box"
    return box
  })
  const [deckCount, setDeckCount] = useState(0)
  // A tap on a project that needs the owner pages the deck to that card (cardId), else its first card; n changes with every tap.
  const [jump, setJump] = useState<{ spaceId: string; panes: readonly string[]; cardId: string | null; n: number } | null>(null)
  const agentsNow = useRef(props.agents)
  agentsNow.current = props.agents
  const showCard = useCallback(
    (spaceId: string, cardId: string | null = null): void => {
      const panes = agentsNow.current.filter((agent) => agent.workspaceId === spaceId).map((agent) => agent.paneId)
      setJump((current) => ({ spaceId, panes, cardId, n: (current?.n ?? 0) + 1 }))
      // A short outline says which card came to the front.
      deckBox.classList.remove("sp-flash")
      void deckBox.offsetWidth
      deckBox.classList.add("sp-flash")
      window.setTimeout(() => deckBox.classList.remove("sp-flash"), SHOW_CARD_FLASH_MS)
    },
    [deckBox],
  )
  const decisions: readonly Decision[] = view?.decisions ?? []
  // Fixed once the lead's messages are in, so arriving messages do not move it.
  if (newId === null && props.chatReady && props.leadMessages.length > 0) setNewId({ id: leadNewId(props.leadMessages, seenAtOpen) })
  const onOther = (title: string): void => setPrefill((current) => ({ text: otherPrefix(title), n: (current?.n ?? 0) + 1 }))
  const context: CardContext = { leadName, engineUp: props.engineUp, now: props.now, agents: props.agents, messages: props.messages, onChanged: props.onChanged, onOpenConversation: props.onOpenConversation, onOther }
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
      <div className="deck-anchor" />
      <ResearchPill research={research} />
      {createPortal(<DecisionDeck decisions={decisions} {...(view?.sets === undefined ? {} : { sets: view.sets })} asks={asks} {...(props.caps === undefined ? {} : { caps: props.caps })} onCap={answerCap} context={context} folded={props.typingLong} jump={jump} onCount={setDeckCount} />, deckBox)}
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
      <ResearchSwitch research={research} />
      <button type="button" className="link small stand-btn" title="Where we stand?" disabled={!props.engineUp} aria-disabled={stand.busy || undefined} onClick={() => void stand.press()}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M2 13h12M4 13V8M8 13V3M12 13V6" />
      </svg>
      <span className="stand-label">Where we stand?</span>
      </button>
    </span>
  )
  const extraLines = useMemo(() => (research.page === null || research.page.runs.length === 0 ? NO_LINES : researchLines(research, props.now)), [research, props.now])
  const doneEntries = useDone()
  const chipSets = useMemo(() => messageSpaces(props.leadMessages, doneEntries, props.spaces, props.deskId), [props.leadMessages, doneEntries, props.spaces, props.deskId])
  const spaceChips = useMemo(() => ({ sets: chipSets, open: props.onOpenSpace }), [chipSets, props.onOpenSpace])
  const projects = projectLines({ spaces: props.spaces, deskId: props.deskId, cards: props.cards, asks: props.asks, decisions })
  const hello = useOwnerGreeting(props.engineUp, props.leadMessages.length, sent)
  const greeting = hello.show ? <OwnerGreeting onSettings={props.onOpenSettings} onDismiss={hello.dismiss} /> : null
  const first = loaded && isFirstRun(props.spaces, props.deskId, props.leadMessages.length, sent, props.engineUp)
  // After a while without the owner the shell comes to the front, unless that would interrupt something.
  useShellAfterIdle({
    chat: !first && shellView === "chat",
    busy: !loaded || asks.length > 0 || props.starting || lead?.status === "working",
    send: sendShell,
    lastId: props.leadMessages.findLast((message) => message.kind !== "prompt")?.id ?? null,
    newId: newId?.id ?? null,
    cards: deckCount,
    snapshot: props.snapshot,
    refresh: props.onRefresh,
    onFresh: (acted) => {
      // A locked phone gets its messages only now: the divider goes in then, unless the owner is already reading.
      const back = returned.current
      returned.current = null
      if (back !== null && !acted && newId?.id == null) showNewSince(back.seenAt, back.at)
    },
  })
  // The Shell: one layer per space, behind the chat.
  const spaceView = useMemo(() => spaceRows({ spaces: props.spaces, agents: props.agents, asks: props.asks, decisions, deskId: props.deskId }), [props.spaces, props.agents, props.asks, decisions, props.deskId])
  // Done today is worked out again each minute, not on every render.
  const minute = Math.floor(props.now / 60_000)
  const progress = useMemo(() => projectProgress({ spaces: props.spaces, agents: props.agents, rows: spaceView, asks: props.asks, decisions, deskId: props.deskId, now: props.now }), [props.spaces, props.agents, spaceView, props.asks, decisions, props.deskId, minute])
  const activities = useMemo(() => spaceActivities(projects, props.agents, workingBySpace(spaceView)), [projects, props.agents, spaceView])
  const shellLayers = useMemo(() => withAsks(chooseLayers(activities), props.asks.length), [activities, props.asks.length])
  const shellState = useShellState(overallState(activities, props.asks.length))
  const shellSays = shellSummary(activities, props.asks.length)
  // Wide windows have no menu button: the rail holds what the drawer would.
  const rail = railShown(wide)
  const addProject = (): void => setPrefill((current) => ({ text: "Add a project: ", n: (current?.n ?? 0) + 1 }))
  const drawer = rail ? null : (
    <ProjectsDrawer lines={projects} slot={props.railSlot}>
      {props.sidebar}
    </ProjectsDrawer>
  )
  const railColumn = rail ? <ProjectsRail hidden={!first && railHidden(shellView)} lines={projects} tools={props.railTools} onOpenSpace={props.onOpenSpace} onAdd={addProject} /> : null
  if (first)
    return (
      <main className={`channel lead-home first${rail ? " with-rail" : ""}`} aria-label="Lead">
        <FirstRun props={props} onSent={() => setSent(true)} greeting={greeting} />
        {railColumn}
        {drawer}
      </main>
    )
  const chat = (
      <div className="lead-chat">
          {props.chatReady ? (
            <LeadChatContext.Provider value={leadName}>
              <LeadSpaceChipsContext.Provider value={spaceChips}>{props.renderChat({ extraLines, prefill, deck, statusAside, standButton, emptyArt: greeting, ...(greeting !== null ? { emptyText: "" } : {}), newId: newId?.id ?? null, newLabel: newId?.id == null || newAt === null ? null : newSinceLabel(newAt), newScroll, onStatus: () => stand.press() })}</LeadSpaceChipsContext.Provider>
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
  return (
    <main className={`channel lead-home${rail ? " with-rail" : ""}`} aria-label="Lead">
      <div className="lead-main">
        {!props.engineUp && (
          <p className="lead-down muted small" role="status">
            The engine is down. Decisions and history show as last seen.
          </p>
        )}
          <LeadShellFrame view={shellView} send={sendShell} layers={shellLayers} state={shellState} summary={shellSays} statusLine={leadStatusLine(activities, props.asks.length, deckCount)} messages={props.leadMessages} deckBox={deckBox} deckCount={deckCount} needs={props.asks.length > 0} headSlot={props.railSlot} onOpenSpace={props.onOpenSpace} onOpenSpaces={props.onOpenSpaces} spaceView={spaceView} showRings={props.showRings ?? false} onRingsShown={props.onRingsShown ?? ignore} projects={progress} onCard={showCard} stepActions={{ disabled: !props.engineUp, onChanged: props.onChanged, onAskLead: (text) => setPrefill((current) => ({ text, n: (current?.n ?? 0) + 1 })) }}>
            {chat}
          </LeadShellFrame>
      </div>
      {railColumn}
      {drawer}
    </main>
  )
}
