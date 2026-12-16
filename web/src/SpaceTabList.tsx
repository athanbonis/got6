import { useRef, type KeyboardEvent } from "react"
import { ActionIcon } from "./ActionIcon.js"
import { useStripEdges } from "./scrollEdges.js"
import { SPACE_TABS, tabKeyIndex, type SpaceTab } from "./spaceTabs.js"

export function tabDomId(base: string, tab: SpaceTab): string {
  return `${base}-tab-${tab}`
}

export function panelDomId(base: string, tab: SpaceTab): string {
  return `${base}-panel-${tab}`
}

interface SpaceTabListProps {
  // Shared with the panels, so each tab names its panel.
  idBase: string
  spaceLabel: string
  tab: SpaceTab
  onTab: (tab: SpaceTab) => void
}

// Arrow keys move and select at once; only the selected tab is in the Tab order.
export function SpaceTabList({ idBase, spaceLabel, tab, onTab }: SpaceTabListProps) {
  const list = useRef<HTMLDivElement>(null)
  useStripEdges(list, { selector: '[aria-selected="true"]', key: tab })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = SPACE_TABS.findIndex((other) => other.id === tab)
    const next = tabKeyIndex(event.key, index, SPACE_TABS.length)
    if (next === null) return
    event.preventDefault()
    const target = SPACE_TABS[next].id
    onTab(target)
    list.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(tabDomId(idBase, target))}`)?.focus()
  }

  return (
    <div ref={list} className="space-tabs" role="tablist" aria-label={`${spaceLabel}`} onKeyDown={onKeyDown}>
      {SPACE_TABS.map((other) => (
        <button
          key={other.id}
          id={tabDomId(idBase, other.id)}
          type="button"
          role="tab"
          className="space-tab"
          aria-selected={other.id === tab}
          aria-controls={panelDomId(idBase, other.id)}
          tabIndex={other.id === tab ? 0 : -1}
          onClick={() => onTab(other.id)}
        >
          <ActionIcon name={other.icon} size={16} />
          {other.label}
        </button>
      ))}
    </div>
  )
}
