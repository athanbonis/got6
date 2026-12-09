import { useCallback, useEffect, useRef, useState } from "react"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import type { Space } from "../../src/shared/types.js"
import { placeSpace as sendPlaceSpace, updateGroup } from "./groupApi.js"
import { arrangeSpaces, placeGroupLocally, placeSpaceLocally, settledCollapses, withCollapsed, type SidebarLayout } from "./spaceGroups.js"

export type GroupDialog = { kind: "create" } | { kind: "rename"; group: SpaceGroup } | { kind: "emoji"; group: SpaceGroup } | { kind: "spaceEmoji"; space: Space } | { kind: "delete"; group: SpaceGroup } | { kind: "assign"; space: Space }

export interface GroupActions {
  open: (dialog: GroupDialog) => void
  toggle: (group: SpaceGroup) => void
  move: (group: SpaceGroup, direction: "up" | "down") => void
  // groupId null is Spaces; before null puts it last.
  placeSpace: (spaceId: string, groupId: string | null, before: string | null) => void
  placeGroup: (groupId: string, before: string | null) => void
}

export interface SpaceGroups extends GroupActions {
  // In the sidebar's order, with a drop still on its way to the server.
  spaces: Space[]
  // With collapses and drops still on their way to the server.
  groups: SpaceGroup[]
  dialog: GroupDialog | null
  busy: boolean
  setBusy: (busy: boolean) => void
  close: () => void
}

const NO_PENDING: ReadonlyMap<string, boolean> = new Map()

export function useSpaceGroups(serverGroups: readonly SpaceGroup[], serverSpaces: readonly Space[], refresh: () => Promise<void>): SpaceGroups {
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(NO_PENDING)
  const [dialog, setDialog] = useState<GroupDialog | null>(null)
  const [busy, setBusy] = useState(false)
  // A drop shows at once and holds until the server's state after it has arrived.
  const [layout, setLayout] = useState<SidebarLayout | null>(null)
  const drops = useRef(0)

  useEffect(() => {
    setPending((current) => {
      const left = settledCollapses(serverGroups, current)
      return left.size === current.size ? current : left
    })
  }, [serverGroups])

  const spaces = arrangeSpaces(serverSpaces, layout?.order ?? null)
  const groups = layout?.groups ?? [...serverGroups]
  const current: SidebarLayout = { order: spaces.map((space) => space.id), groups }

  const settle = useCallback(
    async (send: Promise<unknown>) => {
      const mine = ++drops.current
      await send
      await refresh()
      if (drops.current === mine) setLayout(null)
    },
    [refresh],
  )

  const toggle = useCallback(
    (group: SpaceGroup) => {
      const collapsed = !group.collapsed
      setPending((current) => new Map(current).set(group.id, collapsed))
      void updateGroup(group.id, { collapsed }).then(async (result) => {
        // A refused change goes back to what the server has.
        if (!result.ok)
          setPending((current) => {
            const next = new Map(current)
            next.delete(group.id)
            return next
          })
        await refresh()
      })
    },
    [refresh],
  )

  const move = useCallback(
    (group: SpaceGroup, direction: "up" | "down") => {
      void updateGroup(group.id, { move: direction }).then(refresh)
    },
    [refresh],
  )

  const placeSpace = (spaceId: string, groupId: string | null, before: string | null): void => {
    setLayout(placeSpaceLocally(current, spaceId, groupId, before))
    void settle(sendPlaceSpace(spaceId, groupId, before))
  }

  const placeGroup = (groupId: string, before: string | null): void => {
    setLayout({ ...current, groups: placeGroupLocally(current.groups, groupId, before) })
    void settle(updateGroup(groupId, { before }))
  }

  const close = useCallback(() => setDialog(null), [])

  return { spaces, groups: withCollapsed(groups, pending), dialog, busy, setBusy, open: setDialog, close, toggle, move, placeSpace, placeGroup }
}
