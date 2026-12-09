import type { ThemeDef } from "../../src/shared/themes.js"

export interface ThemeGroups {
  builtIn: readonly ThemeDef[]
  gallery: readonly ThemeDef[]
  // The toggle's text; the count is the gallery's size.
  moreLabel: string
  // Open from the start when the chosen theme is in the gallery, so it is not hidden.
  openAtStart: boolean
}

export function themeGroups(builtIn: readonly ThemeDef[], gallery: readonly ThemeDef[], chosen: string): ThemeGroups {
  return { builtIn, gallery, moreLabel: `More themes (${gallery.length})`, openAtStart: gallery.some((theme) => theme.id === chosen) }
}
