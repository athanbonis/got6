import type { Decision } from "../../src/shared/leadDesk.js"
import { kindLabel, switchOffer, type SwitchPreset } from "./agentControls.js"
import { PlaceHeadChip } from "./TeamList.js"
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { leadChatLines } from "./leadChat.js"
import { LeadChatContext } from "./leadMention.js"
import type { AgentSwitches } from "./menuTypes.js"
import type { Agent, LeadReactionEmoji, Message, Note, PendingPermission, ReactionEmoji, Space, UsageAlert } from "../../src/shared/types.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import type { AgentRenameResult, RenameResult, SendResult } from "./api.js"
import { AgentNotice } from "./AgentNotice.js"
import { PermissionAsks } from "./PermissionAsks.js"
import { asksInChat } from "./permissionText.js"
import { foldedReplyIds, visibleNotes } from "../../src/shared/handoverLine.js"
import { HandoverAsks } from "./HandoverAsks.js"
import { LeadQueuedLines } from "./LeadQueuedLines.js"
import { sameSession, shownAgentName } from "./agentRename.js"
import { replyPlaceholder } from "./boardCards.js"
import { isNearTop, needsMoreToScroll } from "./chatLayout.js"
import { useReducedMotion } from "./useReducedMotion.js"
import { followBehavior } from "./sendMotion.js"
import { sending } from "./sendSlide.js"
import { arrivedAfter, farFromBottom, followsAfterScroll, jumpBehavior, jumpButton, landingFor, nearBottom, newBelowText, NO_NEW_BELOW, onArrived, onScrolled, type NewBelow } from "./feedScroll.js"
import { chatRows, dayLabel, localDay, type ChatRow } from "./chatRows.js"
import { Composer } from "./Composer.js"
import { ShellCanvas } from "./shell/ShellCanvas.js"
import type { ShellState } from "./shell/shellGeometry.js"
import { useLeadShellValue, useReportWorking } from "./leadShell/leadShellContext.js"
import { receipt, takenCount, waitsForYou, workingLineText, type ReplyMessage } from "./derive.js"
import type { SendPhase } from "./drafts.js"
import { PendingViewContext, usePendingSends } from "./usePendingSends.js"
import { formatTime } from "./format.js"
import { standupGroups, type StandupEntry, type StandupResult } from "./standup.js"
import { MessageItem, messageDomId } from "./MessageItem.js"
import { namesAgents } from "./bubbles.js"
import "./chatBubbles.css"
import { goAheadPromptIds } from "../../src/shared/goAhead.js"
import { foldedIds, heldPanes, latestPerPane, quoteFor } from "./replies.js"
import { SpaceAboutPanel } from "./SpaceAboutPanel.js"
import { SpaceSettingsPanel } from "./SpaceSettingsPanel.js"
import { usePageInStep, type PhoneSpace } from "./PhoneSpace.js"
import { tabOfPage, type SpacePage } from "./spacePages.js"
import { SpaceHeader } from "./SpaceHeader.js"
import { ProgressPanel } from "./ProgressPanel.js"
import { SpaceLinksPanel } from "./SpaceLinksPanel.js"
import { panelDomId, tabDomId } from "./SpaceTabList.js"
import { readChosenTab, saveChosenTab, tabFor, tabOnSpace, type ChosenTab, type SpaceTab } from "./spaceTabs.js"
import { interleaveLines, type WithLines } from "./usage.js"
import { UsageAlertLine } from "./UsageMeters.js"
import type { ShellRun } from "../../src/shared/shellRun.js"
import { ShellRunBlock } from "./ShellRunBlock.js"
import { useShellRuns } from "./useShellRuns.js"
import { startShellRun } from "./shellApi.js"
import { shellErrorText } from "./shellCommand.js"
import { SystemLineRow } from "./SystemLineRow.js"
import { systemLineOf } from "../../src/shared/got6Notes.js"
import { NoteLines } from "./NoteLines.js"
import { withoutFinishedSetups } from "./noteFold.js"
import { blockedOn, liveBlockedIds, type BlockedOn } from "./blockedOn.js"
import { limitWaitIds, LimitWaitsContext } from "./limitWait.js"

const HIGHLIGHT_MS = 1600
const OLDER_NOTE_MS = 6000
const NO_REACTIONS: readonly ReactionEmoji[] = []
const NO_LEAD_REACTIONS: readonly LeadReactionEmoji[] = []

// Older messages of the space, loaded when the feed is scrolled to its top.
export interface OlderMessages {
  more: boolean
  loading: boolean
  load: () => Promise<boolean>
  // Loads until that message is in; resolves whether it is.
  until: (messageId: string) => Promise<boolean>
}

interface ChannelProps {
  // Set on a phone, with the page that shows instead of the chat.
  phone?: PhoneSpace | null
  page?: SpacePage
  space: Space
  members: Agent[]
  // Oldest first, with none missing between them.
  messages: Message[]
  older: OlderMessages
  myName: string
  engineUp: boolean
  selectedId: string | null
  newId: string | null
  // The divider's text; "New" when absent.
  newLabel?: string | null
  // Counts up: the feed scrolls to the divider when it changes.
  newScroll?: number
  mention: string | null
  draft: string
  onDraft: (spaceId: string, text: string) => void
  onDraftSend: (spaceId: string, sent: string, phase: SendPhase, stillOpen: boolean) => void
  takeFocus: (spaceId: string) => boolean
  focusRequest: number
  // Bumped to reopen the box with its stored draft.
  composerEpoch: number
  onMentioned: () => void
  onDetails: (message: ReplyMessage) => void
  // Opens a reply's "What it did" log; only replies that have one offer it.
  onWhatItDid: (message: ReplyMessage) => void
  reactions: ReadonlyMap<string, readonly ReactionEmoji[]>
  // The lead's reactions on my messages, by message id.
  leadReactions: ReadonlyMap<string, readonly LeadReactionEmoji[]>
  acknowledged: ReadonlySet<string>
  // The message the next send replies to, with its strip text.
  replying: { messageId: string; text: string } | null
  reactError: { messageId: string; text: string } | null
  onReact: (message: ReplyMessage, emoji: ReactionEmoji) => void
  onReply: (message: ReplyMessage) => void
  onCancelReply: (spaceId: string) => void
  onSend: (paneId: string, text: string, replyTo: string | null, images: readonly string[], pastes: readonly PastedRange[]) => Promise<SendResult>
  onNewAgent: (name: string | null) => void
  onEndAgent: (agent: Agent) => void
  renameDraft: string | null
  onRenameDraft: (spaceId: string, draft: string | null) => void
  onRenameSpace: (spaceId: string, typed: string) => Promise<RenameResult>
  onCloseSpace: () => void
  renameAsk: number
  onRenameAsked: () => void
  // After the topic or links were saved; resolves once fresh state is in.
  onAboutSaved: () => Promise<void>
  // "Ask why" on a plan step: puts the words in the box to the lead and opens it.
  onAskLead?: (text: string) => void
  onRenameAgent: (agent: Agent, typed: string) => Promise<AgentRenameResult>
  onStandup: (spaceId: string, question: string | null) => Promise<StandupResult>
  onSwitchSettings?: (agent: Agent, preset: SwitchPreset) => void
  onStartFresh?: (agent: Agent) => Promise<string | null>
  // Each agent type's kind word, which heads its commands in the / list.
  kinds: Readonly<Record<string, string>>
  agentSwitches: AgentSwitches
  onMention: (agent: Agent) => void
  // A message to scroll to and mark once; reported back when handled.
  jump: { messageId: string; n: number } | null
  onJumped: () => void
  // Context alerts for this space's agents.
  alerts: UsageAlert[]
  // System lines for this space, such as a model switch.
  notes: readonly Note[]
  // A quiet line about an agent switch, shown above the working line.
  notice?: string | null
  // The lead's chat on Lead: messages only, without the space header.
  inDrawer?: boolean
  // Tool calls of this channel's agents waiting for Allow or Deny.
  permissions?: readonly PendingPermission[]
  // The lead's cards, for the Progress tab's "Waiting on you"; "Answer" on one opens them on the Lead page.
  decisions?: readonly Decision[]
  onOpenCards?: () => void
  // More rows in the feed, each placed before the first message after at.
  extraLines?: readonly ExtraLine[]
  // The message box's own prompt, hint and prefill.
  placeholder?: string
  composerHint?: string
  prefill?: { text: string; n: number } | null
  // Lead's chat: the Talk button next to Send, and Talk's unsent words for the box.
  composerBesideSend?: ReactNode
  composerInsert?: { text: string; n: number } | null
  // Lead's chat: "/status" in the box asks the lead where we stand.
  onStatus?: () => Promise<{ ok: boolean } | null>
  emptyText?: string
  // Lead's chat: drawn under the empty text while there is nothing yet (the big shell).
  emptyArt?: ReactNode
  // Pinned between the feed and the message box.
  aboveComposer?: ReactNode
  // Shares one fixed row with the working line, at its right (the Lead's "Where we stand" button).
  statusAside?: ReactNode
  // Shares the box's formatting row, at its right (the Lead's "Where we stand" button).
  formatAside?: ReactNode
  // The decisions deck is above the box and shows the asks: none are listed here.
  asksInDeck?: boolean
}

export interface ExtraLine {
  key: string
  at: number
  node: ReactNode
}

// The line above the box. In the lead chat ("quiet") its text is for screen readers only; space chats keep the dots and text.
function WorkingLine({ text, quiet = false }: { text: string | null; quiet?: boolean }) {
  return (
    <div className={`muted small working-line${quiet ? " shell-line" : ""}`} aria-live="polite">
      {text !== null &&
        (quiet ? (
          <span className="visually-hidden">{text}</span>
        ) : (
          <>
            <span className="typing" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            {text}
          </>
        ))}
    </div>
  )
}

type ChannelLine = { kind: "alert"; alert: UsageAlert; at: number } | { kind: "note"; note: Note; at: number } | { kind: "shell"; run: ShellRun; at: number } | { kind: "extra"; line: ExtraLine; at: number }

function rowAt(row: ChatRow): number | null {
  return row.kind === "message" ? Date.parse(row.message.at) : null
}

function channelLines(alerts: readonly UsageAlert[], notes: readonly Note[], runs: readonly ShellRun[], extra: readonly ExtraLine[]): ChannelLine[] {
  return [
    ...alerts.map((alert): ChannelLine => ({ kind: "alert", alert, at: alert.at })),
    ...notes.map((note): ChannelLine => ({ kind: "note", note, at: Date.parse(note.at) })),
    ...runs.map((run): ChannelLine => ({ kind: "shell", run, at: Date.parse(run.at) })),
    ...extra.map((line): ChannelLine => ({ kind: "extra", line, at: line.at })),
  ]
}

type FeedItem = { kind: "row"; row: ChatRow } | { kind: "notes"; notes: Note[] } | { kind: "line"; line: Exclude<ChannelLine, { kind: "note" }> }

// Notes with no row or other line between them are drawn together, so they can fold.
function groupNotes(items: readonly WithLines<ChatRow, ChannelLine>[]): FeedItem[] {
  const out: FeedItem[] = []
  for (const item of items) {
    if (item.kind === "row") out.push(item)
    else if (item.line.kind !== "note") out.push({ kind: "line", line: item.line })
    else {
      const last = out.at(-1)
      if (last?.kind === "notes") last.notes.push(item.line.note)
      else out.push({ kind: "notes", notes: [item.line.note] })
    }
  }
  return out
}

function rowKey(row: ChatRow): string {
  switch (row.kind) {
    case "day":
      return `day:${row.day}`
    case "new":
      return "new"
    case "message":
      return row.message.id
    default:
      row satisfies never
      return ""
  }
}

const LAND_GAP_PX = 8

// Where a row sits from the top of the feed's view.
function topIn(feed: HTMLElement, element: Element): number {
  return element.getBoundingClientRect().top - feed.getBoundingClientRect().top
}

// The first row in view and where it sits, kept so growth around it does not move what the owner reads.
function firstInView(feed: HTMLElement): { element: Element; top: number } | null {
  const top = feed.getBoundingClientRect().top
  for (const element of Array.from(feed.children)) {
    if (element.getBoundingClientRect().bottom > top) return { element, top: topIn(feed, element) }
  }
  return null
}

// Puts a row near the top of the feed's view; only the feed scrolls, never the page.
function scrollToRow(feed: HTMLElement, element: Element, behavior: ScrollBehavior = "auto"): void {
  feed.scrollTo({ top: feed.scrollTop + topIn(feed, element) - LAND_GAP_PX, behavior })
}

function rowOf(feed: HTMLElement, messageId: string): Element | null {
  const row = document.getElementById(messageDomId(messageId))
  return row !== null && feed.contains(row) ? row : null
}

// Lands on open (the latest message, or the first unread of several), follows new messages near the bottom,
// else holds the view still and counts them for the "new below" pill.
// newest changes with each new message or line; oldest changes when older messages come in above.
function useFeedScroll(spaceId: string, messages: readonly Message[], newId: string | null, newest: string, oldest: string | undefined, newScroll = 0) {
  const feed = useRef<HTMLOListElement>(null)
  // Near the bottom as of the last scroll.
  const pinned = useRef(true)
  const landedOn = useRef<string | null>(null)
  const lastId = useRef<string | null>(null)
  const lines = useRef(newest)
  const anchor = useRef<{ element: Element; top: number } | null>(null)
  const shape = useRef<{ spaceId: string; oldest: string | undefined; height: number } | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const [below, setBelow] = useState<NewBelow>(NO_NEW_BELOW)
  const belowNow = useRef(below)
  const [far, setFar] = useState(false)
  const reduceMotion = useReducedMotion()
  const showBelow = useCallback((next: NewBelow) => {
    belowNow.current = next
    setBelow(next)
  }, [])

  // Where the view stood when it last went to the bottom.
  const bottomTop = useRef(0)
  const toBottom = (element: HTMLElement): void => {
    element.scrollTop = element.scrollHeight
    bottomTop.current = element.scrollTop
  }
  // The user's own send: the feed glides down with the new bubble. bottomTop stays, so the scroll in progress keeps following.
  const glideToBottom = (element: HTMLElement): void => {
    const behavior = followBehavior(true, reduceMotion)
    if (behavior === "auto") return toBottom(element)
    element.scrollTo({ top: element.scrollHeight, behavior })
  }
  const remember = (element: HTMLElement, scrolled = false): void => {
    const near = nearBottom(element)
    pinned.current = scrolled ? followsAfterScroll(pinned.current, element.scrollTop, bottomTop.current, near) : near
    if (near) bottomTop.current = element.scrollTop
    anchor.current = firstInView(element)
  }
  // Content grew or shrank: the bottom stays in view when followed, else the row in view stays where it was.
  const hold = (element: HTMLElement): void => {
    if (pinned.current) {
      toBottom(element)
      return
    }
    const kept = anchor.current
    if (kept === null || !element.contains(kept.element)) return
    const moved = topIn(element, kept.element) - kept.top
    if (Math.abs(moved) >= 1) element.scrollTop += moved
  }

  useLayoutEffect(() => {
    const element = feed.current
    if (!element) return
    const watch = new ResizeObserver(() => hold(element))
    watch.observe(element)
    observer.current = watch
    return () => {
      watch.disconnect()
      observer.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const element = feed.current
    if (!element) return
    for (const row of Array.from(element.children)) observer.current?.observe(row)
    const last = shape.current
    shape.current = { spaceId, oldest, height: element.scrollHeight }
    const newestId = messages.at(-1)?.id ?? null
    const linesChanged = lines.current !== newest
    lines.current = newest
    if (landedOn.current !== spaceId) {
      toBottom(element)
      pinned.current = true
      if (messages.length === 0) return
      const landing = landingFor(messages, newId)
      const row = landing.kind === "message" ? (element.querySelector(".new-divider") ?? rowOf(element, landing.id)) : null
      if (row !== null) scrollToRow(element, row)
      landedOn.current = spaceId
      lastId.current = newestId
      showBelow(NO_NEW_BELOW)
      remember(element)
      return
    }
    // Older messages added above keep what is on screen where it was.
    if (last !== null && last.spaceId === spaceId && last.oldest !== oldest) {
      if (pinned.current) toBottom(element)
      else element.scrollTop += element.scrollHeight - last.height
      anchor.current = firstInView(element)
    }
    const arrived = arrivedAfter(messages, lastId.current)
    lastId.current = newestId
    if (arrived.length > 0) {
      const next = onArrived(belowNow.current, arrived, pinned.current)
      if (next.follow) {
        if (sending()) glideToBottom(element)
        else toBottom(element)
        pinned.current = true
      } else hold(element)
      if (next.state !== belowNow.current) showBelow(next.state)
      return
    }
    if (linesChanged || pinned.current) hold(element)
  })

  // The tab came back with something new: the divider goes near the top.
  const scrolled = useRef(newScroll)
  useLayoutEffect(() => {
    if (scrolled.current === newScroll) return
    scrolled.current = newScroll
    const element = feed.current
    const row = element?.querySelector(".new-divider")
    if (!element || !row) return
    scrollToRow(element, row)
    pinned.current = false
    remember(element)
    showBelow(NO_NEW_BELOW)
  }, [newScroll])

  const onScroll = (): boolean => {
    const element = feed.current
    if (!element) return false
    remember(element, true)
    const next = onScrolled(belowNow.current, pinned.current)
    if (next !== belowNow.current) showBelow(next)
    setFar(farFromBottom(element))
    return isNearTop(element)
  }
  const unpin = useCallback(() => {
    pinned.current = false
  }, [])
  // The pill: to the first new message, or the bottom when it is not loaded.
  const toNew = useCallback(() => {
    const element = feed.current
    if (!element) return
    const firstId = belowNow.current.firstId
    const row = firstId === null ? null : rowOf(element, firstId)
    if (row !== null) scrollToRow(element, row, "smooth")
    else element.scrollTo({ top: element.scrollHeight, behavior: "smooth" })
    showBelow(NO_NEW_BELOW)
  }, [showBelow])
  // The round button: smooth to the latest message.
  const toLatest = useCallback(() => {
    const element = feed.current
    if (!element) return
    element.scrollTo({ top: element.scrollHeight, behavior: jumpBehavior(reduceMotion) })
    showBelow(NO_NEW_BELOW)
  }, [showBelow, reduceMotion])
  return { feed, onScroll, unpin, below, toNew, far, toLatest }
}

function NewBelowPill({ count, far, onClick, onJump }: { count: number; far: boolean; onClick: () => void; onJump: () => void }) {
  const jump = jumpButton(far, count)
  return (
    <div className="feed-pill-dock" aria-live="polite">
      {jump.show && (
        <button type="button" className="feed-jump" aria-label="Jump to latest" title="Jump to latest" onClick={onJump}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" />
          </svg>
          {jump.dot && <span className="feed-jump-dot" data-testid="jump-dot" />}
        </button>
      )}
      {count > 0 && (
        <button type="button" className="feed-new-pill" onClick={onClick}>
          {newBelowText(count)}
        </button>
      )}
    </div>
  )
}

// A jump to a message older than what is loaded loads back to it first.
function useOlderJump(messages: readonly Message[], older: OlderMessages, onMissing: () => void, onFound: (id: string) => void) {
  const [waiting, setWaiting] = useState<string | null>(null)
  useEffect(() => {
    if (waiting === null || !messages.some((message) => message.id === waiting)) return
    setWaiting(null)
    onFound(waiting)
  }, [messages, waiting])
  return useCallback(
    (messageId: string) => {
      if (!older.more) return onMissing()
      setWaiting(messageId)
      void older.until(messageId).then((found) => {
        if (found) return
        setWaiting(null)
        onMissing()
      })
    },
    [older, onMissing],
  )
}

// Scrolls to a loaded message and marks it for a moment.
function useHighlight() {
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = useCallback((id: string) => {
    const element = document.getElementById(messageDomId(id))
    if (!element) return
    element.scrollIntoView({ block: "center", behavior: "smooth" })
    setHighlighted(id)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setHighlighted(null), HIGHLIGHT_MS)
  }, [])
  return { highlighted, show }
}

function useOlderNote(spaceId: string) {
  const [shownFor, setShownFor] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = useCallback(() => {
    setShownFor(spaceId)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setShownFor(null), OLDER_NOTE_MS)
  }, [spaceId])
  return { shown: shownFor === spaceId, show }
}

// The open tab for this space. Anything that wants the message box (a focus request, a jump, a mention, a reply) brings Messages back first.
function useSpaceTab(spaceId: string, wantsMessages: readonly unknown[]) {
  const [chosen, setChosen] = useState<ChosenTab | null>(readChosenTab)
  const [seen, setSeen] = useState(wantsMessages)
  const changed = seen.length !== wantsMessages.length || seen.some((value, index) => value !== wantsMessages[index])
  // Set during render, so the message box is shown before its own focus effect runs.
  if (changed) {
    setSeen(wantsMessages)
    if (tabFor(chosen, spaceId) !== "messages") setChosen({ spaceId, tab: "messages" })
  }
  useEffect(() => setChosen((current) => tabOnSpace(current, spaceId)), [spaceId])
  useEffect(() => {
    if (chosen !== null) saveChosenTab(chosen)
  }, [chosen])
  const choose = useCallback((tab: SpaceTab) => setChosen({ spaceId, tab }), [spaceId])
  return { tab: tabFor(chosen, spaceId), choose }
}

export function Channel(props: ChannelProps) {
  const { space, members, engineUp, selectedId, newId, mention, onDraft, onDraftSend, takeFocus, focusRequest, composerEpoch } = props
  const { onMentioned, onDetails, onSend, onNewAgent, onEndAgent } = props
  // The owner's sends the feed does not have yet show as bubbles; the box shows the draft without them.
  const pending = usePendingSends(space.id, props.messages, onSend, onDraftSend, props.draft)
  const { messages, draft } = { messages: pending.messages, draft: pending.shown }
  const { optimistic } = pending
  const saveShown = useCallback((id: string, text: string) => onDraft(id, optimistic.saved(text)), [onDraft, optimistic])
  const { myName, reactions, acknowledged, replying, reactError, onReact, onReply, onCancelReply } = props
  const { renameDraft, onRenameDraft, onRenameSpace, onCloseSpace, renameAsk, onRenameAsked, onRenameAgent, jump, onJumped } = props
  const { highlighted, show } = useHighlight()
  const { older: olderMessages } = props
  const shell = useShellRuns(space.id)
  const lastRun = shell.runs.at(-1)
  const extra = props.extraLines ?? []
  const { feed, onScroll, unpin, below, toNew, far, toLatest } = useFeedScroll(space.id, messages, newId, `${messages.at(-1)?.id ?? ""}:${props.notes.length}:${shell.runs.length}:${lastRun?.end ?? ""}:${extra.length}`, messages[0]?.id, props.newScroll)
  // "!command": resolves to the error text, or null once it started.
  const onShell = useCallback(
    async (paneId: string | null, command: string): Promise<string | null> => {
      const result = await startShellRun(space.id, paneId, command)
      if (!result.ok) return shellErrorText(result.error)
      shell.added(result.value)
      return null
    },
    [space.id, shell.added],
  )
  const older = useOlderNote(space.id)
  const tabIdBase = useId()
  const spaceTab = useSpaceTab(space.id, [focusRequest, jump?.n ?? null, mention, replying?.messageId ?? null])
  // On a phone each tab is a page with its own address, and that says which one shows.
  const phone = props.phone ?? null
  usePageInStep(phone, props.page, spaceTab.tab === "messages" ? undefined : spaceTab.tab, (page) => spaceTab.choose(tabOfPage(page)))
  const tab = props.inDrawer ? "messages" : phone !== null ? tabOfPage(props.page) : spaceTab.tab
  const Root = props.inDrawer ? "section" : "main"
  // Only an unanswered agent message is waiting, and only it can take a 👍.
  const byPane = new Map(members.map((agent) => [agent.paneId, agent]))
  const latest = latestPerPane(messages, foldedIds(props.notes, byPane.values()), heldPanes(byPane.values()))
  const liveCount = members.filter((agent) => !agent.gone).length
  const headChip = oneAgentChip(members, props.kinds, props.agentSwitches, engineUp)
  const named = namesAgents(members.map((agent) => agent.paneId), messages)
  const today = localDay(new Date().toISOString())
  // Messages are append-only, so the count and last id say whether the list changed between polls; only "taken in" is
  // set later.
  const takenIn = takenCount(messages)
  const lastId = messages.at(-1)?.id
  const standups = useMemo(() => standupGroups(messages), [space.id, messages.length, lastId, takenIn])
  // Autocomplete learns from this channel; the same while the messages and space are.
  const autocompleteSource = useMemo(() => ({ space, messages }), [space, messages])
  const standupEntries = (leadId: string): StandupEntry[] | null =>
    standups.members.get(leadId)?.map((member) => ({ name: shownAgentName(member, byPane.get(member.paneId)), receipt: receipt(member, messages, byPane.get(member.paneId)) })) ?? null
  const inLeadChat = useContext(LeadChatContext) !== null
  const deckHere = inLeadChat || props.asksInDeck === true
  // What the working line says; null when no one works. In the lead chat it also decides whether the tiny Shell shows.
  const workText = workingLineText(members, messages)
  const leadShell = useLeadShellValue()
  useReportWorking(leadShell, inLeadChat && workText !== null)
  // A 👍 on a lead message was sent as a prompt; the chat shows the 👍 on that message instead.
  // The reactions map is new each render, so the set is kept by its ids.
  const goAheads = goAheadPromptIds(messages, (id) => reactions.get(id)?.includes("👍") === true)
  const goAheadKey = [...goAheads].join(",")
  const hiddenPrompts = useMemo(() => new Set([...standups.hidden, ...goAheads]), [standups, goAheadKey])
  const rows = useMemo(() => chatRows(messages, { dayOf: localDay, newId, hidden: hiddenPrompts, folded: foldedReplyIds(props.notes), skipBlocked: deckHere }), [space.id, messages.length, lastId, takenIn, newId, hiddenPrompts, deckHere, props.notes])
  const showMessage = useCallback((id: string) => show(standups.leadOf.get(id) ?? id), [show, standups])
  const loadToJump = useOlderJump(
    messages,
    olderMessages,
    older.show,
    useCallback(
      (id: string) => {
        unpin()
        showMessage(id)
      },
      [unpin, showMessage],
    ),
  )
  const onFeedScroll = (): void => {
    if (onScroll() && olderMessages.more && !olderMessages.loading) void olderMessages.load()
  }
  // A feed too short to scroll fills itself from older messages.
  useEffect(() => {
    const element = feed.current
    if (element && tab === "messages" && olderMessages.more && !olderMessages.loading && needsMoreToScroll(element)) void olderMessages.load()
  }, [space.id, messages.length, tab, olderMessages.more, olderMessages.loading])
  const { byId, previousOf } = useMemo(() => {
    const previous = new Map<string, Message>()
    messages.forEach((message, index) => {
      if (index > 0) previous.set(message.id, messages[index - 1])
    })
    return { byId: new Map(messages.map((message) => [message.id, message])), previousOf: previous }
  }, [space.id, messages.length, lastId])

  // After the pin effects, so the jump wins over the scroll to the bottom.
  // Keyed on the jump only: it runs once per request, with the messages of that render.
  useEffect(() => {
    if (jump === null) return
    onJumped()
    if (!messages.some((message) => message.id === jump.messageId)) {
      loadToJump(jump.messageId)
      return
    }
    unpin()
    showMessage(jump.messageId)
  }, [jump])

  const shownNotes = withoutFinishedSetups(visibleNotes(props.notes))
  const liveBlocked = liveBlockedIds(messages, byPane)
  const asksHere = asksInChat(props.permissions ?? [], deckHere)
  const openBlocked = (on: BlockedOn): void => {
    if (on.kind === "cards") return props.onOpenCards?.()
    if (on.kind === "message") return showMessage(on.id)
    const element = document.getElementById(on.id)
    element?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    element?.focus({ preventScroll: true })
  }
  const blockedJump = (paneId: string): (() => void) | null => {
    const on = blockedOn(paneId, { agent: byPane.get(paneId), asks: asksHere, decisions: props.onOpenCards === undefined ? [] : (props.decisions ?? []), messages, acknowledged })
    return on === null ? null : () => openBlocked(on)
  }

  const renderRow = (row: ChatRow) => {
    switch (row.kind) {
      case "day":
        return (
          <li key={rowKey(row)} className="divider">
            <span>{dayLabel(row.day, today)}</span>
          </li>
        )
      case "new":
        return (
          <li key={rowKey(row)} className="divider new-divider">
            <span>{props.newLabel ?? "New"}</span>
          </li>
        )
      case "message": {
        const system = systemLineOf(row.message)
        if (system !== null) return <SystemLineRow key={rowKey(row)} id={messageDomId(row.message.id)} line={system.line} full={system.full} at={row.message.at} />
        // Answered since: nothing to do, so one dim line.
        if (row.message.kind === "blocked" && !liveBlocked.has(row.message.id))
          return (
            <li key={rowKey(row)} id={messageDomId(row.message.id)} className="quiet-line">
              <span className="quiet-text">{shownAgentName(row.message, byPane.get(row.message.paneId))} was blocked</span>
              <time className="note-time" dateTime={row.message.at}>
                {formatTime(row.message.at)}
              </time>
            </li>
          )
        return (
          <MessageItem
            key={pending.aliases.get(row.message.id) ?? rowKey(row)}
            message={row.message}
            agent={byPane.get(row.message.paneId)}
            myName={myName}
            messages={messages}
            acknowledged={acknowledged}
            first={row.first}
            named={named}
            waiting={latest.has(row.message.id) && byPane.get(row.message.paneId)?.limitWait === undefined && waitsForYou(row.message, acknowledged)}
            latest={latest.has(row.message.id) && sameSession(row.message, byPane.get(row.message.paneId), props.notes)}
            receipt={standups.members.has(row.message.id) || pending.view.views.has(row.message.id) ? null : receipt(row.message, messages, byPane.get(row.message.paneId))}
            standup={standupEntries(row.message.id)}
            engineUp={engineUp}
            selected={row.message.id === selectedId}
            highlighted={row.message.id === highlighted}
            reactions={reactions.get(row.message.id) ?? NO_REACTIONS}
            leadReactions={props.leadReactions.get(row.message.id) ?? NO_LEAD_REACTIONS}
            quote={quoteFor(row.message, previousOf.get(row.message.id), byId, myName, byPane, goAheads)}
            reactError={reactError?.messageId === row.message.id ? reactError.text : null}
            onDetails={onDetails}
            onWhatItDid={props.onWhatItDid}
            onReact={onReact}
            onReply={onReply}
            onQuote={showMessage}
            switches={props.agentSwitches}
            onMention={props.onMention}
            onEndAgent={onEndAgent}
            onBlocked={row.message.kind === "blocked" ? blockedJump(row.message.paneId) : null}
          />
        )
      }
      default:
        row satisfies never
        return null
    }
  }

  return (
    <Root className={props.inDrawer ? "channel bubble-chat in-drawer" : "channel bubble-chat"} aria-label={space.label}>
      {!props.inDrawer && <SpaceHeader
        key={space.id}
        space={space}
        liveCount={liveCount}
        disabled={!engineUp}
        renameDraft={renameDraft}
        onRenameDraft={onRenameDraft}
        onRename={onRenameSpace}
        onClose={onCloseSpace}
        renameAsk={renameAsk}
        onRenameAsked={onRenameAsked}
        tab={tab}
        onTab={spaceTab.choose}
        tabIdBase={tabIdBase}
        phone={phone}
        page={props.page}
        headChip={headChip}
      />}
      <div className="space-tab-panel" role="tabpanel" id={panelDomId(tabIdBase, "about")} aria-labelledby={tabDomId(tabIdBase, "about")} hidden={tab !== "about"}>
        {tab === "about" && <SpaceAboutPanel key={space.id} space={space} disabled={!engineUp} onSaved={props.onAboutSaved} />}
      </div>
      <div className="space-tab-panel" role="tabpanel" id={panelDomId(tabIdBase, "settings")} aria-labelledby={tabDomId(tabIdBase, "settings")} hidden={tab !== "settings"}>
        {tab === "settings" && <SpaceSettingsPanel key={space.id} space={space} disabled={!engineUp} onSaved={props.onAboutSaved} />}
      </div>
      <div className="space-tab-panel" role="tabpanel" id={panelDomId(tabIdBase, "links")} aria-labelledby={tabDomId(tabIdBase, "links")} hidden={tab !== "links"}>
        {tab === "links" && <SpaceLinksPanel key={space.id} space={space} disabled={!engineUp} onSaved={props.onAboutSaved} />}
      </div>
      <div className="space-tab-panel" role="tabpanel" id={panelDomId(tabIdBase, "progress")} aria-labelledby={tabDomId(tabIdBase, "progress")} hidden={tab !== "progress"}>
        {tab === "progress" && (
          <ProgressPanel
            space={space}
            agents={members}
            messages={messages}
            kinds={props.kinds}
            decisions={props.decisions ?? []}
            asks={props.permissions ?? []}
            engineUp={engineUp}
            onPlanChanged={() => void props.onAboutSaved()}
            onAskLead={props.onAskLead}
            onOpenWaiting={(row) => (row.kind === "card" && !deckHere ? props.onOpenCards?.() : spaceTab.choose("messages"))}
          />
        )}
      </div>
      {/* Kept mounted while hidden, so the feed keeps its scroll and the message box its text. */}
      <div className="messages-panel" role="tabpanel" id={panelDomId(tabIdBase, "messages")} aria-labelledby={tabDomId(tabIdBase, "messages")} hidden={tab !== "messages"}>
        {older.shown && (
          <p className="muted small jump-note" role="status">
            That message is older than what is loaded.
          </p>
        )}
        <LimitWaitsContext.Provider value={limitWaitIds(members)}>
        <PendingViewContext.Provider value={pending.view}>
        <ol className={`feed${inLeadChat ? " shell-feed" : ""}`} ref={feed} onScroll={onFeedScroll}>
          {olderMessages.more && (
            <li className="muted small older-loading" role="status">
              {olderMessages.loading ? "Loading older…" : ""}
            </li>
          )}
          {messages.length === 0 && shell.runs.length === 0 && extra.length === 0 && props.emptyText !== "" && (
            <li className="muted empty">{props.emptyText ?? (liveCount === 0 ? "No agents yet. Type $new to start one." : "No messages yet. Mention an agent to give it work.")}</li>
          )}
          {messages.length === 0 && shell.runs.length === 0 && extra.length === 0 && props.emptyArt != null && <li className="empty-art">{props.emptyArt}</li>}
          {groupNotes(interleaveLines(rows, channelLines(props.alerts, inLeadChat ? leadChatLines(shownNotes) : shownNotes, shell.runs, extra), rowAt, (line) => line.at)).map((item) => {
            if (item.kind === "row") return renderRow(item.row)
            if (item.kind === "notes") return <NoteLines key={`notes:${item.notes[0].id}`} notes={item.notes} named={named} onShowNotebook={props.agentSwitches.onShowNotebook} />
            const { line } = item
            if (line.kind === "extra")
              return (
                <li key={line.line.key} className="feed-extra">
                  {line.line.node}
                </li>
              )
            if (line.kind === "shell") return <ShellRunBlock key={line.run.id} run={line.run} agents={members} onChanged={() => void shell.refresh()} />
            return <UsageAlertLine key={line.alert.id} alert={line.alert} />
          })}
          {inLeadChat && workText !== null && (
            <li className="ls-dots-row" aria-hidden="true">
              <div className="ls-dots">
                <i />
                <i />
                <i />
              </div>
            </li>
          )}
        </ol>
        </PendingViewContext.Provider>
        </LimitWaitsContext.Provider>
        <NewBelowPill count={below.count} far={far} onClick={toNew} onJump={toLatest} />
        <PermissionAsks asks={asksHere} members={members} />
        <HandoverAsks members={members} onChosen={props.onAboutSaved} />
        <LeadQueuedLines members={members} />
        <AgentNotice text={props.notice ?? null} />
        {props.aboveComposer}
        {/* Under the deck, right above the box. */}
        {props.statusAside === undefined && props.formatAside === undefined ? (
          <WorkingLine text={workText} quiet={inLeadChat} />
        ) : (
          <div className="status-row">
            <WorkingLine text={workText} quiet={inLeadChat} />
            {props.statusAside}
          </div>
        )}
        <Composer
          key={`${space.id}:${composerEpoch}`}
          spaceId={space.id}
          channelLabel={space.label}
          placeholder={props.placeholder ?? (props.inDrawer && members.length === 1 ? replyPlaceholder(members[0].name) : undefined)}
          hint={props.composerHint}
          prefill={props.prefill}
          besideSend={props.composerBesideSend}
          formatAside={props.formatAside}
          insert={props.composerInsert}
          onStatus={props.onStatus}
          agents={members}
          disabled={!engineUp}
          mention={mention}
          draft={draft}
          onDraft={saveShown}
          onDraftSend={onDraftSend}
          optimistic={optimistic}
          takeFocus={takeFocus}
          focusRequest={focusRequest}
          replying={replying}
          onCancelReply={onCancelReply}
          onMentioned={onMentioned}
          onSend={onSend}
          onNewAgent={onNewAgent}
          onEndAgent={onEndAgent}
          onRenameSpace={onRenameSpace}
          onCloseSpace={onCloseSpace}
          onRenameAgent={onRenameAgent}
          onStandup={props.onStandup}
          onShell={onShell}
          onSwitchSettings={props.onSwitchSettings}
          onStartFresh={props.onStartFresh}
          kinds={props.kinds}
          room={props.inDrawer ? feed : undefined}
          autocomplete={autocompleteSource}
        />
      </div>
    </Root>
  )
}

// A project with one live agent shows where it runs in its header; the chip opens the model picker.
function oneAgentChip(members: readonly Agent[], kinds: Readonly<Record<string, string>>, switches: AgentSwitches, engineUp: boolean): ReactNode {
  const live = members.filter((agent) => !agent.gone)
  if (live.length !== 1) return null
  const agent = live[0]
  const offered = switchOffer(agent, engineUp, switches.models, switches.efforts).offered
  return <PlaceHeadChip agent={agent} kind={kindLabel(kinds, agent.agentType)} onModel={offered ? () => switches.onSwitchModel(agent) : null} />
}
