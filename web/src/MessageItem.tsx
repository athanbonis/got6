import { useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react"
import type { Agent, LeadReactionEmoji, Message, ReactionEmoji } from "../../src/shared/types.js"
import { LEAD_REACTION_LABEL } from "../../src/shared/leadReact.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import { avatarMenuItems } from "./agentMenu.js"
import { BrandIcon } from "./BrandIcon.js"
import { SpaceChips } from "./SpaceChips.js"
import { LeadChatContext, LeadNameContext, withoutLeadMention } from "./leadMention.js"
import { actionBarPlacement, bubbleLook } from "./bubbles.js"
import { linkKind } from "./linkBrand.js"
import { shownAgentName } from "./agentRename.js"
import type { AgentSwitches, MenuItem } from "./menuTypes.js"
import { ActionIcon } from "./ActionIcon.js"
import { Avatar } from "./Avatar.js"
import { copyText } from "./clipboard.js"
import { SpeakButton } from "./SpeakButton.js"
import { useContextMenu } from "./ContextMenu.js"
import { collapsedText, dotState, hasDetails, type Receipt, type ReplyMessage } from "./derive.js"
import { formatClock, formatFull } from "./format.js"
import { standupLine, type StandupEntry } from "./standup.js"
import { shownLeadName, shownLeadText } from "./leadDesk.js"
import { isHandheld } from "./phoneScreen.js"
import { selectedProps, useSelectedItem } from "./keyboard.js"
import { linkAccessibleName } from "../../src/shared/linkKinds.js"
import { MAX_LINK_BUTTONS, visibleLinkButtons } from "./linkKinds.js"
import { safeHref } from "./linkify.js"
import { messageMenuItems, type MessageItemId } from "./menuItems.js"
import { MarkUnreadContext, messageUnreadItem } from "./markUnread.js"
import { MyAvatarContext } from "./myAvatar.js"
import type { Quote } from "./replies.js"
import { FormattedText } from "./FormattedText.js"
import { PasteChip } from "./PasteChip.js"
import { pastedSegments } from "./pastedText.js"
import { MessageImages } from "./MessageImages.js"
import { ticksFor } from "./ticks.js"
import { StatusDot } from "./StatusDot.js"
import { InterimNote } from "./TeamList.js"
import { ContextPeek, useContextLimit } from "./UsageMeters.js"
import { htmlLinksFor, linkButtonsFor, mdPathsFor } from "./textCache.js"
import { HtmlPreviewChip } from "./HtmlPreviewChip.js"
import { MdPreviewChip } from "./MdPreviewChip.js"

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
}

type ReplyActions = Pick<MessageItemProps, "myName" | "latest" | "reactions" | "reactError" | "onDetails" | "onWhatItDid" | "onReact" | "onReply" | "switches">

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
        <FormattedText id={id} text={shown} preview={preview} />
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
function PreviewChips({ id, text }: { id: string; text: string }) {
  const links = htmlLinksFor(id, text)
  const notes = mdPathsFor(id, text)
  if (links.length === 0 && notes.length === 0) return null
  return (
    <div className="preview-chips">
      {links.map((link) => (
        <HtmlPreviewChip key={`${link.path}${link.query}${link.hash}`} link={link} />
      ))}
      {notes.map((path) => (
        <MdPreviewChip key={path} path={path} />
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

function ReactButton({ emoji, disabled, onClick }: { emoji: ReactionEmoji; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="act" title={REACTION_LABEL[emoji]} aria-label={REACTION_LABEL[emoji]} disabled={disabled} onClick={onClick}>
      {emoji}
    </button>
  )
}

function ReplyBody({ message, agent, usable, myName, waiting, latest, reactions, reactError, onDetails, onWhatItDid, onReact, onReply, switches }: ReplyActions & {
  message: ReplyMessage
  agent: Agent | undefined
  usable: boolean
  waiting: boolean
}) {
  return (
    <>
      <ReplyText id={message.id} text={message.text} />
      <InterimNote message={message} agent={agent} latest={latest} />
      {waiting && <p className="needs-tag small">Needs your answer</p>}
      <ReactionChips reactions={reactions} myName={myName} />
      {reactError !== null && (
        <p className="inline-error" role="alert">
          {reactError}
        </p>
      )}
      <div className="msg-actions" role="group" aria-label={`Actions for ${shownAgentName(message, agent)}'s message`}>
        {latest && <ReactButton emoji="👍" disabled={!usable || reactions.includes("👍")} onClick={() => onReact(message, "👍")} />}
        <ReactButton emoji="✅" disabled={reactions.includes("✅")} onClick={() => onReact(message, "✅")} />
        <button type="button" className="act" disabled={!usable} onClick={() => onReply(message)}>
          <ActionIcon name="reply" />
          Reply
        </button>
        {agent?.deskLead === true && <SpeakButton id={message.id} text={message.text} />}
        {hasDetails(message) && (
          <button type="button" className="act" onClick={() => onDetails(message)}>
            <ActionIcon name="details" />
            Details
          </button>
        )}
        {message.activity !== undefined && (
          <button type="button" className="act" onClick={() => onWhatItDid(message)}>
            <ActionIcon name="steps" />
            What it did
          </button>
        )}
        {message.activity !== undefined && (
          <button type="button" className="act" aria-haspopup="dialog" onClick={() => switches.onShowScreen({ paneId: message.paneId, name: shownAgentName(message, agent) }, message.id)}>
            <ActionIcon name="screen" />
            See its screen
          </button>
        )}
      </div>
    </>
  )
}

function BlockedBody() {
  return <div className="msg-text">Blocked, waiting for you</div>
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

function Body(props: MessageItemProps & { usable: boolean }) {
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
          {message.images !== undefined && message.images.length > 0 && <MessageImages ids={message.images} />}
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
        </>
      )
    case "reply":
      return <ReplyBody {...props} message={message} />
    case "blocked":
      return <BlockedBody />
    default:
      message satisfies never
      return null
  }
}

export function messageDomId(id: string): string {
  return `msg-${id}`
}

function textOf(message: Message): string {
  return message.kind === "blocked" ? "" : message.kind === "prompt" ? shownLeadText(message) : message.text
}

export function MessageItem(props: MessageItemProps) {
  const { message, agent, myName, messages, acknowledged, first, selected, highlighted, quote, onQuote } = props
  const { engineUp, latest, reactions, onReact, onReply, onDetails } = props
  const ref = useSelectedItem<HTMLLIElement>(selected)
  // The agent is live and the engine up: Reply and 👍 need it.
  const usable = agent !== undefined && !agent.gone && engineUp
  const agentName = shownAgentName(message, agent)
  const mine = message.kind === "prompt"
  // A prompt the lead sent shows the lead as its author, tagged.
  const leadNameNow = useContext(LeadNameContext)
  const fromLead = shownLeadName(message, leadNameNow)
  const who = fromLead ?? (mine ? myName : agentName)
  const [copyFailed, setCopyFailed] = useState(false)
  const [barAt, setBarAt] = useState<"above" | "inside">("above")
  const markUnread = useContext(MarkUnreadContext)
  const peekLimit = useContextLimit(agent)
  const run =(id: MessageItemId): void => {
    if (id === "copy") {
      void copyText(textOf(message)).then((copied) => setCopyFailed(!copied))
      return
    }
    if (message.kind !== "reply") return
    if (id === "reply") onReply(message)
    else if (id === "goAhead") onReact(message, "👍")
    else if (id === "gotIt") onReact(message, "✅")
    else onDetails(message)
  }
  const menu = useContextMenu(() => {
    const state = { latest, usable, reactions, details: message.kind === "reply" && hasDetails(message) }
    const items = messageMenuItems(message.kind, state).map((item): MenuItem => ({ ...item, onSelect: () => run(item.id) }))
    items.push(messageUnreadItem(() => markUnread(message.workspaceId, message.id)))
    return { label: `Message from ${who}`, items }
  })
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
      <Body {...props} usable={usable} />
      {copyFailed && (
        <p className="muted small" role="status">
          Could not copy. Select the text and copy it instead.
        </p>
      )}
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
    // No pointer to hover with: a tap on the message shows its actions, like focus does.
    const showActions = (event: MouseEvent<HTMLLIElement>): void => {
      if (event.target instanceof Element && event.target.closest("a, button, input, textarea, summary, [tabindex='0']")) return
      ref.current?.focus({ preventScroll: true })
    }
    return (
      <li
        ref={ref}
        id={messageDomId(message.id)}
        className={`${className} bubble-${bubble.side}${barAt === "inside" ? " bar-inside" : ""}`}
        {...selectedProps(selected)}
        onContextMenu={menu.onContextMenu}
        onKeyDown={menu.onKeyDown}
        onMouseEnter={placeBar}
        onFocus={placeBar}
        {...(isHandheld() ? { tabIndex: -1, onClick: showActions } : {})}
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
            </div>
            {!bubble.time && <Stamp at={message.at} visible={false} />}
          </div>
          {mine && <LeadReactionChips reactions={props.leadReactions} leadName={leadNameNow ?? "Lead"} />}
          <PreviewChips id={message.id} text={textOf(message)} />
        </div>
      </li>
    )
  }
  // A blocked notice: one row with the small face, full width.
  return (
    <li ref={ref} id={messageDomId(message.id)} className={`${className} wide`} {...selectedProps(selected)} onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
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
    </li>
  )
}
