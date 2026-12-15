import { useContext, useEffect, useId, useRef, useState, type MouseEvent } from "react"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { agentSwitchItems } from "./agentMenu.js"
import type { AgentSwitches, MenuItem } from "./menuTypes.js"
import { agentRenameErrorText } from "./agentRename.js"
import type { AgentRenameResult } from "./api.js"
import { kindLabel, switchOffer } from "./agentControls.js"
import { Avatar } from "./Avatar.js"
import { AgentCard, useAgentCard } from "./AgentCard.js"
import { agentCardFields } from "./agentCardFields.js"
import { BranchPrLine } from "./BranchPrLine.js"
import { branchPrView, showSignInHint } from "./branchPr.js"
import { useContextMenu } from "./ContextMenu.js"
import { dotState } from "./derive.js"
import { InlineNameField } from "./InlineNameField.js"
import { listedSpaces } from "./leadDesk.js"
import { memberStatusLines } from "./memberStatus.js"
import { agentMenuItems, canShowChanges, changeAvatarItems, spaceMenuItems, type AgentItemId, type SpaceItemId } from "./menuItems.js"
import { MarkUnreadContext, offerSpaceUnread, spaceUnreadItem } from "./markUnread.js"
import { ENGINE_DOWN_TEXT } from "./bannerText.js"
import type { Route } from "./route.js"
import { blockKey, headerKey, markEdge, spaceKey, type DropMark } from "./sidebarDrag.js"
import { groupMenuItems, sidebarSections, spaceStepBefore, type GroupItemId, type GroupSection } from "./spaceGroups.js"
import type { SpaceStatus } from "./spaceStatus.js"
import { ActionIcon } from "./ActionIcon.js"
import { StatusDot } from "./StatusDot.js"
import { AgentTags, HelpersChip } from "./TeamList.js"
import { ReposBadge } from "./RepoViews.js"
import { ContextBar, ContextPeek, useContextLimit } from "./UsageMeters.js"
import { useSidebarDrag } from "./useSidebarDrag.js"
import type { GroupActions } from "./useSpaceGroups.js"

type Drag = ReturnType<typeof useSidebarDrag>

function dropClass(edge: DropMark["edge"] | null): string {
  return edge === null ? "" : ` drop-${edge}`
}

export interface SpaceActions {
  onRenameSpace: (space: Space) => void
  onCloseSpace: (space: Space) => void
  onNewAgentIn: (space: Space) => void
  groupActions: GroupActions
}

interface SidebarProps extends SpaceActions {
  route: Route
  spaces: Space[]
  groups: SpaceGroup[]
  unread: ReadonlyMap<string, number>
  openSpace: Space | undefined
  members: Agent[]
  messages: Message[]
  acknowledged: ReadonlySet<string>
  engineUp: boolean
  now: number
  navigate: (route: Route) => void
  onNewAgent: () => void
  onInvite?: () => void
  onNewSpace: () => void
  onEndAgent: (agent: Agent) => void
  onMention: (agent: Agent) => void
  agentRenames: AgentRenames
  agentSwitches: AgentSwitches
  // What kind of agent each agent type is, by agent type.
  kinds: Readonly<Record<string, string>>
  // gh is missing or signed out, so PRs are not shown.
  prsNeedSignIn?: boolean
  // Lead desk, pinned above the spaces; left out while off.
  leadDesk?: PinnedDesk
  // Activity, pinned below the Lead desk.
  activity: PinnedActivity
  // The phone's list of spaces: a line under each, by space id.
  statuses?: ReadonlyMap<string, SpaceStatus>
}

export interface PinnedDesk {
  active: boolean
  // Open Decision cards.
  open: number
  leadName: string
  busy: boolean
  error: string | null
  onOpen: () => void
  // "Pause Got6" or "Resume Got6" in the row's menu; null while no lead runs.
  pauseLabel: string | null
  paused: boolean
  onTogglePause: () => void
}

export interface PinnedActivity {
  active: boolean
  unread: number
  onOpen: () => void
}

function BellGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13Z" />
      <path d="M8.5 17.5a1.6 1.6 0 0 0 3 0" />
    </svg>
  )
}

function ActivityRow({ activity }: { activity: PinnedActivity }) {
  return (
    <li>
      <button type="button" className={`nav-item${activity.active ? " active" : ""}`} aria-current={activity.active ? "page" : undefined} onClick={activity.onOpen}>
        <span className="truncate">
          <span className="item-emoji nav-icon" aria-hidden="true">
            <BellGlyph />
          </span>
          Activity
        </span>
        <Badge count={activity.unread} muted />
      </button>
    </li>
  )
}

// Lead desk (while on), then Activity.
function Pinned({ desk, activity, engineUp }: { desk: PinnedDesk | undefined; activity: PinnedActivity; engineUp: boolean }) {
  return (
    <>
      <h2 className="side-heading">Pinned</h2>
      <ul className="side-list">
        {desk && <PinnedLeadDesk desk={desk} engineUp={engineUp} />}
        <ActivityRow activity={activity} />
      </ul>
      {desk && desk.error !== null && (
        <p className="inline-error side-hint" role="alert">
          {desk.error}
        </p>
      )}
    </>
  )
}

function PinnedLeadDesk({ desk, engineUp }: { desk: PinnedDesk; engineUp: boolean }) {
  const menu = useContextMenu(() =>
    desk.pauseLabel === null || !engineUp ? null : { label: "Lead desk", items: [{ label: desk.pauseLabel, icon: desk.paused ? "resume" : "pause", onSelect: desk.onTogglePause }] },
  )
  return (
    <li>
      <button type="button" className={`nav-item${desk.active ? " active" : ""}`} aria-current={desk.active ? "page" : undefined} disabled={desk.busy || !engineUp} onClick={desk.onOpen} onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
        <span className="truncate">
          <span className="item-emoji" aria-hidden="true">
            ☆
          </span>
          Lead desk
        </span>
        {desk.open > 0 ? (
          <span className="badge decisions-badge" aria-label={`${desk.open} open decisions`}>
            {desk.open}
          </span>
        ) : (
          <span className="muted small">{desk.busy ? "Starting…" : desk.leadName}</span>
        )}
      </button>
    </li>
  )
}

// Rename field drafts live in App by pane id, so leaving the channel keeps them.
export interface AgentRenames {
  draftOf: (paneId: string) => string | null
  onDraft: (paneId: string, draft: string | null) => void
  onRename: (agent: Agent, typed: string) => Promise<AgentRenameResult>
}

function Badge({ count, muted = false }: { count: number; muted?: boolean }) {
  if (count === 0) return null
  return (
    <span className={`badge${muted ? " muted" : ""}`} aria-label={`${count} unread`}>
      {count}
    </span>
  )
}

function Member({ agent, kind, space, now, messages, acknowledged, line, engineUp, onEndAgent, onMention, renames, switches, onPick }: {
  agent: Agent
  kind: string | null
  space: Space | undefined
  now: number
  messages: Message[]
  acknowledged: ReadonlySet<string>
  line: string | null
  engineUp: boolean
  onEndAgent: (agent: Agent) => void
  onMention: (agent: Agent) => void
  renames: AgentRenames
  switches: AgentSwitches
  // Set where a tap on the row picks the agent; its card then has a button of its own.
  onPick?: (agent: Agent) => void
}) {
  const card = useAgentCard()
  const cardId = useId()
  const [draft, setDraft] = useState(() => renames.draftOf(agent.paneId))
  const [fieldKey, setFieldKey] = useState(0)
  // Focus returns to the avatar (the menu button) after a rename.
  const renameButton = useRef<HTMLButtonElement>(null)
  const { onDraft, onRename } = renames
  useEffect(() => onDraft(agent.paneId, draft), [onDraft, agent.paneId, draft])
  const startRename = (): void => {
    setDraft((current) => current ?? agent.name)
    setFieldKey((key) => key + 1)
  }
  const save = async (typed: string): Promise<string | null> => {
    const result = await onRename(agent, typed)
    return result.ok ? null : agentRenameErrorText(result.error)
  }
  const actions: Record<AgentItemId, () => void> = {
    mention: () => onMention(agent),
    rename: startRename,
    end: () => onEndAgent(agent),
  }
  const menu = useContextMenu(() => ({
    label: agent.name,
    items: [
      ...agentMenuItems(agent, engineUp).map((item): MenuItem => ({ ...item, onSelect: actions[item.id] })),
      ...agentSwitchItems(agent, engineUp, switches),
    ],
  }))
  const offer = switchOffer(agent, engineUp, switches.models, switches.efforts)
  const onModel = offer.offered && offer.reason === null ? () => switches.onSwitchModel(agent) : undefined
  const avatar = <Avatar name={agent.name} size="small" avatar={agent.avatar} lead={agent.deskLead === true} muted={agent.gone} badge={<StatusDot state={dotState(agent, messages, acknowledged)} />} />
  const contextLimit = useContextLimit(agent)
  const fields = card.open ? agentCardFields({ agent, kind, space, messages, acknowledged, now }) : null
  const branch = branchPrView(agent)
  const { onMouseEnter, onMouseLeave, onClick } = card.rowHandlers
  const pick = onPick === undefined || agent.gone ? undefined : () => onPick(agent)
  const onRow = (event: MouseEvent<HTMLElement>): void => {
    const control = event.target instanceof Element ? event.target.closest("button, input, a, [tabindex='0']") : null
    if (pick !== undefined && control === null) return pick()
    onClick(event)
  }
  const onContextMenu = (event: MouseEvent<HTMLElement>): void => {
    card.close()
    menu.onContextMenu(event)
  }
  return (
    <li ref={card.rowRef} className={`member${agent.gone ? " gone" : ""}`} onContextMenu={onContextMenu} onKeyDown={menu.onKeyDown} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <div className="member-row" onClick={onRow}>
        {agent.gone ? (
          avatar
        ) : (
          <ContextPeek usage={agent.usage} limit={contextLimit}>
            {(describedBy) => (
              <button ref={renameButton} type="button" className="avatar-button" aria-haspopup="menu" aria-label={`${agent.name} menu`} aria-describedby={describedBy} onClick={menu.onOpenClick}>
                {avatar}
              </button>
            )}
          </ContextPeek>
        )}
        <span className="member-text">
          {draft === null ? (
            <span className="truncate member-name">
              {pick !== undefined ? (
                <button type="button" className="member-name-button" aria-label={`Write to ${agent.name}`} onClick={pick}>
                  {agent.name}
                </button>
              ) : (
                <button
                  ref={card.triggerRef}
                  type="button"
                  className="member-name-button"
                  aria-haspopup="dialog"
                  aria-expanded={card.open}
                  aria-controls={card.open ? cardId : undefined}
                >
                  {agent.name}
                </button>
              )}
              <AgentTags agent={agent} kind={kind} onModel={onModel} />
              <ReposBadge agent={agent} />
              {agent.person && <span className="agent-tag muted small" title={`A job for ${agent.person.name}`}>{agent.person.name}'s job</span>}
            </span>
          ) : (
            <InlineNameField
              key={fieldKey}
              label={`New name for ${agent.name}`}
              className="member-rename"
              saved={agent.name}
              draft={draft}
              onDraft={setDraft}
              onSave={save}
              onDone={() => renameButton.current?.focus()}
            />
          )}
          {line !== null && <span className="muted small truncate">{line}</span>}
          {branch !== null && <BranchPrLine view={branch} className="muted small truncate" />}
          {!agent.gone && <ContextBar usage={agent.usage} limit={contextLimit} />}
        </span>
        {pick !== undefined && (
          <button ref={card.triggerRef} type="button" className="icon-btn member-info" aria-label={`About ${agent.name}`} aria-haspopup="dialog" aria-expanded={card.open} aria-controls={card.open ? cardId : undefined}>
            <ActionIcon name="details" size={18} />
          </button>
        )}
      </div>
      <HelpersChip agent={agent} />
      {fields !== null && (
        <AgentCard
          id={cardId}
          paneId={agent.paneId}
          fields={fields}
          control={card}
          face={<Avatar name={agent.name} size="large" avatar={agent.avatar} lead={agent.deskLead === true} muted={agent.gone} />}
          onChangeAvatar={changeAvatarItems(agent, engineUp).length > 0 ? () => switches.onChangeAvatar(agent) : undefined}
          onShowChanges={canShowChanges(agent) ? () => switches.onShowChanges(agent) : undefined}
          onShowGate={canShowChanges(agent) && switches.onShowGate ? () => switches.onShowGate?.(agent) : undefined}
          health={switches.healthOf?.(agent) ?? null}
          onShowScreen={agent.gone ? undefined : () => switches.onShowScreen(agent)}
        />
      )}
    </li>
  )
}

function NeedsDot() {
  return <span className="needs-dot" role="img" aria-label="Needs you" />
}

function SpaceRow({ space, groupId, sectionIds, active, unread, engineUp, navigate, actions, drag, status }: {
  space: Space
  // Its section, and every space in it (a collapsed group shows fewer).
  groupId: string | null
  sectionIds: string[]
  active: boolean
  unread: number
  engineUp: boolean
  navigate: (route: Route) => void
  actions: SpaceActions
  drag: Drag
  status: SpaceStatus | undefined
}) {
  const { groupActions } = actions
  const stepTo = (direction: "up" | "down") => spaceStepBefore(sectionIds, space.id, direction)
  const step = (direction: "up" | "down"): void => {
    const before = stepTo(direction)
    if (before !== undefined) groupActions.placeSpace(space.id, groupId, before)
  }
  const run: Record<SpaceItemId, () => void> = {
    rename: () => actions.onRenameSpace(space),
    emoji: () => groupActions.open({ kind: "spaceEmoji", space }),
    close: () => actions.onCloseSpace(space),
    newAgent: () => actions.onNewAgentIn(space),
    group: () => groupActions.open({ kind: "assign", space }),
    moveUp: () => step("up"),
    moveDown: () => step("down"),
  }
  const markUnread = useContext(MarkUnreadContext)
  const menu = useContextMenu(() => {
    const items = spaceMenuItems(engineUp, { up: stepTo("up") !== undefined, down: stepTo("down") !== undefined }).map((item): MenuItem => ({ ...item, onSelect: run[item.id] }))
    if (offerSpaceUnread(unread > 0)) items.push(spaceUnreadItem(() => markUnread(space.id)))
    return { label: `${space.label}`, items }
  })
  const dragging = drag.dragging?.kind === "space" && drag.dragging.id === space.id
  // Placing a space checks it on a fresh snapshot, so it needs the engine.
  const source = engineUp ? drag.source({ kind: "space", id: space.id, groupId }) : {}
  return (
    <li
      className={`drop-row${dragging ? " dragging" : ""}${dropClass(markEdge(drag.mark, spaceKey(space.id)))}`}
      data-drop-kind="space"
      data-drop-space={space.id}
      data-drop-group={groupId ?? ""}
      {...source}
    >
      <button
        type="button"
        className={`nav-item${active ? " active" : ""}${unread > 0 ? " unread" : ""}`}
        aria-current={active ? "page" : undefined}
        onClick={() => navigate({ view: "space", id: space.id })}
        onContextMenu={menu.onContextMenu}
        onKeyDown={menu.onKeyDown}
      >
        <span className="truncate">
          {space.emoji && (
            <span className="item-emoji" aria-hidden="true">
              {space.emoji}
            </span>
          )}
          {space.label}
          {status !== undefined && <span className={`space-status${status.needs ? " needs" : ""}`}>{status.text}</span>}
        </span>
        {status?.needs === true && <NeedsDot />}
        <Badge count={unread} />
      </button>
    </li>
  )
}

function SpaceList({ spaces, groupId, sectionIds, route, unread, engineUp, navigate, actions, drag, id, statuses }: {
  spaces: Space[]
  groupId: string | null
  sectionIds: string[]
  route: Route
  unread: ReadonlyMap<string, number>
  engineUp: boolean
  navigate: (route: Route) => void
  actions: SpaceActions
  drag: Drag
  id?: string
  statuses?: ReadonlyMap<string, SpaceStatus>
}) {
  return (
    <ul className="side-list" id={id}>
      {spaces.map((space) => (
        <SpaceRow
          key={space.id}
          space={space}
          groupId={groupId}
          sectionIds={sectionIds}
          active={route.view === "space" && route.id === space.id}
          unread={unread.get(space.id) ?? 0}
          engineUp={engineUp}
          navigate={navigate}
          actions={actions}
          drag={drag}
          status={statuses?.get(space.id)}
        />
      ))}
    </ul>
  )
}

// A collapsed group still lists the open space and sums its unread on the header.
function GroupBlock({ section, index, count, list }: { section: GroupSection; index: number; count: number; list: Omit<Parameters<typeof SpaceList>[0], "spaces" | "id" | "groupId" | "sectionIds"> }) {
  const { group } = section
  const listId = useId()
  const { groupActions } = list.actions
  const run: Record<GroupItemId, () => void> = {
    rename: () => groupActions.open({ kind: "rename", group }),
    emoji: () => groupActions.open({ kind: "emoji", group }),
    moveUp: () => groupActions.move(group, "up"),
    moveDown: () => groupActions.move(group, "down"),
    delete: () => groupActions.open({ kind: "delete", group }),
  }
  const menu = useContextMenu(() => ({
    label: `${group.name} group`,
    items: groupMenuItems(index, count).map((item): MenuItem => ({ ...item, onSelect: run[item.id] })),
  }))
  const { drag } = list
  const dragging = drag.dragging?.kind === "group" && drag.dragging.id === group.id
  return (
    <section className={`space-group drop-row${dragging ? " dragging" : ""}${dropClass(markEdge(drag.mark, blockKey(group.id)))}`} aria-label={group.name}>
      <div
        className={`group-head drop-row${dropClass(markEdge(drag.mark, headerKey(group.id)))}`}
        data-drop-kind="header"
        data-drop-group={group.id}
        onContextMenu={menu.onContextMenu}
        onKeyDown={menu.onKeyDown}
        {...drag.source({ kind: "group", id: group.id })}
      >
        <h2 className="side-heading group-heading">
          <button type="button" className="group-toggle" aria-expanded={!group.collapsed} aria-controls={listId} onClick={() => groupActions.toggle(group)}>
            <span className={`group-chevron${group.collapsed ? "" : " open"}`} aria-hidden="true">
              ›
            </span>
            {group.emoji && (
              <span className="item-emoji" aria-hidden="true">
                {group.emoji}
              </span>
            )}
            <span className="truncate">{group.name}</span>
          </button>
        </h2>
        {group.collapsed && section.spaces.some((space) => list.statuses?.get(space.id)?.needs) && <NeedsDot />}
        {group.collapsed && <Badge count={section.unread} />}
        <button type="button" className="icon-btn group-menu-btn" aria-haspopup="menu" aria-label={`${group.name} group menu`} title="Group menu" onClick={menu.onOpenClick}>
          ⋯
        </button>
      </div>
      <SpaceList {...list} spaces={section.shown} groupId={group.id} sectionIds={section.spaces.map((space) => space.id)} id={listId} />
    </section>
  )
}

// "Other folder…" is always available, so a space without agents can still get one.
function NewAgentButton({ engineUp, onNewAgent, onInvite }: { engineUp: boolean; onNewAgent: () => void; onInvite?: () => void }) {
  return (
    <div className="new-agent">
      <button type="button" className="link small" aria-haspopup="dialog" disabled={!engineUp} onClick={onNewAgent}>
        + New agent
      </button>
      {onInvite && (
        <button type="button" className="link small" aria-haspopup="dialog" disabled={!engineUp} onClick={onInvite}>
          + Invite a person
        </button>
      )}
    </div>
  )
}

export type SpaceAgentsProps = Pick<SidebarProps, "members" | "messages" | "acknowledged" | "engineUp" | "now" | "kinds" | "agentRenames" | "agentSwitches" | "prsNeedSignIn" | "onNewAgent" | "onInvite" | "onEndAgent" | "onMention"> & {
  openSpace: Space
  onPick?: (agent: Agent) => void
}

// A space's agents: below the list of spaces, or in a sheet on a phone.
export function SpaceAgents(props: SpaceAgentsProps) {
  const { openSpace, members, messages, engineUp, now, acknowledged, onNewAgent, onEndAgent, onMention, agentRenames } = props
  const lines = memberStatusLines(members, messages, now, acknowledged)
  return (
    <>
      <ul className="side-list">
        {members.map((agent) => (
          <Member
            key={agent.paneId}
            agent={agent}
            kind={kindLabel(props.kinds, agent.agentType)}
            space={openSpace}
            now={now}
            messages={messages}
            acknowledged={acknowledged}
            line={lines.get(agent.paneId) ?? null}
            engineUp={engineUp}
            onEndAgent={onEndAgent}
            onMention={onMention}
            renames={agentRenames}
            switches={props.agentSwitches}
            onPick={props.onPick}
          />
        ))}
      </ul>
      {showSignInHint(props.prsNeedSignIn, members) && <p className="side-hint muted small">Sign in with gh to see PRs</p>}
      <NewAgentButton engineUp={engineUp} onNewAgent={onNewAgent} onInvite={props.onInvite} />
    </>
  )
}

export function Sidebar(props: SidebarProps) {
  const { route, spaces, unread, openSpace, engineUp, navigate, onNewSpace } = props
  const sections = sidebarSections(listedSpaces(spaces), props.groups, unread, route.view === "space" ? route.id : null)
  const drag = useSidebarDrag(props.groupActions)
  const list = { route, unread, engineUp, navigate, actions: props, drag, statuses: props.statuses }
  const addMenu = useContextMenu(() => ({
    label: "Add",
    items: [
      { label: "New space", icon: "space", disabled: !engineUp, hint: engineUp ? null : `${ENGINE_DOWN_TEXT}.`, onSelect: onNewSpace },
      { label: "New group", icon: "folderPlus", onSelect: () => props.groupActions.open({ kind: "create" }) },
    ],
  }))
  const ungroupedIds = sections.ungrouped.map((space) => space.id)
  return (
    <nav className="sidebar" aria-label="Channels">
      <div className="side-scroll">
        <Pinned desk={props.leadDesk} activity={props.activity} engineUp={engineUp} />
        <div className="group-head side-top">
          <h2 className="side-heading">Spaces &amp; groups</h2>
          <button type="button" className="icon-btn group-menu-btn" aria-haspopup="menu" aria-label="New space or group" title="New space or group" onClick={addMenu.onOpenClick}>
            +
          </button>
        </div>
        <div {...drag.zone}>
          {sections.groups.map((section, index) => (
            <GroupBlock key={section.group.id} section={section} index={index} count={sections.groups.length} list={list} />
          ))}
          <div className={`group-head drop-row${dropClass(markEdge(drag.mark, headerKey(null)))}`} data-drop-kind="header" data-drop-group="">
            <h2 className="side-heading">Spaces</h2>
          </div>
          <SpaceList {...list} spaces={sections.ungrouped} groupId={null} sectionIds={ungroupedIds} />
          <div className="new-agent">
            <button type="button" className="link small" aria-haspopup="dialog" disabled={!engineUp} onClick={onNewSpace}>
              + New space
            </button>
          </div>
        </div>

        {openSpace && (
          <>
            <h2 className="side-heading">In {openSpace.label}</h2>
            <SpaceAgents {...props} openSpace={openSpace} />
          </>
        )}
      </div>
    </nav>
  )
}
