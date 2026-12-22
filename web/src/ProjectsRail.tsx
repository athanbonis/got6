import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Space } from "../../src/shared/types.js"
import { ENGINE_DOWN_TEXT } from "./bannerText.js"
import { useContextMenu } from "./ContextMenu.js"
import { LeadIcon } from "./LeadIcon.js"
import type { ProjectLine } from "./leadChat.js"
import { MarkUnreadContext, offerSpaceUnread, spaceUnreadItem } from "./markUnread.js"
import { spaceMenuItems, type SpaceItemId } from "./menuItems.js"
import type { MenuItem } from "./menuTypes.js"
import { railFoldLabel, railSections, readRailFolded, writeRailFolded } from "./railState.js"
import type { SpaceActions } from "./Sidebar.js"
import { RailJobs } from "./SidebarJobs.js"
import { groupMenuItems, sidebarSections, spaceStepBefore, type GroupItemId } from "./spaceGroups.js"
import "./projectsRail.css"

// What the drawer offers that wide windows need here, as they have no menu button: groups, New space, the space menus.
export interface RailTools extends SpaceActions {
  // In the sidebar's order.
  spaces: readonly Space[]
  groups: readonly SpaceGroup[]
  unread: ReadonlyMap<string, number>
  engineUp: boolean
  onNewSpace: () => void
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

// A space's place among the spaces of its section, in the sidebar's order, for Move up / Move down.
function sectionIdsOf(id: string, tools: RailTools): string[] {
  const sections = sidebarSections([...tools.spaces], tools.groups, tools.unread, null)
  const group = sections.groups.find((section) => section.spaces.some((space) => space.id === id))
  return (group?.spaces ?? sections.ungrouped).map((space) => space.id)
}

function ProjectRow({ line, folded, tools, onOpenSpace }: { line: ProjectLine; folded: boolean; tools: RailTools; onOpenSpace: (workspaceId: string) => void }) {
  const markUnread = useContext(MarkUnreadContext)
  const menu = useContextMenu(() => {
    const space = tools.spaces.find((item) => item.id === line.id)
    if (space === undefined) return null
    const ids = sectionIdsOf(space.id, tools)
    const groupId = tools.groups.find((group) => group.spaceIds.includes(space.id))?.id ?? null
    const stepTo = (direction: "up" | "down") => spaceStepBefore(ids, space.id, direction)
    const step = (direction: "up" | "down"): void => {
      const before = stepTo(direction)
      if (before !== undefined) tools.groupActions.placeSpace(space.id, groupId, before)
    }
    const run: Record<SpaceItemId, () => void> = {
      rename: () => tools.onRenameSpace(space),
      emoji: () => tools.groupActions.open({ kind: "spaceEmoji", space }),
      close: () => tools.onCloseSpace(space),
      newAgent: () => tools.onNewAgentIn(space),
      group: () => tools.groupActions.open({ kind: "assign", space }),
      moveUp: () => step("up"),
      moveDown: () => step("down"),
    }
    const items = spaceMenuItems(tools.engineUp, { up: stepTo("up") !== undefined, down: stepTo("down") !== undefined }).map((item): MenuItem => ({ ...item, onSelect: run[item.id] }))
    const unread = tools.unread.get(space.id) ?? 0
    if (offerSpaceUnread(unread > 0)) items.push(spaceUnreadItem(() => markUnread(space.id)))
    return { label: space.label, items }
  })
  const label = `${line.name}: ${line.state}`
  return (
    <li>
      <button type="button" className="lead-pj" aria-label={label} title={folded ? label : undefined} onClick={() => onOpenSpace(line.id)} onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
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
}

// A space group's heading: tap folds it, ⋯ (or a right click) has its menu. Folded with one waiting, a dot shows.
function GroupHead({ group, index, count, needs, tools }: { group: SpaceGroup; index: number; count: number; needs: boolean; tools: RailTools }) {
  const actions = tools.groupActions
  const run: Record<GroupItemId, () => void> = {
    rename: () => actions.open({ kind: "rename", group }),
    emoji: () => actions.open({ kind: "emoji", group }),
    moveUp: () => actions.move(group, "up"),
    moveDown: () => actions.move(group, "down"),
    delete: () => actions.open({ kind: "delete", group }),
  }
  const menu = useContextMenu(() => ({ label: `${group.name} group`, items: groupMenuItems(index, count).map((item): MenuItem => ({ ...item, onSelect: run[item.id] })) }))
  return (
    <div className="lead-rail-grp" onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
      <button type="button" className="lead-rail-grp-t" aria-expanded={!group.collapsed} onClick={() => actions.toggle(group)}>
        <span className={`group-chevron${group.collapsed ? "" : " open"}`} aria-hidden="true">
          ›
        </span>
        {group.emoji && <span aria-hidden="true">{group.emoji}</span>}
        <span className="lead-pj-nm">{group.name}</span>
      </button>
      {group.collapsed && needs && <span className="lead-st needs" aria-label="Needs you" role="img" />}
      <button type="button" className="icon-btn lead-rail-plus" aria-haspopup="menu" aria-label={`${group.name} group menu`} title="Group menu" onClick={menu.onOpenClick}>
        ⋯
      </button>
    </div>
  )
}

// hidden: the shell view is open. The rail stays mounted, so a half-filled job form, an error and the scroll place are there when it comes back.
export function ProjectsRail({ hidden, lines, tools, onOpenSpace, onAdd }: { hidden: boolean; lines: readonly ProjectLine[]; tools: RailTools; onOpenSpace: (workspaceId: string) => void; onAdd: () => void }) {
  const [folded, setFolded] = useState(() => readRailFolded(storage()))
  const fold = (next: boolean): void => {
    setFolded(next)
    writeRailFolded(storage(), next)
  }
  // A hidden box forgets its scroll place.
  const box = useRef<HTMLElement>(null)
  const scrolled = useRef(0)
  useLayoutEffect(() => {
    if (!hidden && box.current !== null) box.current.scrollTop = scrolled.current
  }, [hidden])
  const addMenu = useContextMenu(() => ({
    label: "Add",
    items: [
      { label: "New project", icon: "space", disabled: !tools.engineUp, hint: tools.engineUp ? null : `${ENGINE_DOWN_TEXT}.`, onSelect: tools.onNewSpace },
      { label: "New group", icon: "folderPlus", onSelect: () => tools.groupActions.open({ kind: "create" }) },
    ],
  }))
  const row = (line: ProjectLine) => <ProjectRow key={line.id} line={line} folded={folded} tools={tools} onOpenSpace={onOpenSpace} />
  const sections = railSections(lines, tools.groups)
  return (
    <aside className={`lead-rail${folded ? " folded" : ""}`} aria-label="Projects" ref={box} hidden={hidden} onScroll={(event) => { if (!hidden) scrolled.current = event.currentTarget.scrollTop }}>
      <div className="lead-rail-h">
        {!folded && (
          <>
            <span>Projects</span>
            <button type="button" className="icon-btn lead-rail-plus" aria-haspopup="menu" aria-label="New project or group" title="New project or group" onClick={addMenu.onOpenClick}>
              +
            </button>
          </>
        )}
        <button type="button" className="icon-btn lead-rail-fold" aria-expanded={!folded} aria-label={railFoldLabel(folded)} title={railFoldLabel(folded)} onClick={() => fold(!folded)}>
          <LeadIcon name="collapse" />
        </button>
      </div>
      {folded ? (
        <ul className="lead-rail-list">{lines.map(row)}</ul>
      ) : (
        <>
          {sections.groups.map(({ group, lines: inGroup }, index) => (
            <section key={group.id} className="lead-rail-group" aria-label={group.name}>
              <GroupHead group={group} index={index} count={sections.groups.length} needs={lines.some((line) => line.tone === "needs" && group.spaceIds.includes(line.id))} tools={tools} />
              {inGroup.length > 0 && <ul className="lead-rail-list">{inGroup.map(row)}</ul>}
            </section>
          ))}
          {sections.ungrouped.length > 0 && <ul className={`lead-rail-list${sections.groups.length > 0 ? " after-groups" : ""}`}>{sections.ungrouped.map(row)}</ul>}
        </>
      )}
      <button type="button" className="lead-pj-add" title="Ask Got6 to add a project" aria-label="Add a project" onClick={onAdd}>
        <span aria-hidden="true">+</span>
        {!folded && <span>Add a project</span>}
      </button>
      <RailJobs folded={folded} onUnfold={() => fold(false)} />
    </aside>
  )
}
