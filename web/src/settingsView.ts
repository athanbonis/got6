import { isSettingId, type SettingsView } from "../../src/shared/got6Settings.js"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export function isSettingsView(value: unknown): value is SettingsView {
  if (!isRecord(value) || !Array.isArray(value.settings)) return false
  if (value.tokensToday !== null && typeof value.tokensToday !== "number") return false
  return value.settings.every(
    (item) =>
      isRecord(item) &&
      isSettingId(item.id) &&
      ["string", "number", "boolean"].includes(typeof item.value) &&
      (item.source === "got6" || item.source === "claude" || item.source === "policy") &&
      typeof item.locked === "boolean" &&
      (item.lockedWhy === null || typeof item.lockedWhy === "string"),
  )
}
