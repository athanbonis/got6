import { useEffect, useMemo, useRef, useState } from "react"
import { searchSettings, type SearchItem } from "./settingsSections.js"

export function SettingsSearch({ items, titles, onPick, onClose }: { items: readonly SearchItem[]; titles: Readonly<Record<string, string>>; onPick: (item: SearchItem) => void; onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const hits = useMemo(() => searchSettings(items, query), [items, query])
  useEffect(() => input.current?.focus(), [])
  const onKey = (key: string): void => {
    if (key === "Escape") onClose()
    else if (key === "ArrowDown") setSelected(Math.min(selected + 1, hits.length - 1))
    else if (key === "ArrowUp") setSelected(Math.max(selected - 1, 0))
    else if (key === "Enter" && hits[selected] !== undefined) onPick(hits[selected])
  }
  return (
    <div className="search-overlay" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-label="Search settings">
        <input
          ref={input}
          value={query}
          placeholder="Search settings (try sound, dark, battery)"
          aria-label="Search settings"
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value)
            setSelected(0)
          }}
          onKeyDown={(event) => onKey(event.key)}
        />
        <div className="search-res">
          {hits.length === 0 && <p className="muted">No match</p>}
          {hits.map((hit, index) => (
            <button key={hit.key} type="button" className={index === selected ? "sel" : ""} onClick={() => onPick(hit)}>
              {hit.name}
              <small>{titles[hit.section]}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
