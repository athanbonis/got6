import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import type { Space } from "../../src/shared/types.js"
import { BottomSheet, SheetRow } from "./BottomSheet.js"
import { cloningLine } from "./connectedRepos.js"
import { MoreIcon } from "./MoreIcon.js"
import { pagesOf, type SpacePage } from "./spacePages.js"
import { agentCountText } from "./spaceStatus.js"

// What a space needs on a phone, where its tabs are pages of their own. Null in wider windows.
export interface PhoneSpace {
  openPage: (page: SpacePage) => void
  // One level up: from a page to the space, from the space to the list.
  onBack: () => void
  // The space's agents; onPicked closes what holds them.
  agents: (onPicked: () => void) => ReactNode
}

// Keeps the open tab and the page in step, so turning the phone on its side (a wider window) shows the same thing.
export function usePageInStep(phone: PhoneSpace | null, page: SpacePage | undefined, open: SpacePage | undefined, show: (page: SpacePage | undefined) => void): void {
  const onPhone = phone !== null
  const wasPhone = useRef(onPhone)
  useEffect(() => {
    const turned = onPhone && !wasPhone.current
    wasPhone.current = onPhone
    if (turned && page === undefined && open !== undefined) return phone.openPage(open)
    if (onPhone || page !== undefined) show(page)
  }, [onPhone, page])
}

// Phones with the new lead shell have no bottom bar to carry Lead's dot: the Back buttons do.
export const BackDotContext = createContext<{ needs: boolean; label: string } | null>(null)

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  const dot = useContext(BackDotContext)
  return (
    <button type="button" className="level-back" aria-label={dot === null ? label : `${label}, ${dot.label}`} onClick={onClick}>
      {dot !== null && <span className={`tab-dot back-dot${dot.needs ? " needs" : ""}`} aria-hidden="true" />}
      <svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12.5 4 6.5 10l6 6" />
      </svg>
    </button>
  )
}

// The one row on top of a full-screen page.
export function PageHead({ title, space, onBack }: { title: string; space: Pick<Space, "label">; onBack: () => void }) {
  return (
    <header className="level-head">
      <BackButton label={`Back to ${space.label}`} onClick={onBack} />
      <div className="level-text">
        <h1>{title}</h1>
        <span className="level-sub">{space.label}</span>
      </div>
    </header>
  )
}

interface SpaceHeadProps {
  space: Space
  phone: PhoneSpace
  liveCount: number
  // The engine is down: nothing can be renamed or closed.
  disabled: boolean
  // The rename field while it is open, in place of the name.
  renaming: ReactNode
  // Topic, repos and links, on top of the menu.
  about: (onMore: () => void) => ReactNode
  onRename: () => void
  // Asks the lead; null where no lead chat can take it.
  onMoveToGroup: (() => void) | null
  onClose: () => void
  moreButton: RefObject<HTMLButtonElement | null>
  // Where the project's one agent runs, after the agent count.
  headChip?: ReactNode
}

// The one row on top of a space: back, its name, and "..." for everything else.
export function PhoneSpaceHead({ space, phone, liveCount, disabled, renaming, about, onRename, onMoveToGroup, onClose, moreButton, headChip = null }: SpaceHeadProps) {
  const [open, setOpen] = useState<"more" | "agents" | null>(null)
  const agentsButton = useRef<HTMLButtonElement>(null)
  const shut = (): void => setOpen(null)
  const then = (run: () => void) => (): void => {
    shut()
    run()
  }
  const cloning = cloningLine(space)
  return (
    <header className="level-head">
      <BackButton label="Back to projects" onClick={phone.onBack} />
      {renaming ?? (
        <div className="level-text">
          <h1>
            {space.emoji && (
              <span className="item-emoji" aria-hidden="true">
                {space.emoji}
              </span>
            )}
            {space.label}
          </h1>
          <span className="level-sub">
            <button ref={agentsButton} type="button" className="level-agents" aria-haspopup="dialog" aria-expanded={open === "agents"} onClick={() => setOpen("agents")}>
              {agentCountText(liveCount)}
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 3.5 5 6.5 8 3.5" />
              </svg>
            </button>
            {headChip}
            {cloning !== null && <span role="status">{cloning}</span>}
          </span>
        </div>
      )}
      <button ref={moreButton} type="button" className="level-more" aria-label={`Menu for ${space.label}`} aria-haspopup="dialog" aria-expanded={open === "more"} onClick={() => setOpen("more")}>
        <MoreIcon />
      </button>
      {open === "more" && (
        <BottomSheet label={`Menu for ${space.label}`} title={space.label} opener={moreButton} onClose={shut}>
          <div className="sheet-about">{about(then(() => phone.openPage("links")))}</div>
          {pagesOf(space).map(({ id, label, icon }) => (
            <SheetRow key={id} icon={icon} label={label} onClick={then(() => phone.openPage(id))} />
          ))}
          <hr className="sheet-rule" />
          <SheetRow icon="newAgent" label="Agents" hint={String(liveCount)} onClick={() => setOpen("agents")} />
          <SheetRow icon="rename" label="Rename project" disabled={disabled} onClick={then(onRename)} />
          {onMoveToGroup !== null && <SheetRow icon="folder" label="Move to group" disabled={disabled} onClick={then(onMoveToGroup)} />}
          <SheetRow icon="trash" label="Delete project" danger disabled={disabled} onClick={then(onClose)} />
        </BottomSheet>
      )}
      {open === "agents" && (
        <BottomSheet label={`Agents in ${space.label}`} opener={agentsButton} onClose={shut}>
          <div className="sheet-agents">{phone.agents(shut)}</div>
        </BottomSheet>
      )}
    </header>
  )
}
