import { Dialog } from "./Dialog.js"

const ROWS: ReadonlyArray<readonly [string, string]> = [
  ["Ctrl+K (Cmd+K)", "Search; in the message box, a link"],
  ["Alt+1 / Alt+2", "Go to Lead / Spaces"],
  ["Alt+← / Alt+→", "Previous / next tab (Lead, Spaces)"],
  ["Alt+A", "Open Activity"],
  ["Alt+↑ / Alt+↓", "Previous / next space"],
  ["Alt+Shift+↑ / Alt+Shift+↓", "Previous / next unread space"],
  ["↑ / ↓ or k / j", "Select a message"],
  ["Enter", "Open Details"],
  ["r", "Mention the selected agent"],
  ["t", "Reply to the selected message"],
  ["+", "Go ahead (👍) on the selected message"],
  ["e", "Got it (✅) on the selected message"],
  ["Ctrl+B / Ctrl+I / Ctrl+Shift+X", "Bold / italic / strikethrough in the message box"],
  ["Ctrl+E", "Code in the message box; on several lines, a code block"],
  ["Ctrl+Enter", "Send from inside a code block, where Enter adds a line"],
  ["Ctrl+Shift+8 / Ctrl+Shift+7", "Bulleted / numbered list in the message box"],
  ["Shift+F10 or Menu key", "Actions for the focused space, agent or message"],
  ["Esc", "Close, or clear the selection"],
  ["?", "Show or hide this list"],
]

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog label="Keyboard shortcuts" size="wide" onClose={onClose}>
      <header className="dialog-head">
        <h2>Keyboard shortcuts</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      <table className="shortcut-table">
        <tbody>
          {ROWS.map(([keys, action]) => (
            <tr key={keys}>
              <th scope="row">
                <kbd>{keys}</kbd>
              </th>
              <td>{action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  )
}
