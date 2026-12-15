// Elements Tab can reach; filtered further by isTabbable() for hidden ones and roving tabindex.
export const TABBABLE_SELECTOR = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), details > summary:first-of-type, [tabindex]'

export interface TabbableFacts {
  tabIndex: number
  visible: boolean
  // For radios: unchecked while another radio of the same group is checked, so Tab skips it.
  skippedRadio: boolean
}

export function isTabbable({ tabIndex, visible, skippedRadio }: TabbableFacts): boolean {
  return tabIndex >= 0 && visible && !skippedRadio
}

// Where each tabbable sits against the focused element.
export type TabRelation = "before" | "focused" | "after"

// Which tabbable to focus for a Tab press inside a dialog; null lets the browser move focus as usual.
// Focus outside the dialog counts every tabbable as "after", so Tab enters at the start and Shift+Tab at the end.
export function trapTabIndex(relations: readonly TabRelation[], shift: boolean): number | "dialog" | null {
  const count = relations.length
  if (count === 0) return "dialog"
  const index = relations.indexOf("focused")
  if (index !== -1) {
    if (!shift && index === count - 1) return 0
    if (shift && index === 0) return count - 1
    return null
  }
  // Focus is on something Tab cannot reach, such as a group's own box: step to its neighbour.
  if (!shift) {
    const next = relations.indexOf("after")
    return next === -1 ? 0 : next
  }
  const previous = relations.lastIndexOf("before")
  return previous === -1 ? count - 1 : previous
}

