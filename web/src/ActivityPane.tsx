import { shownMessageText } from "../../src/shared/replyMarkers.js"
import { useContext, useEffect, useRef, useState } from "react"
import { useContextMenu } from "./ContextMenu.js"
import { MarkUnreadContext, offerSpaceUnread, spaceUnreadItem } from "./markUnread.js"
import { isNearBottom, needsMoreToScroll } from "./chatLayout.js"
import type { KeyboardEvent } from "react"
import { isQuietText } from "../../src/shared/quietReply.js"
import type { Agent, Message, Space, UsageAlert } from "../../src/shared/types.js"
import { ACTIVITY_FILTER_LABELS, ACTIVITY_FILTERS, emptyFilterText, nextFilter, type ActivityFilter } from "./activityFilter.js"
import { shownAgentName } from "./agentRename.js"
import { Avatar } from "./Avatar.js"
import { groupRows } from "./activityGroups.js"
import { isUnreadRow } from "./derive.js"
import { formatTime } from "./format.js"
import { selectedProps, useSelectedItem } from "./keyboard.js"
import { plainPreviewFor } from "./textCache.js"
import { activityIsEmpty, interleaveAlerts } from "./usage.js"
import { UsageAlertLine } from "./UsageMeters.js"

interface ActivityPaneProps {
  // Already filtered.
  items: Message[]
  hasActivity: boolean
  filter: ActivityFilter
  unreadCount: number
  onFilter: (filter: ActivityFilter) => void
  onMarkAllRead: () => void
  spaces: Space[]
  agents: Agent[]
  lastSeen: ReadonlyMap<string, string>
  selectedId: string | null
  // The item whose conversation the main area shows.
  openedId: string | null
  // The item last opened, marked only: entering Activity opens nothing.
  recentId: string | null
  reactError: { messageId: string; text: string } | null
  onOpen: (message: Message) => void
  // A change moves focus to the recent item, else the first one.
  focusRequest: number
  // Usage limit alerts.
  alerts: UsageAlert[]
  // Older messages, loaded when the list is scrolled to its end.
  older: { more: boolean; loading: boolean; load: () => Promise<boolean> }
  // The list's heading: "From agents" on the Activity page.
  heading?: string
}

interface ActivityRowProps {
  message: Message
  agentName: string
  agentAvatar: Agent["avatar"]
  // Older messages from the same agent in the same space, folded under this one.
  folded: number
  spaceLabel: string
  unread: boolean
  selected: boolean
  opened: boolean
  recent: boolean
  error: string | null
  onOpen: (message: Message) => void
}

function preview(message: Message): string[] {
  switch (message.kind) {
    case "reply":
      // The lead's quiet turn: kept here, muted, never in its chat.
      return message.quiet === true ? ["Kept quiet"] : [plainPreviewFor(message.id, shownMessageText(message))]
    case "blocked":
      return ["Blocked, waiting for you"]
    case "prompt":
      return [plainPreviewFor(message.id, shownMessageText(message))]
    default:
      message satisfies never
      return []
  }
}

function ActivityRow({ message, agentName, agentAvatar, folded, spaceLabel, unread, selected, opened, recent, error, onOpen }: ActivityRowProps) {
  const ref = useSelectedItem<HTMLLIElement>(selected)
  const markUnread = useContext(MarkUnreadContext)
  const menu = useContextMenu(() => ({
    label: `${spaceLabel}`,
    items: offerSpaceUnread(unread) ? [spaceUnreadItem(() => markUnread(message.workspaceId))] : [],
  }))
  // The lead's quiet turn is not in any chat, so it opens here, in place, instead of jumping to one.
  const quiet = message.kind === "reply" && message.quiet === true
  const [shown, setShown] = useState(false)
  return (
    <li ref={ref} className={selected ? "selected" : undefined} {...selectedProps(selected)}>
      <button
        type="button"
        className={`activity-row${unread ? " unread" : ""}${opened ? " opened" : ""}${recent ? " recent" : ""}${quiet ? " quiet" : ""}`}
        data-message={message.id}
        aria-expanded={quiet ? shown : undefined}
        onClick={() => (quiet ? setShown((was) => !was) : onOpen(message))}
        onContextMenu={menu.onContextMenu}
        onKeyDown={menu.onKeyDown}
      >
        <span className="msg-head">
          {unread && <span className="unread-dot" aria-hidden="true" />}
          <Avatar name={agentName} size="small" avatar={agentAvatar} />
          <span className="who">
            {unread && <span className="visually-hidden">Unread: </span>}
            {agentName}
            <span className="activity-space"> · {spaceLabel}</span>
          </span>
          {folded > 0 && (
            <span className="activity-more" title={`${folded} more from ${agentName} here`}>
              +{folded}
              <span className="visually-hidden"> more</span>
            </span>
          )}
          {opened && <span className="visually-hidden">, open</span>}
          <time className="time" dateTime={message.at}>
            {formatTime(message.at)}
          </time>
        </span>
        {preview(message).map((line, index) => (
          <span key={index} className="preview">
            {line}
          </span>
        ))}
      </button>
      {quiet && shown && <p className="activity-quiet-text">{message.kind === "reply" && message.heard !== undefined && message.heard !== "" ? `What the lead heard and kept to itself:\n${message.heard}` : isQuietText(message.text) ? "Nothing was kept with this one." : message.text}</p>}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

const FILTER_KEYS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

function FilterBar({ filter, unreadCount, onFilter, onMarkAllRead }: Pick<ActivityPaneProps, "filter" | "unreadCount" | "onFilter" | "onMarkAllRead">) {
  const group = useRef<HTMLDivElement>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = FILTER_KEYS[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = nextFilter(filter, step)
    onFilter(next)
    group.current?.querySelector<HTMLButtonElement>(`[data-filter="${next}"]`)?.focus()
  }
  return (
    <div className="activity-filter">
      <div className="segmented" role="radiogroup" aria-label="Show" ref={group} onKeyDown={onKeyDown}>
        {ACTIVITY_FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            data-filter={option}
            aria-checked={filter === option}
            tabIndex={filter === option ? 0 : -1}
            onClick={() => onFilter(option)}
          >
            {ACTIVITY_FILTER_LABELS[option]}
            {option === "unread" && unreadCount > 0 && <span className="filter-count"> {unreadCount}</span>}
          </button>
        ))}
      </div>
      {unreadCount > 0 && (
        <button type="button" className="mark-read" onClick={onMarkAllRead}>
          Mark all read
        </button>
      )}
    </div>
  )
}

export function ActivityPane(props: ActivityPaneProps) {
  const { items, hasActivity, filter, unreadCount, onFilter, onMarkAllRead, spaces, agents, lastSeen, selectedId, openedId, recentId, reactError, onOpen, focusRequest, alerts, older, heading = "Activity" } = props
  const labels = new Map(spaces.map((space) => [space.id, space.label]))
  const byPane = new Map(agents.map((agent) => [agent.paneId, agent]))
  const list = useRef<HTMLElement>(null)
  const feed = useRef<HTMLUListElement>(null)
  const loadIf = (wanted: (element: HTMLUListElement) => boolean): void => {
    const element = feed.current
    if (element && older.more && !older.loading && wanted(element)) void older.load()
  }
  // A list too short to scroll fills itself from older messages.
  useEffect(() => loadIf(needsMoreToScroll), [items.length, older.more, older.loading])
  const [firstRequest] = useState(focusRequest)
  // Only a new request moves focus; the recent id read then is the one wanted.
  useEffect(() => {
    if (focusRequest === firstRequest) return
    const rows = [...(list.current?.querySelectorAll<HTMLButtonElement>(".activity-row") ?? [])]
    const row = rows.find((candidate) => candidate.dataset.message === recentId) ?? rows[0]
    row?.focus()
  }, [focusRequest, firstRequest])
  const shown = interleaveAlerts([...items].reverse(), filter === "all" || !hasActivity ? alerts : [], (message) => Date.parse(message.at)).reverse()
  const groups = groupRows(shown)
  return (
    <section className="activity-list" aria-label={heading} ref={list}>
      <h2 className="side-heading">{heading}</h2>
      {hasActivity && <FilterBar filter={filter} unreadCount={unreadCount} onFilter={onFilter} onMarkAllRead={onMarkAllRead} />}
      <ul className="feed activity" ref={feed} onScroll={() => loadIf(isNearBottom)}>
        {hasActivity && items.length === 0 && <li className="muted empty">{emptyFilterText(filter)}</li>}
        {activityIsEmpty(hasActivity ? 1 : 0, alerts.length) && <li className="muted empty">Got6 is a chat-style desk for managing your coding agents. Replies and questions from your agents show up here.</li>}
        {groups.map(({ item, folded }) =>
            item.kind === "alert" ? (
              <UsageAlertLine key={item.alert.id} alert={item.alert} />
            ) : (
              <ActivityRow
                key={item.row.id}
                message={item.row}
                agentName={shownAgentName(item.row, byPane.get(item.row.paneId))}
                agentAvatar={byPane.get(item.row.paneId)?.avatar ?? null}
                folded={folded.length}
                spaceLabel={labels.get(item.row.workspaceId) ?? item.row.workspaceId}
                unread={isUnreadRow(item.row, lastSeen) || folded.some((row) => isUnreadRow(row, lastSeen))}
                selected={item.row.id === selectedId}
                opened={item.row.id === openedId}
                recent={openedId === null && item.row.id === recentId}
                error={reactError?.messageId === item.row.id ? reactError.text : null}
                onOpen={onOpen}
              />
            ),
          )}
        {hasActivity && older.more && (
          <li className="muted small older-loading" role="status">
            {older.loading ? "Loading older…" : ""}
          </li>
        )}
      </ul>
    </section>
  )
}
