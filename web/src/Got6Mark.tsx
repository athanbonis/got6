// The Got6 mark: two chevrons, the right one in the accent. No tile.
// Ink follows the text colour. With a label it is announced as an image; without one it is decoration.
export function Got6Mark({ size = 22, label }: { size?: number; label?: string }) {
  return (
    <svg className="got6-mark" width={size} height={size} viewBox="0 0 48 48" fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {label && <title>{label}</title>}
      <path d="M12 10l14 14-14 14" stroke="currentColor" />
      <path d="M25 10l14 14-14 14" stroke="var(--needs)" />
    </svg>
  )
}
