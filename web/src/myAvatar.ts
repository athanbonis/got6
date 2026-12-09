import { createContext } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"

// My saved avatar, for every place my face shows.
export const MyAvatarContext = createContext<AvatarChoice | null>(null)
