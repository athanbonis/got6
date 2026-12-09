// Esc closes a full-page view opened from Lead, unless the key is meant for something else:
// already handled, typed in a field, or with a modifier.
export function escGoesBack(event: { key: string; defaultPrevented: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  const tag = target?.tagName?.toUpperCase() ?? ""
  return !(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true)
}
