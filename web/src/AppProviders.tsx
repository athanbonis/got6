import type { ReactNode } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import type { PresenceView } from "../../src/shared/presence.js"
import { PresenceContext } from "./presence.js"
import { ContextMenuContext, type ContextMenuRequest } from "./ContextMenu.js"
import { MarkUnreadContext, type MarkUnread } from "./markUnread.js"
import { MyAvatarContext } from "./myAvatar.js"

interface Props {
  openContextMenu: (request: ContextMenuRequest) => void
  markUnread: MarkUnread
  myAvatar: AvatarChoice | null
  presence?: PresenceView | null
  children: ReactNode
}

// What any part of the page may reach without props: the context menu, Mark unread, my avatar and other pages in use.
export function AppProviders({ openContextMenu, markUnread, myAvatar, presence = null, children }: Props) {
  return (
    <ContextMenuContext.Provider value={openContextMenu}>
      <MarkUnreadContext.Provider value={markUnread}>
        <MyAvatarContext.Provider value={myAvatar}>
          <PresenceContext.Provider value={presence}>{children}</PresenceContext.Provider>
        </MyAvatarContext.Provider>
      </MarkUnreadContext.Provider>
    </ContextMenuContext.Provider>
  )
}
