import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react"
import type { Agent, Space } from "../../src/shared/types.js"
import type { ContextMenuRequest } from "./ContextMenu.js"
import type { ReplyMessage } from "./derive.js"
import type { Manage } from "./ManageDialogs.js"
import type { Route } from "./route.js"

export interface Dialogs {
  details: ReplyMessage | null
  setDetails: Dispatch<SetStateAction<ReplyMessage | null>>
  // The reply whose "What it did" panel is open; it shares the side panel with Details.
  whatItDid: ReplyMessage | null
  openDetails: (message: ReplyMessage) => void
  openWhatItDid: (message: ReplyMessage) => void
  closeWhatItDid: () => void
  helpOpen: boolean
  setHelpOpen: Dispatch<SetStateAction<boolean>>
  profileOpen: boolean
  setProfileOpen: Dispatch<SetStateAction<boolean>>
  manage: Manage | null
  setManage: Dispatch<SetStateAction<Manage | null>>
  manageBusy: boolean
  setManageBusy: Dispatch<SetStateAction<boolean>>
  contextMenu: ContextMenuRequest | null
  setContextMenu: Dispatch<SetStateAction<ContextMenuRequest | null>>
  renameAsk: { spaceId: string; n: number } | null
  profileButton: RefObject<HTMLButtonElement | null>
  closeDetails: () => void
  closeHelp: () => void
  showHelp: () => void
  closeManage: () => void
  closeContextMenu: () => void
  newAgent: (name: string | null) => void
  endAgent: (agent: Agent) => void
  closeOpenSpace: () => void
  closeSpaceFor: (space: Space) => void
  newAgentIn: (space: Space) => void
  renameSpaceFor: (space: Space) => void
  renameAsked: () => void
  closeProfile: () => void
}

// Which dialog, panel or menu is open, and the actions that open and close them.
export function useDialogs(openSpace: Space | undefined, navigateTo: (next: Route) => void): Dialogs {
  const [details, setDetails] = useState<ReplyMessage | null>(null)
  const [whatItDid, setWhatItDid] = useState<ReplyMessage | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [manage, setManage] = useState<Manage | null>(null)
  const [manageBusy, setManageBusy] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuRequest | null>(null)
  const [renameAsk, setRenameAsk] = useState<{ spaceId: string; n: number } | null>(null)
  const profileButton = useRef<HTMLButtonElement>(null)

  // A dialog opening closes any context menu.
  useEffect(() => setContextMenu(null), [helpOpen, profileOpen, manage, details, whatItDid])
  // A poll can remove the row it was opened on; its actions would then act on a stale row.
  useEffect(() => {
    if (contextMenu !== null && !contextMenu.origin.isConnected) setContextMenu(null)
  })

  const closeDetails = useCallback(() => setDetails(null), [])
  const openDetails = useCallback((message: ReplyMessage) => {
    setWhatItDid(null)
    setDetails(message)
  }, [])
  const openWhatItDid = useCallback((message: ReplyMessage) => {
    setDetails(null)
    setWhatItDid(message)
  }, [])
  const closeWhatItDid = useCallback(() => setWhatItDid(null), [])
  const closeHelp = useCallback(() => setHelpOpen(false), [])
  const showHelp = useCallback(() => setHelpOpen(true), [])
  const closeManage = useCallback(() => setManage(null), [])
  const newAgent = useCallback(
    (name: string | null) => {
      if (openSpace) setManage({ kind: "new", space: openSpace, name: name ?? "" })
    },
    [openSpace],
  )
  const endAgent = useCallback((agent: Agent) => setManage({ kind: "end", agent }), [])
  const closeOpenSpace = useCallback(() => {
    if (openSpace) setManage({ kind: "close", space: openSpace })
  }, [openSpace])
  const closeSpaceFor = useCallback((space: Space) => setManage({ kind: "close", space }), [])
  const newAgentIn = useCallback((space: Space) => setManage({ kind: "new", space, name: "" }), [])
  // The rename field lives in the channel header, so the space opens first.
  const renameSpaceFor = useCallback(
    (space: Space) => {
      setRenameAsk((ask) => ({ spaceId: space.id, n: (ask?.n ?? 0) + 1 }))
      navigateTo({ view: "space", id: space.id })
    },
    [navigateTo],
  )
  const renameAsked = useCallback(() => setRenameAsk(null), [])
  const closeContextMenu = useCallback(() => setContextMenu(null), [])

  // Focus goes to the bar first, so the dialog opened next returns it there; a name draft stays in the bar.
  const closeProfile = (): void => {
    if (!profileOpen) return
    profileButton.current?.focus()
    setProfileOpen(false)
  }

  return {
    details,
    whatItDid,
    openDetails,
    openWhatItDid,
    closeWhatItDid,
    setDetails,
    helpOpen,
    setHelpOpen,
    profileOpen,
    setProfileOpen,
    manage,
    setManage,
    manageBusy,
    setManageBusy,
    contextMenu,
    setContextMenu,
    renameAsk,
    profileButton,
    closeDetails,
    closeHelp,
    showHelp,
    closeManage,
    closeContextMenu,
    newAgent,
    endAgent,
    closeOpenSpace,
    closeSpaceFor,
    newAgentIn,
    renameSpaceFor,
    renameAsked,
    closeProfile,
  }
}
