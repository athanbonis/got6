import type { IconKey } from "./settingsSections.js"

const PATHS: Readonly<Record<IconKey, string>> = {
  general: "M3 5h10M3 8h10M3 11h10M6 3.5v3M10 6.5v3M7 9.5v3",
  lead: "M2.5 4.5h11v6h-6l-3 2.5v-2.5h-2z",
  agents: "M5 3v2M11 3v2M3 6h10v6H3zM6 9h.01M10 9h.01",
  accounts: "M8 8a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM3 13.5c.5-2.5 2.5-3.5 5-3.5s4.5 1 5 3.5",
  notify: "M4 11V7a4 4 0 018 0v4l1 1.5H3zM6.5 13.5a1.5 1.5 0 003 0",
  look: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 2.5v11M8 2.5a5.5 5.5 0 010 11",
  privacy: "M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z",
  spend: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v6M6.5 6.5c0-.8.7-1.2 1.5-1.2s1.5.4 1.5 1.1c0 1.5-3 .8-3 2.3 0 .7.7 1.2 1.5 1.2s1.5-.4 1.5-1.2",
  about: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 7.5v3.5M8 5.2h.01",
}

export function SettingsIcon({ name }: { name: IconKey }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

const MODE_PATHS: Readonly<Record<string, string>> = {
  default: "M3 8h10",
  wingman: "M2 11c2-5 4-6 6-3 2-3 4-2 6 3",
  straight: "M2.5 8h9M9 5l3 3-3 3",
  colleague: "M3 12.5v-1c0-2 1.5-3 3-3s3 1 3 3v1M6 7a2 2 0 100-4 2 2 0 000 4zM11 6.5h2.5M11 9h2.5",
  mission: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v3l2 1.5",
  natural: "M2.5 9.5c1.5 2.5 4 3.5 6 3 2-.5 3.5-2 5-5M5 5.5h.01M10 5.5h.01",
}

export function ModeIcon({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={MODE_PATHS[id] ?? MODE_PATHS["default"]} />
    </svg>
  )
}
