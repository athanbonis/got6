import { describe, expect, it } from "vitest"
import { pathIconShape, pathLabel } from "../../web/src/pathLabel.js"

describe("pathLabel", () => {
  it("shows the file name with an icon by type", () => {
    expect(pathLabel("/home/a/Got6/spaces/lead-desk/visuals-research/index.html")).toEqual({ name: "index.html", icon: "page" })
    expect(pathLabel("/x/report.md")).toEqual({ name: "report.md", icon: "md" })
    expect(pathLabel("/x/shot.PNG")).toEqual({ name: "shot.PNG", icon: "image" })
    expect(pathLabel("/x/cut-02.mp4")).toEqual({ name: "cut-02.mp4", icon: "video" })
    expect(pathLabel("/x/data.json")).toEqual({ name: "data.json", icon: "other" })
  })
  it("ends a folder's name with a slash", () => {
    expect(pathLabel("/x/final/")).toEqual({ name: "final/", icon: "folder" })
    expect(pathLabel("/x/final//")).toEqual({ name: "final/", icon: "folder" })
    expect(pathLabel("/x/final")).toEqual({ name: "final/", icon: "folder" })
  })
  it("handles Windows paths", () => {
    expect(pathLabel("C:\\Users\\me\\docs\\a.html")).toEqual({ name: "a.html", icon: "page" })
    expect(pathLabel("C:\\Users\\me\\docs\\")).toEqual({ name: "docs/", icon: "folder" })
  })
  it("has a shape for every icon", () => {
    for (const icon of ["page", "md", "image", "video", "folder", "other"] as const) expect(pathIconShape(icon)).not.toBe("")
  })
})
