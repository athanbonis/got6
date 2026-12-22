import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import type { Space } from "../../src/shared/types.js"
import type { RenameResult } from "./api.js"
import { AskLeadContext, moveToGroupAsk, renameProjectAsk } from "./askLead.js"
import { LinkMark } from "./BrandIcon.js"
import { cloningLine } from "./connectedRepos.js"
import { SpaceRepoChips } from "./RepoViews.js"
import { InlineNameField } from "./InlineNameField.js"
import { Menu } from "./Menu.js"
import { renameErrorText } from "./spaceManage.js"
import { chipsShown, linkChip } from "./spaceLinks.js"
import { headerRepoLinks } from "./repoLinks.js"
import { PageHead, PhoneSpaceHead, type PhoneSpace } from "./PhoneSpace.js"
import { pageFor, type SpacePage } from "./spacePages.js"
import { SpaceTabList } from "./SpaceTabList.js"
import type { SpaceTab } from "./spaceTabs.js"

// Repo chips under the name stay one short row; the Links tab has every link.
const MAX_CHIPS = 4

interface SpaceHeaderProps {
  space: Space
  liveCount: number
  disabled: boolean
  // The rename field's text kept for this space, null when closed; read once on mount.
  renameDraft: string | null
  onRenameDraft: (spaceId: string, draft: string | null) => void
  onRename: (spaceId: string, typed: string) => Promise<RenameResult>
  onClose: () => void
  // Above 0 when a menu elsewhere asked to rename this space; reported back once handled.
  renameAsk: number
  onRenameAsked: () => void
  tab: SpaceTab
  onTab: (tab: SpaceTab) => void
  // Shared by the tabs and their panels.
  tabIdBase: string
  // Set on a phone: one row with a back arrow, and everything else behind "...".
  phone: PhoneSpace | null
  page: SpacePage | undefined
  // Where the project's one agent runs; opens the model picker. Null with no agent or several.
  headChip?: ReactNode
}

export function SpaceHeader({ space, liveCount, disabled, renameDraft, onRenameDraft, onRename, onClose, renameAsk, onRenameAsked, tab, onTab, tabIdBase, phone, page, headChip = null }: SpaceHeaderProps) {
  const [draft, setDraft] = useState(renameDraft)
  // Bumped to remount the field, which focuses it again.
  const [fieldKey, setFieldKey] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => onRenameDraft(space.id, draft), [onRenameDraft, space.id, draft])

  const closeMenu = useCallback((refocus: boolean) => {
    setMenuOpen(false)
    if (refocus) button.current?.focus()
  }, [])

  const startRename = useCallback((): void => {
    setDraft((current) => current ?? space.label)
    setFieldKey((key) => key + 1)
  }, [space.label])

  // The menus ask the lead to rename or regroup; the name field stays for a rename asked from elsewhere.
  const askLead = useContext(AskLeadContext)
  const renameFromMenu = askLead === null ? startRename : () => askLead(renameProjectAsk(space.label))
  const moveToGroup = askLead === null ? null : () => askLead(moveToGroupAsk(space.label))

  useEffect(() => {
    if (renameAsk === 0) return
    startRename()
    onRenameAsked()
  }, [renameAsk, startRename, onRenameAsked])

  const save = async (typed: string): Promise<string | null> => {
    const result = await onRename(space.id, typed)
    return result.ok ? null : renameErrorText(result.error)
  }

  const renameField = draft === null ? null : (
    <InlineNameField
      key={fieldKey}
      label="Project name"
      className="space-rename"
      saved={space.label}
      draft={draft}
      onDraft={setDraft}
      onSave={save}
      onDone={() => button.current?.focus()}
    />
  )
  if (phone !== null) {
    const shown = pageFor(page, space)
    if (shown !== null) return <PageHead title={shown.label} space={space} onBack={phone.onBack} />
    return (
      <PhoneSpaceHead
        space={space}
        phone={phone}
        liveCount={liveCount}
        disabled={disabled}
        renaming={renameField}
        about={(onMore) => (
          <>
            <SpaceAbout space={space} onMore={onMore} />
            <SpaceRepoChips space={space} />
          </>
        )}
        onRename={renameFromMenu}
        onMoveToGroup={moveToGroup}
        onClose={onClose}
        moreButton={button}
        headChip={headChip}
      />
    )
  }

  return (
    <header className="channel-head space-head">
      {renameField ?? (
        <h1>
          {space.emoji && (
            <span className="item-emoji" aria-hidden="true">
              {space.emoji}
            </span>
          )}
          {space.label}
        </h1>
      )}
      <span className="space-menu-wrap">
        <button
          ref={button}
          type="button"
          className="icon-btn space-menu-btn"
          aria-label={`Project options for ${space.label}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={disabled}
          onClick={() => setMenuOpen((open) => !open)}
        >
          ⋯
        </button>
        {menuOpen && (
          <Menu
            label={`${space.label}`}
            className="space-menu"
            items={[
              { label: "Rename project", icon: "rename", onSelect: renameFromMenu },
              ...(moveToGroup === null ? [] : [{ label: "Move to group", icon: "folder" as const, onSelect: moveToGroup }]),
              { label: "Delete project", icon: "trash", danger: true, onSelect: onClose },
            ]}
            onClose={closeMenu}
            anchor={button}
          />
        )}
      </span>
      <span className="muted">
        · {liveCount} {liveCount === 1 ? "agent" : "agents"}
      </span>
      {headChip}
      {/* The same on every tab, so the header does not jump when switching. */}
      <SpaceAbout space={space} onMore={() => onTab("links")} />
      <SpaceRepoChips space={space} />
      {cloningLine(space) !== null && (
        <p className="muted small" role="status">
          {cloningLine(space)}
        </p>
      )}
      <SpaceTabList idBase={tabIdBase} spaceLabel={space.label} tab={tab} onTab={onTab} />
    </header>
  )
}

function SpaceAbout({ space, onMore }: { space: Space; onMore: () => void }) {
  // Only the space's GitHub repos, for quick access; PRs, tickets, docs and the rest are on the Links tab.
  const { shown: chips, more } = chipsShown(headerRepoLinks(space).flatMap((link) => linkChip(link) ?? []), MAX_CHIPS)
  if (space.topic === "" && chips.length === 0) return null
  return (
    <div className="space-about">
      {space.topic !== "" && (
        <p className="space-topic muted" title={space.topicAutoAt === undefined ? space.topic : `${space.topic} (updated automatically)`}>
          {space.topic}
        </p>
      )}
      {chips.length > 0 && (
        <ul className="space-links" aria-label="Links">
          {chips.map((chip, index) => (
            <li key={index}>
              <a className="link-button space-link" href={chip.href} title={chip.name} aria-label={chip.name} target="_blank" rel="noopener noreferrer">
                <LinkMark brand={chip.brand} mark={chip.mark} />
                {chip.text}
              </a>
            </li>
          ))}
          {more > 0 && (
            <li>
              <button type="button" className="link-button more" aria-label={`${more} more ${more === 1 ? "link" : "links"}`} onClick={onMore}>
                +{more}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
