export function menuKeyIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case "ArrowDown":
      return (index + 1 + count) % count
    case "ArrowUp":
      return index < 0 ? count - 1 : (index - 1 + count) % count
    case "Home":
      return 0
    case "End":
      return count - 1
    default:
      return null
  }
}

// -1 means focus the menu itself, so Enter cannot fire a destructive or disabled item.
export function firstFocusIndex(items: readonly { danger?: boolean; disabled?: boolean }[]): number {
  return items.findIndex((item) => item.danger !== true && item.disabled !== true)
}
