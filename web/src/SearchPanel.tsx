import type { ReactNode } from "react"
import { formatTime } from "./format.js"
import { itemLabel, type MessageHit, type SearchGroup, type SearchItem, type Snippet } from "./search.js"

interface SearchPanelProps {
  id: string
  groups: SearchGroup[]
  // The server's message matches are not in yet.
  searching: boolean
  activeIndex: number
  onPick: (item: SearchItem) => void
  onHover: (index: number) => void
}

export function optionId(listId: string, index: number): string {
  return `${listId}-${index}`
}

function Emphasised({ snippet }: { snippet: Snippet }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const [start, end] of snippet.marks) {
    if (start > at) parts.push(snippet.text.slice(at, start))
    parts.push(<mark key={start}>{snippet.text.slice(start, end)}</mark>)
    at = end
  }
  if (at < snippet.text.length) parts.push(snippet.text.slice(at))
  return <span className="search-snippet">{parts}</span>
}

function MessageResult({ hit }: { hit: MessageHit }) {
  return (
    <>
      <span className="msg-head">
        <span className="who">{hit.agentName}</span>
        <span className="muted small">{hit.spaceLabel}</span>
        <time className="time" dateTime={hit.message.at}>
          {formatTime(hit.message.at)}
        </time>
      </span>
      <Emphasised snippet={hit.snippet} />
    </>
  )
}

export function SearchPanel({ id, groups, searching, activeIndex, onPick, onHover }: SearchPanelProps) {
  let index = 0
  return (
    <div className="search-panel">
      {searching && (
        <p className="muted small search-empty" role="status">
          Searching messages…
        </p>
      )}
      {groups.length === 0 ? (
        !searching && (
          <p className="muted small search-empty" role="status">
            No matches
          </p>
        )
      ) : (
        <ul className="search-list" id={id} role="listbox" aria-label="Search results">
          {groups.map((group) => (
            <li key={group.title} role="presentation">
              <ul role="group" aria-label={group.title}>
                <li role="presentation" className="search-group" aria-hidden="true">
                  {group.title}
                </li>
                {group.items.map((item) => {
                  const at = index++
                  return (
                    <li
                      key={item.kind === "message" ? item.hit.message.id : `${item.kind}:${itemLabel(item)}`}
                      id={optionId(id, at)}
                      role="option"
                      aria-selected={at === activeIndex}
                      className={`search-option${at === activeIndex ? " active" : ""}`}
                      onMouseMove={() => onHover(at)}
                      onMouseDown={(event) => {
                        event.preventDefault()
                        onPick(item)
                      }}
                    >
                      {item.kind === "message" ? <MessageResult hit={item.hit} /> : itemLabel(item)}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
