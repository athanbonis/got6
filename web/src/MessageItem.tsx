import { useContext, useEffect, useRef, useState, type ReactNode } from "react"
import type { Agent, LeadReactionEmoji, Message, ReactionEmoji } from "../../src/shared/types.js"
import { shownMessageText, shownReplyText } from "../../src/shared/replyMarkers.js"
import { LEAD_REACTION_LABEL } from "../../src/shared/leadReact.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import { avatarMenuItems } from "./agentMenu.js"
import { BrandIcon } from "./BrandIcon.js"
import { SpaceChips } from "./SpaceChips.js"
import { checkedFooter } from "../../src/shared/recordCheck.js"
import { LeadChatContext, LeadNameContext, withoutLeadMention } from "./leadMention.js"
import { actionBarPlacement, bubbleLook } from "./bubbles.js"
import { linkKind } from "./linkBrand.js"
import { shownAgentName } from "./agentRename.js"
import type { AgentSwitches, MenuItem } from "./menuTypes.js"
import { ActionIcon } from "./ActionIcon.js"
import { Avatar } from "./Avatar.js"
import { CopyButton, useCopy } from "./CopyButton.js"
import type { CopyState } from "./copyCode.js"
import { SpeakButton } from "./SpeakButton.js"
import { useLeadShellValue } from "./leadShell/leadShellContext.js"
import { speakReply, speakingNow, stopSpeech } from "./speech.js"
import { useContextMenu } from "./ContextMenu.js"
import { collapsedText, dotState, hasDetails, type Receipt, type ReplyMessage } from "./derive.js"
import { formatClock, formatFull } from "./format.js"
import { standupLine, type StandupEntry } from "./standup.js"
import { shownLeadName, shownLeadText } from "./leadDesk.js"
import { useNoHover } from "./mediaMatch.js"
import { useLongPress } from "./useLongPress.js"
import { copyableText, replyActions, type MessageActionId, type ReplyActionId, type ReplyState } from "./messageActions.js"
import { MessageSheet } from "./MessageSheet.js"
import { ReplyTag } from "./ReplyTag.js"
import { MoreIcon } from "./MoreIcon.js"
import { selectedProps, useSelectedItem } from "./keyboard.js"
import { linkAccessibleName } from "../../src/shared/linkKinds.js"
import { MAX_LINK_BUTTONS, visibleLinkButtons } from "./linkKinds.js"
import { safeHref } from "./linkify.js"
import { messageMenuItems } from "./menuItems.js"
import { MarkUnreadContext, messageUnreadItem } from "./markUnread.js"
import { MyAvatarContext } from "./myAvatar.js"
import type { Quote } from "./replies.js"
import { FormattedText } from "./FormattedText.js"
import { RefSpaceContext } from "./commitCheck.js"
import { PasteChip } from "./PasteChip.js"
import { pastedSegments } from "./pastedText.js"
import { MessageImages } from "./MessageImages.js"
import { LocalImages } from "./LocalImages.js"
import { ticksFor } from "./ticks.js"
import { StatusDot } from "./StatusDot.js"
import { InterimNote } from "./TeamList.js"
import { ContextPeek, useContextLimit } from "./UsageMeters.js"
import { ArtifactChip } from "./ArtifactChip.js"
import { ClaudeArtifactChip } from "./ClaudeArtifactChip.js"
import type { ArtifactLink } from "../../src/shared/artifactLinks.js"
import { MessageGallery } from "./MessageGallery.js"
import { useOnHost } from "./onHost.js"
import type { PendingStatus } from "./pendingSend.js"
import { PendingViewContext } from "./usePendingSends.js"
import { pageLinePaths } from "./pageChips.js"
import { artifactPathsFor, blocksFor, htmlLinksFor, linkButtonsFor, localImagesFor, mdPathsFor } from "./textCache.js"
import { HtmlPreviewChip } from "./HtmlPreviewChip.js"
import { MdPreviewChip } from "./MdPreviewChip.js"
import { updatedChipsOf, type UpdatedChips } from "./updatedPreviews.js"

const REACTION_LABEL: Record<ReactionEmoji, string> = {
  "👍": "Go ahead",
  "✅": "Got it",
}

interface MessageItemProps {
  message: Message
  agent: Agent | undefined
  myName: string
  messages: Message[]
  acknowledged: ReadonlySet<string>
  // First of a group: shows avatar, name and time.
  first: boolean
  // The chat has several agents: each agent's run starts with its name.
  named: boolean
  waiting: boolean
  // The newest message to or from its pane; only then is a 👍 offered.
  latest: boolean
  receipt: Receipt | null
  // Set on the first prompt of a standup: every agent it asked, with its receipt.
  standup: readonly StandupEntry[] | null
  engineUp: boolean
  selected: boolean
  highlighted: boolean
  reactions: readonly ReactionEmoji[]
  // The lead's reactions on this message of mine.
  leadReactions: readonly LeadReactionEmoji[]
  quote: Quote | null
  reactError: string | null
  onDetails: (message: ReplyMessage) => void
  onWhatItDid: (message: ReplyMessage) => void
  onReact: (message: ReplyMessage, emoji: ReactionEmoji) => void
  onReply: (message: ReplyMessage) => void
  onQuote: (id: string) => void
  switches: AgentSwitches
  onMention: (agent: Agent) => void
  onEndAgent: (agent: Agent) => void
  // A blocked notice: goes to what the agent waits on; null when the page does not know.
  onBlocked: (() => void) | null
}

function Stamp({ at, visible }: { at: string; visible: boolean }) {
  return (
    <time className={visible ? "time" : "time hover-time"} dateTime={at} title={formatFull(at)}>
      {formatClock(at)}
    </time>
  )
}

// Buttons follow the text on screen, so a collapsed reply only offers the links it shows.
function ReplyText({ id, text }: { id: string; text: string }) {
  const [expanded, setExpanded] = useState(false)
  const collapsed = collapsedText(text)
  const preview = collapsed !== null && !expanded
  const shown = preview && collapsed !== null ? collapsed : text
  return (
    <>
      <div className="msg-text">
        <FormattedText id={id} text={shown} preview={preview} pages />
        {collapsed !== null && (
          <button type="button" className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "less" : "more"}
          </button>
        )}
      </div>
      <LinkButtons id={id} text={shown} preview={preview} />
    </>
  )
}

function LinkButtons({ id, text, preview }: { id: string; text: string; preview: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const firstMore = useRef<HTMLAnchorElement>(null)
  const focusMore = useRef(false)
  useEffect(() => {
    if (!focusMore.current) return
    focusMore.current = false
    firstMore.current?.focus()
  }, [expanded])
  const { shown, hidden } = visibleLinkButtons(linkButtonsFor(id, text, preview), expanded)
  if (shown.length === 0) return null
  const expand = (): void => {
    focusMore.current = true
    setExpanded(true)
  }
  return (
    <div className="link-buttons">
      {shown.map((button, index) => {
        const href = safeHref(button.url)
        if (href === null) return null
        const name = linkAccessibleName(button)
        const brand = linkKind(href)
        return (
          <a
            key={button.url}
            ref={index === MAX_LINK_BUTTONS ? firstMore : undefined}
            className="link-button"
            href={href}
            title={name}
            aria-label={name}
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* Always a label; GitHub and Slack links get their mark in front. */}
            {brand !== null && <BrandIcon brand={brand} />}
            {button.text}
          </a>
        )
      })}
      {hidden > 0 && (
        <button type="button" className="link-button more" onClick={expand}>
          +{hidden} more
        </button>
      )}
    </div>
  )
}

// A chip under the bubble for each local page it links; the path in the text stays a path link.
// updated: files the reply's turn changed that an earlier message showed, shown again and marked.
// claudeArtifacts: claude.ai artifacts the turn created or updated, as link cards.
function PreviewChips({ id, text, updated, claudeArtifacts = [] }: { id: string; text: string; updated: UpdatedChips; claudeArtifacts?: readonly ArtifactLink[] }) {
  // A page alone on its line already shows as its chip in the text.
  const inText = pageLinePaths(blocksFor(id, text, false))
  const links = htmlLinksFor(id, text).filter((link) => !inText.has(link.path))
  const notes = mdPathsFor(id, text)
  const onHost = useOnHost()
  const artifacts = onHost ? [] : artifactPathsFor(id, text)
  if (links.length === 0 && notes.length === 0 && artifacts.length === 0 && updated.notes.length === 0 && updated.pages.length === 0 && claudeArtifacts.length === 0) return null
  return (
    <div className="preview-chips">
      {links.map((link) => (
        <HtmlPreviewChip key={`${link.path}${link.query}${link.hash}`} link={link} />
      ))}
      {notes.map((path) => (
        <MdPreviewChip key={path} path={path} />
      ))}
      {artifacts.map((path) => (
        <ArtifactChip key={path} path={path} />
      ))}
      {updated.pages.map((link) => (
        <HtmlPreviewChip key={`updated:${link.path}`} link={link} updated />
      ))}
      {updated.notes.map((path) => (
        <MdPreviewChip key={`updated:${path}`} path={path} updated />
      ))}
      {claudeArtifacts.map((link) => (
        <ClaudeArtifactChip key={link.url} link={link} />
      ))}
    </div>
  )
}

function QuoteLine({ quote, onQuote }: { quote: Quote | null; onQuote: (id: string) => void }) {
  if (quote === null) return null
  return (
    <button type="button" className="quote-ref muted small" title="Show the original message" onClick={() => onQuote(quote.id)}>
      {quote.text}
    </button>
  )
}

function ReactionChips({ reactions, myName }: { reactions: readonly ReactionEmoji[]; myName: string }) {
  if (reactions.length === 0) return null
  return (
    <div className="reactions">
      {reactions.map((emoji) => (
        <span key={emoji} className="reaction" title={`${myName}: ${REACTION_LABEL[emoji]}`}>
          <span aria-hidden="true">{emoji}</span>
          <span className="visually-hidden">You reacted: {REACTION_LABEL[emoji]}</span>
        </span>
      ))}
    </div>
  )
}

// The lead's answer to my message when a reply would only say "got it": small pills under my bubble.
function LeadReactionChips({ reactions, leadName }: { reactions: readonly LeadReactionEmoji[]; leadName: string }) {
  if (reactions.length === 0) return null
  return (
    <div className="reactions lead-reactions">
      {reactions.map((emoji) => (
        <span key={emoji} className="reaction" title={`${leadName}: ${LEAD_REACTION_LABEL[emoji]}`}>
          <span aria-hidden="true">{emoji}</span>
          <span className="visually-hidden">
            {leadName} reacted: {LEAD_REACTION_LABEL[emoji]}
          </span>
        </span>
      ))}
    </div>
  )
}

// What a reply can do, with each action's work; the toolbar and the touch sheet share it.
interface ReplyTools {
  // null where there is no hover: the "..." button has them instead.
  bar: Omit<ReplyState, "speaking"> | null
  // Read aloud and Copy already sit under the reply, as icons.
  iconsBelow: boolean
  act: (id: MessageActionId) => void
  copy: CopyState
}

function ReplyToolbar({ message, agent, bar, iconsBelow, act, copy }: { message: ReplyMessage; agent: Agent | undefined; bar: Omit<ReplyState, "speaking">; iconsBelow: boolean; act: (id: ReplyActionId) => void; copy: CopyState }) {
  return (
    <div className="msg-actions" role="group" aria-label={`Actions for ${shownAgentName(message, agent)}'s message`}>
      {/* The speak button knows by itself whether it is reading. */}
      {replyActions({ ...bar, speaking: false }, iconsBelow).map(({ id, label, icon, emoji, disabled }) => {
        if (id === "speak") return <SpeakButton key={id} id={message.id} text={shownReplyText(message.text)} />
        return (
          <button
            key={id}
            type="button"
            className="act"
            disabled={disabled}
            onClick={() => act(id)}
            {...(emoji !== undefined ? { title: label, "aria-label": label } : {})}
            {...(id === "screen" ? { "aria-haspopup": "dialog" as const } : {})}
          >
            {emoji ??
              (id === "copy" && copy === "copied" ? (
                <>
                  <ActionIcon name="check" />
                  Copied
                </>
              ) : (
                <>
                  <ActionIcon name={icon} />
                  {label}
                </>
              ))}
          </button>
        )
      })}
    </div>
  )
}

function ReplyBody({ message, agent, myName, waiting, latest, reactions, reactError, tools }: Pick<MessageItemProps, "myName" | "latest" | "reactions" | "reactError"> & {
  message: ReplyMessage
  agent: Agent | undefined
  waiting: boolean
  tools: ReplyTools
}) {
  const inLeadChat = useContext(LeadChatContext)
  return (
    <>
      <ReplyText id={message.id} text={shownReplyText(message.text)} />
      {inLeadChat !== null && message.activity !== undefined && <ReplyTag messageId={message.id} />}
      <InterimNote message={message} agent={agent} latest={latest} />
      {waiting && <p className="needs-tag small">Needs your answer</p>}
      <ReactionChips reactions={reactions} myName={myName} />
      {reactError !== null && (
        <p className="inline-error" role="alert">
          {reactError}
        </p>
      )}
      {tools.bar !== null && <ReplyToolbar message={message} agent={agent} bar={tools.bar} iconsBelow={tools.iconsBelow} act={tools.act} copy={tools.copy} />}
    </>
  )
}

function BlockedBody({ onOpen }: { onOpen: (() => void) | null }) {
  const text = "Blocked, waiting for you"
  if (onOpen === null) return <div className="msg-text">{text}</div>
  return (
    <button type="button" className="msg-text blocked-open" title="Show what it waits on" onClick={onOpen}>
      {text}
      <span aria-hidden="true"> ›</span>
    </button>
  )
}

function Mention({ name }: { name: string }) {
  return (
    <>
      <span className="mention">@{name}</span>{" "}
    </>
  )
}

// My message, with each long paste folded into a chip.
function PromptText({ id, text, pastes, lead }: { id: string; text: string; pastes: readonly PastedRange[] | undefined; lead: ReactNode }) {
  const segments = pastedSegments(text, pastes)
  if (segments.length === 1 && segments[0].kind === "text") return <FormattedText id={id} text={text} lead={lead} />
  return (
    <>
      {segments[0].kind === "paste" && <div className="rt-line">{lead}</div>}
      {segments.map((segment, index) =>
        segment.kind === "paste" ? <PasteChip key={index} text={segment.text} /> : <FormattedText key={index} id={`${id}:${index}`} text={segment.text} lead={index === 0 ? lead : null} />,
      )}
    </>
  )
}

function TickMark({ receipt }: { receipt: Receipt }) {
  const ticks = ticksFor(receipt)
  return (
    <div className={`msg-ticks${ticks.read ? " read" : ""}`} role="img" aria-label={ticks.label} title={ticks.label}>
      {ticks.count === 2 ? "✓✓" : "✓"}
    </div>
  )
}

// My message while it goes to the agent: a small clock where the tick will be. When it failed, the way to send it again.
function PendingMark({ status, onRetry, onEdit, onDismiss }: { status: PendingStatus; onRetry: () => void; onEdit: () => void; onDismiss: () => void }) {
  if (status === "pending")
    return (
      <div className="msg-ticks msg-sending" role="img" aria-label="Sending" title="Sending">
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.1" />
          <path d="M6 3.4V6l1.8 1.1" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      </div>
    )
  return (
    <div className="msg-notsent" role="status">
      Not sent ·{" "}
      <button type="button" className="link" onClick={onRetry}>
        Retry
      </button>{" "}
      ·{" "}
      <button type="button" className="link" onClick={onEdit}>
        Edit
      </button>{" "}
      ·{" "}
      <button type="button" className="link" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  )
}

function Body(props: MessageItemProps & { tools: ReplyTools; pending?: { status: PendingStatus; retry: () => void; edit: () => void; dismiss: () => void } }) {
  const { message, agent, receipt, standup } = props
  // In the Lead chat the owner only ever talks to the lead: no "@lead" in front.
  const leadName = useContext(LeadChatContext)
  switch (message.kind) {
    case "prompt":
      if (standup !== null) return <div className="msg-text">{standupLine(message.text, standup)}</div>
      return (
        <>
          <div className="msg-text">
            {leadName === null ? (
              <PromptText id={message.id} text={shownLeadText(message)} pastes={message.pastes} lead={<Mention name={shownAgentName(message, agent)} />} />
            ) : (
              <PromptText id={message.id} text={message.pastes === undefined ? withoutLeadMention(shownLeadText(message), leadName) : message.text} pastes={message.pastes} lead={null} />
            )}
          </div>
          {message.images !== undefined && message.images.length > 0 && <MessageImages ids={message.images} files={message.files} />}
          {message.talk === true && (
            <span className="muted small talk-mark" title="Said in Talk mode">
              Talk
            </span>
          )}
          {message.device !== undefined && (
            <span className="muted small talk-mark" title="Sent from a paired device">
              from {message.device}
            </span>
          )}
          {receipt && <TickMark receipt={receipt} />}
          {props.pending !== undefined && <PendingMark status={props.pending.status} onRetry={() => props.pending?.retry()} onEdit={() => props.pending?.edit()} onDismiss={() => props.pending?.dismiss()} />}
        </>
      )
    case "reply":
      return <ReplyBody {...props} message={message} />
    case "blocked":
      return <BlockedBody onOpen={props.onBlocked} />
    default:
      message satisfies never
      return null
  }
}

export function messageDomId(id: string): string {
  return `msg-${id}`
}

function selectContents(element: Element): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function selectionInside(selection: Selection | null, element: Element | null): boolean {
  if (selection === null || element === null || selection.isCollapsed || selection.rangeCount === 0) return false
  return element.contains(selection.getRangeAt(0).commonAncestorContainer)
}

function textOf(message: Message): string {
  return message.kind === "prompt" ? shownLeadText(message) : shownMessageText(message)
}

export function MessageItem(props: MessageItemProps) {
  return (
    <RefSpaceContext.Provider value={props.message.workspaceId}>
      <MessageGallery text={textOf(props.message)} fromOwner={props.message.kind === "prompt"}>
        <MessageRow {...props} />
      </MessageGallery>
    </RefSpaceContext.Provider>
  )
}

function MessageRow(props: MessageItemProps) {
  const { message, agent, myName, messages, acknowledged, first, selected, highlighted, quote, onQuote } = props
  const { engineUp, latest, reactions, onReact, onReply, onDetails } = props
  const ref = useSelectedItem<HTMLLIElement>(selected)
  // The agent is live and the engine up: Reply and 👍 need it.
  const usable = agent !== undefined && !agent.gone && engineUp
  const agentName = shownAgentName(message, agent)
  const mine = message.kind === "prompt"
  // Still going to the agent, or not sent: a bubble of my own that nothing can act on yet.
  const pendingView = useContext(PendingViewContext)
  const pendingOf = pendingView.views.get(message.id)
  const pend = pendingOf === undefined ? undefined : { status: pendingOf.status, retry: () => pendingView.retry(pendingOf.key), edit: () => pendingView.edit(pendingOf.key), dismiss: () => pendingView.dismiss(pendingOf.key) }
  // A prompt the lead sent shows the lead as its author, tagged.
  const leadNameNow = useContext(LeadNameContext)
  const fromLead = shownLeadName(message, leadNameNow)
  const who = fromLead ?? (mine ? myName : agentName)
  const copier = useCopy()
  // After "Select text" the phone's own long-press selection works on this message until the selection leaves it.
  const [selecting, setSelecting] = useState(false)
  const [barAt, setBarAt] = useState<"above" | "inside">("above")
  const markUnread = useContext(MarkUnreadContext)
  const peekLimit = useContextLimit(agent)
  const noHover = useNoHover()
  const [sheetOpen, setSheetOpen] = useState(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const replyState = {
    latest,
    usable,
    reactions,
    fromLead: agent?.deskLead === true,
    details: message.kind === "reply" && hasDetails(message),
    activity: message.kind === "reply" && message.activity !== undefined,
  }
  const act = (id: MessageActionId): void => {
    if (id === "copy") return copier.copy(copyableText(message.kind, textOf(message)))
    if (id === "selectText") {
      setSelecting(true)
      // After the sheet has closed and given focus back, so nothing clears the selection.
      window.setTimeout(() => {
        const text = ref.current?.querySelector(".msg-bubble, .msg.wide > .msg-main")
        if (text) selectContents(text)
      }, 0)
      return
    }
    if (id === "markUnread") return markUnread(message.workspaceId, message.id)
    if (message.kind !== "reply") return
    switch (id) {
      case "reply":
        return onReply(message)
      case "goAhead":
        return onReact(message, "👍")
      case "gotIt":
        return onReact(message, "✅")
      case "speak":
        return speakingNow() === message.id ? stopSpeech() : void speakReply(message.id, shownReplyText(message.text))
      case "details":
        return onDetails(message)
      case "steps":
        return props.onWhatItDid(message)
      case "screen":
        return props.switches.onShowScreen({ paneId: message.paneId, name: agentName }, message.id)
      default:
        id satisfies never
    }
  }
  const menu = useContextMenu(() => {
    const items = messageMenuItems(message.kind, replyState).map((item): MenuItem => ({ ...item, onSelect: () => act(item.id) }))
    items.push(messageUnreadItem(() => act("markUnread")))
    return { label: `Message from ${who}`, items }
  })
  // On a phone a long-press opens the actions, like a messenger; the button stays for screen readers only.
  const longPress = useLongPress(noHover && pend === undefined && !selecting, () => setSheetOpen(true))
  useEffect(() => {
    if (!selecting) return
    const check = (): void => {
      if (!selectionInside(window.getSelection(), ref.current)) setSelecting(false)
    }
    // Checked once the new selection is in place, then whenever it changes.
    const first = window.setTimeout(() => document.addEventListener("selectionchange", check), 50)
    return () => {
      window.clearTimeout(first)
      document.removeEventListener("selectionchange", check)
    }
  }, [selecting])
  const inNewShell = useLeadShellValue() !== null
  // Under a reply in the lead shell: Read aloud and Copy, as icons.
  const replyFooter = inNewShell && !mine && message.kind === "reply"
  const more = noHover && (
    <>
      <button ref={moreButton} type="button" className="visually-hidden" aria-haspopup="dialog" aria-expanded={sheetOpen} aria-label={`Actions for ${mine ? "your" : `${who}'s`} message`} onMouseDown={(event) => event.preventDefault()} onClick={() => setSheetOpen(true)}>
        <MoreIcon />
      </button>
      {sheetOpen && <MessageSheet message={message} who={who} state={replyState} iconsBelow={replyFooter} opener={moreButton} onAction={act} onClose={() => setSheetOpen(false)} />}
    </>
  )
  const myAvatar = useContext(MyAvatarContext)
  const inLeadChat = useContext(LeadChatContext)
  const buildAvatarMenu = (): MenuItem[] =>
    mine ? [] : avatarMenuItems(agent, engineUp, props.switches, { mention: props.onMention, end: props.onEndAgent })
  const avatarMenu = useContextMenu(() => ({ label: `${agentName} menu`, items: buildAvatarMenu() }))
  const hasAvatarMenu = buildAvatarMenu().length > 0
  const bubble = bubbleLook(message.kind, first, props.named)
  const face = (
    <Avatar
      name={who}
      me={mine && fromLead === null}
      avatar={fromLead !== null ? null : mine ? myAvatar : (agent?.avatar ?? null)}
      size="small"
      lead={fromLead !== null || (!mine && agent?.deskLead === true)}
      muted={!mine && (agent === undefined || agent.gone)}
      // No online dot on the lead: the Lead chat says so in words when it can't respond.
      badge={mine || agent?.deskLead === true ? undefined : <StatusDot state={dotState(agent, messages, acknowledged)} />}
    />
  )
  const peekUsage = mine || agent === undefined || agent.gone ? null : agent.usage
  const avatarSlot = (
    <ContextPeek usage={peekUsage} limit={peekLimit}>
      {(describedBy) =>
        hasAvatarMenu ? (
          <button type="button" className="avatar-button" aria-haspopup="menu" aria-label={`${agentName} menu`} aria-describedby={describedBy} onClick={avatarMenu.onOpenClick}>
            {face}
          </button>
        ) : (
          face
        )
      }
    </ContextPeek>
  )
  const content = (
    <>
      <QuoteLine quote={quote} onQuote={onQuote} />
      <Body {...props} tools={{ bar: noHover ? null : replyState, iconsBelow: replyFooter, act, copy: copier.state }} pending={pend} />
      {/* Said here when nothing else shows it: the sheet has closed, or the clipboard refused. */}
      <p className="muted small copy-status" role="status">
        {copier.state === "failed" ? `Could not copy. ${noHover ? "Use Select text, then copy." : "Select the text and copy it instead."}` : copier.state === "copied" && noHover && !replyFooter ? "Copied" : ""}
      </p>
    </>
  )
  const className = `msg${first ? " first" : ""}${mine ? "" : " agent"}${props.waiting ? " waiting" : ""}${selected ? " selected" : ""}${highlighted ? " highlighted" : ""}`
  if (bubble.side !== "wide") {
    // A messenger bubble; its action bar sits above it, measured on hover or focus.
    const placeBar = (): void => {
      const row = ref.current
      const feed = row?.closest(".feed")
      const bar = row?.querySelector(".msg-actions")
      if (!row || !feed || !bar) return
      setBarAt(actionBarPlacement(row.getBoundingClientRect().top, feed.getBoundingClientRect().top, bar.getBoundingClientRect().height))
    }
    return (
      <li
        ref={ref}
        id={messageDomId(message.id)}
        className={`${className} bubble-${bubble.side}${barAt === "inside" ? " bar-inside" : ""}`}
        {...selectedProps(selected)}
        onContextMenu={pend === undefined && !noHover ? menu.onContextMenu : undefined}
        onKeyDown={menu.onKeyDown}
        onMouseEnter={placeBar}
        onFocus={placeBar}
        {...longPress}
      >
        {bubble.side === "theirs" && <div className="msg-gutter">{bubble.avatar && avatarSlot}</div>}
        <div className="bubble-col">
          {bubble.time && (
            <div className="msg-head">
              {/* Named runs in a chat with several agents; a prompt the lead sent always says so. */}
              {(bubble.name || fromLead !== null) && <span className="who">{who}</span>}
              {inLeadChat === null && (bubble.name || fromLead !== null) && (agent?.deskLead === true || fromLead !== null) && <span className="agent-tag muted small">lead</span>}
              <Stamp at={message.at} visible />
            </div>
          )}
          <div className="bubble-row">
            <div className="msg-main msg-bubble">
              {content}
              {!mine && <SpaceChips messageId={message.id} />}
              {message.kind === "reply" && message.checked !== undefined && <div className="checked-line muted small">{checkedFooter(message.checked)}</div>}
            </div>
            {!bubble.time && <Stamp at={message.at} visible={false} />}
            {pend === undefined && more}
          </div>
          {replyFooter && (
            <div className="ls-speak">
              <SpeakButton id={message.id} text={shownReplyText(message.text)} iconOnly />
              <CopyButton state={copier.state} onCopy={() => act("copy")} />
            </div>
          )}
          {mine && <LeadReactionChips reactions={props.leadReactions} leadName={leadNameNow ?? "Lead"} />}
          <PreviewChips id={message.id} text={textOf(message)} updated={updatedChipsOf(message)} claudeArtifacts={message.kind === "reply" ? (message.artifacts ?? []) : []} />
          <LocalImages {...localImagesFor(message.id, textOf(message), mine)} />
        </div>
      </li>
    )
  }
  // A blocked notice: one row with the small face, full width.
  return (
    <li ref={ref} id={messageDomId(message.id)} className={`${className} wide`} {...selectedProps(selected)} onContextMenu={noHover ? undefined : menu.onContextMenu} onKeyDown={menu.onKeyDown} {...longPress}>
      <div className="msg-gutter">{first ? avatarSlot : <Stamp at={message.at} visible={false} />}</div>
      <div className="msg-main">
        {first && (
          <div className="msg-head">
            <span className="who">{who}</span>
            {inLeadChat === null && ((!mine && agent?.deskLead === true) || fromLead !== null) && <span className="agent-tag muted small">lead</span>}
            <Stamp at={message.at} visible />
          </div>
        )}
        {content}
      </div>
      {pend === undefined && more}
    </li>
  )
}
