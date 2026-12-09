import type { EventIcon } from "./leadChat.js"

export type LeadIconName = EventIcon | "spark" | "ext" | "send" | "collapse" | "more" | "chev"

const PATHS: Record<LeadIconName, string> = {
  pr: "M6 8.2v7.6M18 15.8V9.5a3 3 0 0 0-3-3h-4M13 4l-2.5 2.5L13 9 M8.2 6a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0M8.2 18a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0M20.2 18a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0",
  play: "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0M10 8.8l5 3.2-5 3.2z",
  hand: "M5 5v6a4 4 0 0 0 4 4h10M15 11l4 4-4 4",
  check: "m5 12.5 4.5 4.5L19 7.5",
  folder: "M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2H19a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z",
  repo: "M6 4.5h11.5v13H7.5A1.5 1.5 0 0 0 6 19zM6 19a1.5 1.5 0 0 0 1.5 1.5h10v-3",
  stop: "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0M9.5 9.5h5v5h-5z",
  dot: "M13.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  spark: "M12 3.5 13.9 9 19.5 11l-5.6 2L12 18.5 10.1 13 4.5 11l5.6-2z",
  ext: "M7 17 17 7M9 7h8v8",
  send: "M4 12 20 4.5 15 20l-3-6.5z M12 13.5 20 4.5",
  collapse: "M6.5 4.5h11a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V7a2.5 2.5 0 0 1 2.5-2.5zM14.5 4.5v15",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  chev: "m9.5 6 6 6-6 6",
}

// Small line icons for the Lead chat; the spark is filled.
export function LeadIcon({ name, className }: { name: LeadIconName; className?: string }) {
  const filled = name === "spark"
  return (
    <svg className={`lead-i${className === undefined ? "" : ` ${className}`}`} viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth={name === "more" ? 2.6 : 1.6} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  )
}
