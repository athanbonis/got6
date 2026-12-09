import { useState } from "react"

// The small note after "Skip setup" when a needed tool is missing.
export function SetupNote({ text, onOpenSetup }: { text: string | null; onOpenSetup: () => void }) {
  const [hidden, setHidden] = useState<string | null>(null)
  if (text === null || hidden === text) return null
  return (
    <div className="banner update-notice" role="status">
      <span>{text}</span>
      <button type="button" className="link-button" onClick={onOpenSetup}>
        Open Setup
      </button>
      <button type="button" className="link-button" onClick={() => setHidden(text)}>
        Hide
      </button>
    </div>
  )
}
