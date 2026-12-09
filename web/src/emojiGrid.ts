export const EMOJI_COLUMNS = 8

export const EMOJI_CHOICES: readonly string[] = [
  "🚀", "🔥", "⭐", "✅", "🐛", "🔧", "🛠️", "⚙️",
  "🧪", "🔬", "📦", "🚢", "🏗️", "🧱", "🔒", "🔑",
  "🛡️", "📊", "📈", "📝", "📌", "📎", "📁", "🗂️",
  "💡", "🎯", "🧭", "🗺️", "🌐", "💬", "📣", "👀",
  "🤖", "🧠", "💻", "🖥️", "📱", "☁️", "🗄️", "⏳",
]

export function isEmojiChoice(emoji: string): boolean {
  return EMOJI_CHOICES.includes(emoji)
}

// The cell a key moves focus to, or null for keys the grid leaves alone.
export function emojiGridStep(from: number, key: string, count: number, columns: number): number | null {
  const rowStart = from - (from % columns)
  const rowEnd = Math.min(rowStart + columns, count) - 1
  switch (key) {
    case "ArrowRight":
      return Math.min(from + 1, count - 1)
    case "ArrowLeft":
      return Math.max(from - 1, 0)
    case "ArrowDown":
      if (from + columns < count) return from + columns
      return rowStart + columns < count ? count - 1 : from
    case "ArrowUp":
      return from - columns >= 0 ? from - columns : from
    case "Home":
      return rowStart
    case "End":
      return rowEnd
    default:
      return null
  }
}
