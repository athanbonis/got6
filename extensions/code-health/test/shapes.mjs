// Got6's panel caps (docs/design/extensions.md), checked here so the extension never relies on Got6 cutting things.
import assert from "node:assert/strict"

export const CHIP_TONES = ["ok", "warn", "bad", "info", "muted"]

export function checkPanel(answer) {
  assert.equal(answer.api, 1)
  assert.ok(answer.groups.length <= 6)
  assert.ok(answer.items.length <= 50)
  const groups = new Set(answer.groups.map((group) => group.id))
  for (const item of answer.items) {
    assert.ok(item.title.length > 0 && item.title.length <= 200)
    assert.ok(groups.has(item.group))
    assert.ok(item.chips.length <= 6)
    for (const chip of item.chips) {
      assert.ok(chip.text.length <= 40, chip.text)
      assert.ok(chip.label === undefined || chip.label.length <= 20)
      assert.ok(CHIP_TONES.includes(chip.tone))
    }
    assert.ok(item.lines.length <= 3)
    for (const line of item.lines) assert.ok(line.length <= 200, line)
    if (item.ref !== undefined) assert.ok(item.ref.length <= 40)
    if (item.kind !== undefined) assert.ok(item.kind.length <= 20)
  }
}
