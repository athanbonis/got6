import type { SettingsView } from "../../src/shared/got6Settings.js"

// Every settings view the page fetches or saves, passed on to whoever follows it (voiceServer.ts), so the voice
// features learn their settings without a request of their own.
type Feed = (view: SettingsView) => void
const feeds = new Set<Feed>()

export function onSettingsView(feed: Feed): () => void {
  feeds.add(feed)
  return () => feeds.delete(feed)
}

export function feedSettingsView(view: SettingsView): void {
  for (const feed of feeds) feed(view)
}
