import { useEffect, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react"
import type { AccountUsage, Agent, Space } from "../../src/shared/types.js"
import { flatItems, itemsForKey, searchGroups, searchHint, type SearchItem } from "./search.js"
import { optionId, SearchPanel } from "./SearchPanel.js"
import { TopBarUsage } from "./TopBarUsage.js"
import { useMessageSearch } from "./useMessageSearch.js"

// Also how long typing waits before the server is asked.
const DEBOUNCE_MS = 150
const HINT = searchHint(navigator.platform)

interface TopBarProps {
  spaces: Space[]
  agents: Agent[]
  // A change asks the field to take focus (Ctrl+K).
  focusRequest: number
  onPick: (item: SearchItem) => void
  onOpenChange: (open: boolean) => void
  accounts: readonly AccountUsage[]
  // The rings open the Usage page.
  onOpenUsage: () => void
  // Left edge, above the list it opens: the spaces list toggle, when shown. The window title already names the app.
  start: ReactNode
  // The view tabs; null when they sit in the bottom bar.
  nav: ReactNode
  // Right zone, after usage: the profile.
  end: ReactNode
  // Phones: the fixed place of the progress ring and the Lead's Auto, first in the right zone. Null elsewhere.
  live?: ReactNode
}

// The debounce only delays what is shown; flush shows the typed text at once.
function useDebounced(value: string, ms: number): [string, () => void] {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return [settled, () => setSettled(value)]
}

export function TopBar({ spaces, agents, focusRequest, onPick, onOpenChange, accounts, onOpenUsage, start, nav, end, live = null }: TopBarProps) {
  const id = useId()
  const listId = `${id}-results`
  const wrap = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  // Where focus was before the field; Esc gives it back.
  const before = useRef<Element | null>(null)
  // The query is typed text: only Esc or the clear button empty it.
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [settled, flush] = useDebounced(query, DEBOUNCE_MS)
  const shown = query.trim() === "" ? "" : settled
  const foundFor = useMessageSearch(shown, open)

  const result = useMemo(() => (open ? searchGroups(shown, { spaces, agents, found: foundFor(shown) }) : null), [open, shown, spaces, agents, foundFor])
  const groups = result?.groups ?? []
  const items = flatItems(groups)
  const activeIndex = Math.min(active, Math.max(items.length - 1, 0))

  useEffect(() => onOpenChange(open), [open, onOpenChange])

  const [firstRequest] = useState(focusRequest)
  useEffect(() => {
    if (focusRequest === firstRequest) return
    input.current?.focus()
    setOpen(true)
  }, [focusRequest, firstRequest])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent): void => {
      if (event.target instanceof Node && wrap.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener("mousedown", onPointer)
    return () => document.removeEventListener("mousedown", onPointer)
  }, [open])

  const giveFocusBack = (): void => {
    const previous = before.current
    if (previous instanceof HTMLElement && previous.isConnected && !wrap.current?.contains(previous)) previous.focus()
    else input.current?.blur()
  }

  const pick = (item: SearchItem): void => {
    setOpen(false)
    input.current?.blur()
    onPick(item)
  }

  // Results for the text as typed, even while the shown ones still wait for the debounce.
  const currentItems = (): { list: SearchItem[]; fresh: boolean } => {
    const list = itemsForKey(query, shown, items, (typed) => flatItems(searchGroups(typed, { spaces, agents, found: foundFor(typed) }).groups))
    const fresh = list !== items
    if (fresh) flush()
    return { list, fresh }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setOpen(true)
      const { list, fresh } = currentItems()
      if (list.length === 0) return
      const step = event.key === "ArrowDown" ? 1 : -1
      const from = fresh ? (step === 1 ? -1 : 0) : activeIndex
      setActive((from + step + list.length) % list.length)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      const { list, fresh } = currentItems()
      const item = list[fresh ? 0 : activeIndex]
      if (item) pick(item)
      return
    }
    if (event.key !== "Escape") return
    // Handled here, so the app-wide Esc does not also act.
    event.preventDefault()
    if (query !== "") {
      setQuery("")
      setActive(0)
      return
    }
    setOpen(false)
    giveFocusBack()
  }

  const onFocus = (event: FocusEvent<HTMLInputElement>): void => {
    const from = event.relatedTarget
    if (!(from instanceof Node && wrap.current?.contains(from))) before.current = from
    setOpen(true)
  }

  // Tabbing out closes the panel; a click elsewhere is handled by the mousedown listener.
  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget
    if (next instanceof Node && !wrap.current?.contains(next)) setOpen(false)
  }

  const expanded = open && items.length > 0
  return (
    <header className="topbar">
      <div className="topbar-start">
        {start}
        {nav}
      </div>
      <div className="search" role="search" ref={wrap} onBlur={onBlur}>
        <svg className="search-icon" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="9" cy="9" r="5.5" />
          <path d="M13.2 13.2 17 17" />
        </svg>
        <input
          ref={input}
          type="text"
          className="search-input"
          value={query}
          placeholder="Search messages, agents and spaces"
          aria-label="Search messages, agents and spaces"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={expanded ? optionId(listId, activeIndex) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          onFocus={onFocus}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
        />
        {query === "" ? (
          <kbd className="search-kbd" aria-hidden="true">
            {HINT}
          </kbd>
        ) : (
          <button
            type="button"
            className="icon-btn search-clear"
            aria-label="Clear the search"
            onClick={() => {
              setQuery("")
              setActive(0)
              input.current?.focus()
            }}
          >
            ×
          </button>
        )}
        {open && <SearchPanel id={listId} groups={groups} searching={result !== null && !result.complete} activeIndex={activeIndex} onPick={pick} onHover={setActive} />}
      </div>
      <div className="topbar-end">
        {live}
        <div className="topbar-usage">
          <TopBarUsage accounts={accounts} />
          <button type="button" className="reset topbar-usage-open" aria-label="Open Usage" title="Usage" onClick={onOpenUsage} />
        </div>
        {end}
      </div>
    </header>
  )
}
