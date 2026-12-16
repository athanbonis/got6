// The " · " before a note's button; a phone gives the buttons their own row and hides it (phoneLayout.css).
export function NoteDot() {
  return (
    <span className="note-dot" aria-hidden="true">
      {" · "}
    </span>
  )
}
