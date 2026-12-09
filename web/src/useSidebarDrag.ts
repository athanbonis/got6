import { useRef, useState, type DragEvent } from "react"
import { dropTarget, type DragItem, type Drop, type DropMark, type DropRow } from "./sidebarDrag.js"
import type { GroupActions } from "./useSpaceGroups.js"

type Found = { drop: Drop; mark: DropMark } | null

// Rows carry data-drop-kind, data-drop-group ("" is Spaces) and, for a space, data-drop-space.
function readRows(zone: HTMLElement | null): DropRow[] {
  if (zone === null) return []
  return [...zone.querySelectorAll<HTMLElement>("[data-drop-kind]")].flatMap((element): DropRow[] => {
    const { dropKind, dropGroup, dropSpace } = element.dataset
    const rect = element.getBoundingClientRect()
    const groupId = dropGroup ? dropGroup : null
    if (dropKind === "header") return [{ kind: "header", groupId, top: rect.top, bottom: rect.bottom }]
    if (dropKind === "space" && dropSpace) return [{ kind: "space", spaceId: dropSpace, groupId, top: rect.top, bottom: rect.bottom }]
    return []
  })
}

function sameMark(a: DropMark | null, b: DropMark | null): boolean {
  return a?.key === b?.key && a?.edge === b?.edge
}

export function useSidebarDrag(actions: Pick<GroupActions, "placeSpace" | "placeGroup">) {
  const [item, setItem] = useState<DragItem | null>(null)
  const [mark, setMark] = useState<DropMark | null>(null)
  const zone = useRef<HTMLDivElement>(null)
  const found = useRef<Found>(null)

  const show = (next: Found): void => {
    found.current = next
    const nextMark = next?.mark ?? null
    setMark((current) => (sameMark(current, nextMark) ? current : nextMark))
  }
  const end = (): void => {
    setItem(null)
    show(null)
  }

  const source = (dragged: DragItem) => ({
    draggable: true,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.stopPropagation()
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setData("text/plain", "")
      setItem(dragged)
    },
    onDragEnd: end,
  })

  const zoneProps = {
    ref: zone,
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (item === null) return
      const next = dropTarget(item, readRows(zone.current), event.clientY)
      if (next !== null) {
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
      }
      show(next)
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (!(event.relatedTarget instanceof Node && zone.current?.contains(event.relatedTarget))) show(null)
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      const drop = found.current?.drop
      const dragged = item
      end()
      if (!drop || !dragged) return
      if (drop.kind === "space" && dragged.kind === "space") actions.placeSpace(dragged.id, drop.groupId, drop.before)
      if (drop.kind === "group" && dragged.kind === "group") actions.placeGroup(dragged.id, drop.before)
    },
  }

  return { mark, dragging: item, source, zone: zoneProps }
}
