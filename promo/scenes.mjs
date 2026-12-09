// The cut: one entry per scene, in order. record.mjs films each one; edit.mjs trims and joins them.
// start: seconds skipped at the head of the recorded clip; length: seconds used (at least).
// hold: [mark, seconds]: the scene runs on until that long after the mark, so it never cuts before a reply lands.
// captions: [text, from, to, place]. from/to: seconds in the scene, "@mark" or "@mark+0.5" / "@mark-0.3"
// (marks are times record.mjs noted while filming, such as when a reply appeared), or "end".
// place "top" keeps the message box clear.
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const WIDTH = 1920
export const HEIGHT = 1080
export const FPS = 30
// Each crossfade overlaps two scenes by this much.
export const FADE = 0.5
const CAPTION_END_GAP = 0.3

export const SCENES = [
  { id: "hook", start: 0.2, length: 4.6, captions: [["Too many terminals. Too many agents.", 0.5, 4.4]] },
  { id: "today", start: 0.3, length: 5.4, captions: [["Meet Got6.", 0.4, 2.3], ["What needs you, at a glance.", 2.6, 5.1]] },
  {
    id: "chats",
    start: 0.3,
    length: 6.0,
    hold: ["reply", 2.2],
    captions: [["Chat with any agent, from anywhere.", 0.4, "end", "top"]],
  },
  {
    id: "job",
    start: 0.3,
    length: 8.0,
    hold: ["thumb", 2.3],
    captions: [
      ["Hand out work with an @mention.", 0.4, "@reply-0.4", "top"],
      ["Get a short reply back.", "@reply-0.1", "@thumb-0.1", "top"],
      ["A 👍 says go ahead.", "@thumb+0.1", "end", "top"],
    ],
  },
  { id: "allow", start: 0.3, length: 6.0, hold: ["reply", 2.2], captions: [["Allow or deny, right in the chat.", 0.4, "end", "top"]] },
  {
    id: "steps",
    start: 0.3,
    length: 8.5,
    hold: ["steps", 2.6],
    captions: [
      ["One agent leads.", 0.4, "@team-0.1"],
      ["Its sub-agents do the work in parallel.", "@team+0.1", "@steps-0.3"],
      ["See what it did, step by step.", "@steps-0.1", "end"],
    ],
  },
  { id: "newagent", start: 0.3, length: 6.5, captions: [["Pick the agent and model. Claude, Codex, Antigravity.", 0.4, "end", "top"]] },
  { id: "screen", start: 0.3, length: 5.5, hold: ["open", 3.6], captions: [["See what it's doing, live.", 0.4, "end", "top"]] },
  {
    id: "people",
    start: 0.3,
    length: 12.0,
    hold: ["reply", 2.6],
    captions: [
      ["People: specialists you invite into any space.", 0.4, "@rae-0.1"],
      ["Each with their own limits and memory.", "@rae+0.2", "@invite-0.1", "top"],
      ["Invite them for a job. They remember what they learned.", "@invite+0.1", "end", "top"],
    ],
  },
  {
    id: "extensions",
    start: 0.3,
    length: 10.0,
    hold: ["panel", 2.4],
    captions: [
      ["Extensions: your team's tools, on your desk.", 0.4, "@confirm-0.1"],
      ["You see what runs before you install.", "@confirm+0.1", "@closed-0.1"],
      ["Their panels land on Today.", "@closed+0.1", "end", "top"],
    ],
  },
  { id: "pickers", start: 0.3, length: 6.0, captions: [["$ for Got6. ! for the terminal.", 0.4, 5.7, "top"]] },
  { id: "end", start: 0.0, length: 4.6, captions: [] },
]

export const TAGLINE = "Your agents, one desk."

const CLIPS = path.join(path.dirname(fileURLToPath(import.meta.url)), "out", "clips")

// What record.mjs noted for a clip: { marks: { name: seconds from the clip's start } }.
function clipMarks(id) {
  const file = path.join(CLIPS, `${id}.json`)
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).marks ?? {} : {}
}

// Scenes with every mark turned into seconds; a missing mark falls back to the scene's own numbers.
export function resolveScenes(scenes = SCENES) {
  return scenes.map((scene) => {
    const marks = clipMarks(scene.id)
    const at = (name) => (marks[name] === undefined ? undefined : marks[name] - scene.start)
    let length = scene.length
    if (scene.hold && at(scene.hold[0]) !== undefined) length = Math.max(length, at(scene.hold[0]) + scene.hold[1])
    const time = (value, fallback) => {
      if (typeof value === "number") return value
      if (value === "end") return length - CAPTION_END_GAP
      const match = /^@(\w+)([+-][\d.]+)?$/.exec(value)
      const base = match ? at(match[1]) : undefined
      return base === undefined ? fallback : base + Number(match[2] ?? 0)
    }
    const captions = scene.captions.map(([text, from, to, place], index, all) => {
      const share = length / all.length
      return [text, time(from, index * share + 0.4), time(to, (index + 1) * share - CAPTION_END_GAP), place]
    })
    return { ...scene, length: Number(length.toFixed(2)), captions }
  })
}

// Total length once the crossfades overlap.
export function totalLength(scenes = resolveScenes()) {
  return scenes.reduce((sum, scene) => sum + scene.length, 0) - FADE * (scenes.length - 1)
}

// When each scene starts in the final video.
export function sceneStarts(scenes = resolveScenes()) {
  const starts = []
  let at = 0
  for (const scene of scenes) {
    starts.push(at)
    at += scene.length - FADE
  }
  return starts
}
