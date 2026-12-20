// 16x16 line paths for message action and menu icons.
export type ActionIconName =
  | "reply"
  | "details"
  | "messages"
  | "links"
  | "mention"
  | "rename"
  | "end"
  | "switchModel"
  | "delegate"
  | "avatar"
  | "emoji"
  | "folder"
  | "folderPlus"
  | "moveUp"
  | "moveDown"
  | "space"
  | "newAgent"
  | "close"
  | "trash"
  | "copy"
  | "selectText"
  | "check"
  | "thumbsUp"
  | "code"
  | "keyboard"
  | "markUnread"
  | "steps"
  | "command"
  | "fileRead"
  | "search"
  | "web"
  | "shield"
  | "alert"
  | "changes"
  | "screen"
  | "pause"
  | "resume"
  | "speak"
  | "stopSpeaking"
  | "sliders"

const FOLDER = "M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z"

export const ACTION_ICON_PATHS: Record<ActionIconName, string> = {
  reply: "M6 4 2 8l4 4M2.5 8H10a4 4 0 0 1 4 4",
  details: "M8 7.5v4M8 5v.01M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z",
  messages: "M2.5 3.5h11v7.5h-6L4.5 13.5V11h-2Z",
  links: "M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1",
  mention: "M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0v1a2 2 0 0 0 4 0V8a6.5 6.5 0 1 0-2.6 5.2",
  rename: "M10.5 2.5l3 3L6 13H3v-3ZM9 4l3 3",
  end: "M5 3.5h6A1.5 1.5 0 0 1 12.5 5v6a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 11V5A1.5 1.5 0 0 1 5 3.5Z",
  switchModel: "M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13",
  delegate: "M8 2.5V7M4 13.5V10a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v3.5",
  avatar: "M8 8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3 14a5 5 0 0 1 10 0",
  emoji: "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0ZM5.5 9.5a3 3 0 0 0 5 0M6 6.5v.01M10 6.5v.01",
  folder: FOLDER,
  folderPlus: `${FOLDER}M8 7v4M6 9h4`,
  moveUp: "M8 13V3M4 7l4-4 4 4",
  moveDown: "M8 3v10M4 9l4 4 4-4",
  space: "M3 6h10M3 10h10M6.5 2.5l-1 11M10.5 2.5l-1 11",
  newAgent: "M6.5 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM2 13.5a4.5 4.5 0 0 1 9 0M12.5 5.5v4M10.5 7.5h4",
  close: "M4 4l8 8M12 4l-8 8",
  trash: "M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6M6.5 7v4.5M9.5 7v4.5",
  // A text cursor between two lines of text.
  selectText: "M8 2.5v11M6.5 2.5h3M6.5 13.5h3M2 5.5h3.5M2 10.5h3.5M10.5 5.5H14M10.5 10.5H14",
  copy: "M5.5 5.5V3a1 1 0 0 1 1-1H13a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-2.5M3 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1Z",
  check: "M3 8.5l3 3 7-7",
  thumbsUp: "M5 7v6.5H2.5V7ZM5 7l2.5-4.5a1.5 1.5 0 0 1 2 1.5L9 6.5h3.5a1.5 1.5 0 0 1 1.5 1.8l-.9 4a1.5 1.5 0 0 1-1.5 1.2H5",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3l-2 10",
  keyboard: "M2 4.5h12v7H2ZM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6",
  markUnread: "M9.5 4H2.5v8.5h11V8M2.5 4.5 8 8.5l2-1.5M13 4.5v.01",
  steps: "M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01",
  command: "M2.5 3.5h11v9h-11ZM4.5 6.5l2 1.5-2 1.5M8 10h3",
  fileRead: "M4 2h5l3 3v9H4ZM9 2v3h3M6 8h4M6 10.5h4",
  search: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.5 10.5 14 14",
  web: "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0ZM2 8h12M8 2c1.8 1.7 2.5 3.7 2.5 6S9.8 12.3 8 14M8 2C6.2 3.7 5.5 5.7 5.5 8s.7 4.3 2.5 6",
  shield: "M8 2l5 2v4c0 3-2.2 5.2-5 6-2.8-.8-5-3-5-6V4ZM6 8l1.5 1.5L10.5 6.5",
  alert: "M8 2.5 14 13H2ZM8 6.5v3M8 11.2v.01",
  changes: "M8 2.5v6M5 5.5h6M5 12.5h6",
  screen: "M2.5 3.5h11v7.5h-11ZM6 13.5h4M8 11v2.5M4.5 6l1.5 1.5L4.5 9",
  pause: "M6 4v8M10 4v8",
  resume: "M5.5 3.5v9l7-4.5Z",
  speak: "M2.5 6h2.5L8.5 3v10L5 10H2.5ZM11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.5a6.3 6.3 0 0 1 0 9",
  stopSpeaking: "M4.5 4.5h7v7h-7Z",
  sliders: "M2.5 4.5h11M2.5 8h11M2.5 11.5h11M5.5 3v3M10.5 6.5v3M7 10v3",
}
