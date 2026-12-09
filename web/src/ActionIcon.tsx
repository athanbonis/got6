// Small line icons for message actions and menu items; they follow the text colour and are hidden from screen readers.
import { ACTION_ICON_PATHS, type ActionIconName } from "./actionIcons.js"

export function ActionIcon({ name, size = 14 }: { name: ActionIconName; size?: number }) {
  return (
    <svg className="act-icon" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={ACTION_ICON_PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
