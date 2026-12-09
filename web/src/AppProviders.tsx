import type { ReactNode } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { ContextMenuContext, type ContextMenuRequest } from "./ContextMenu.js"
import { MarkUnreadContext, type MarkUnread } from "./markUnread.js"
import { MyAvatarContext } from "./myAvatar.js"

interface Props {
  openContextMenu: (request: ContextMenuRequest) => void
  markUnread: MarkUnread
  myAvatar: AvatarChoice | null
  children: ReactNode
}

// What any part of the page may reach without props: the context menu, Mark unread and my avatar.
export function AppProviders({ openContextMenu, markUnread, myAvatar, children }: Props) {
  return (
    <ContextMenuContext.Provider value={openContextMenu}>
      <MarkUnreadContext.Provider value={markUnread}>
        <MyAvatarContext.Provider value={myAvatar}>
          {children}
        </MyAvatarContext.Provider>
      </MarkUnreadContext.Provider>
    </ContextMenuContext.Provider>
  )
}
