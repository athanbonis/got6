import { expect, test } from "vitest"
import { PAUSE_OPTIONS, PAUSE_START, pauseStep, type PauseState } from "../../web/src/pauseDetect.js"
import { draftToSay, finishedSentences, replyToSay } from "../../web/src/talkSpeech.js"
import { addTurn, KEPT_TURNS, parseTimes, percentile, timesSummary, turnTimes, type TalkTurnTimes } from "../../web/src/talkTimes.js"
import { sentenceFeed } from "../../web/src/sentenceFeed.js"
import { appendTranscript } from "../../web/src/voiceInsert.js"

// Readings every 50 ms; returns the time of the first pause, or null.
function pauseAt(levels: readonly number[]): number | null {
  let state: PauseState = PAUSE_START
  for (const [index, level] of levels.entries()) {
    const step = pauseStep(state, level, index * 50)
    state = step.state
    if (step.paused) return index * 50
  }
  return null
}
const repeat = (level: number, ms: number): number[] => Array.from({ length: ms / 50 }, () => level)
// Within one reading of the expected time.
const near = (found: number | null, expected: number): void => {
  expect(found).not.toBeNull()
  expect(Math.abs((found ?? 0) - expected)).toBeLessThanOrEqual(50)
}

test("pause: speech then about a second of quiet ends the turn; quiet alone, or a cough, never does", () => {
  const room = repeat(0.003, 1000)
  near(pauseAt([...room, ...repeat(0.08, 1500), ...repeat(0.004, 2000)]), 1000 + 1500 + PAUSE_OPTIONS.silenceMs)
  expect(pauseAt(repeat(0.003, 5000))).toBeNull()
  // A 150 ms cough, then quiet.
  expect(pauseAt([...room, ...repeat(0.2, 150), ...repeat(0.003, 3000)])).toBeNull()
  // Short gaps between words do not end it.
  const words = [...repeat(0.1, 400), ...repeat(0.004, 400), ...repeat(0.1, 400), ...repeat(0.004, 400), ...repeat(0.1, 400)]
  near(pauseAt([...room, ...words, ...repeat(0.004, 2000)]), 1000 + words.length * 50 + PAUSE_OPTIONS.silenceMs)
  // Speaking from the very first reading still counts.
  near(pauseAt([...repeat(0.1, 2000), ...repeat(0.004, 2000)]), 2000 + PAUSE_OPTIONS.silenceMs)
  // Ten seconds of steady speech is not mistaken for the room.
  near(pauseAt([...room, ...repeat(0.1, 10_000), ...repeat(0.004, 2000)]), 11_000 + PAUSE_OPTIONS.silenceMs)
})

test("pause: a noisy room raises the bar, and a very long turn ends by itself", () => {
  // A fan at 0.02 is above the floor but is not speech.
  expect(pauseAt(repeat(0.02, 5000))).toBeNull()
  near(pauseAt([...repeat(0.02, 2000), ...repeat(0.15, 1000), ...repeat(0.02, 2000)]), 2000 + 1000 + PAUSE_OPTIONS.silenceMs)
  const long = pauseAt(repeat(0.1, PAUSE_OPTIONS.maxMs + 2000))
  expect(long).not.toBeNull()
  expect(long ?? 0).toBeLessThanOrEqual(PAUSE_OPTIONS.maxMs + PAUSE_OPTIONS.minSpeechMs)
  // Junk readings count as quiet.
  expect(pauseStep(PAUSE_START, Number.NaN, 0).paused).toBe(false)
})

test("speech: finished sentences of a draft are said once, in order, then the rest of the reply", () => {
  expect(finishedSentences("Sure.")).toEqual([])
  expect(finishedSentences("Sure. I")).toEqual(["Sure."])
  const said = draftToSay("Sure. Two bugs are open", [])
  expect(said).toEqual(["Sure."])
  expect(draftToSay("Sure. Two bugs are open. One", said)).toEqual(["Two bugs are open."])
  expect(draftToSay("Sure. Two bugs are open. One", ["Sure.", "Two bugs are open."])).toEqual([])
  expect(replyToSay("Sure. Two bugs are open. One needs you.", ["Sure.", "Two bugs are open."])).toEqual(["One needs you."])
  // Code and links are not read; the reply's markdown becomes plain speech.
  expect(replyToSay("Done. See `pnpm test` and [the PR](https://x.test/1).", [])).toEqual(["Done.", "See P N P M test and the P R."])
})

test("speech: a new message in the same turn (after a tool call) waits for the stored reply, then all of it is said", () => {
  const said = draftToSay("Let me check. ", [])
  expect(said).toEqual([])
  const leadIn = draftToSay("Let me check. Hm", [])
  expect(leadIn).toEqual(["Let me check."])
  // The draft starts over with the answer: nothing more from drafts.
  expect(draftToSay("Two bugs are open. One", leadIn)).toEqual([])
  expect(replyToSay("Two bugs are open. One needs you.", leadIn)).toEqual(["Two bugs are open.", "One needs you."])
})

test("times: split per turn, the last 10 kept, median and p90", () => {
  expect(turnTimes({ pause: 1000, transcribed: 1600, firstSentence: 4100, audio: 4300, early: true })).toEqual({ transcribeMs: 600, leadMs: 2500, voiceMs: 200, totalMs: 3300, early: true })
  const turn = (totalMs: number): TalkTurnTimes => ({ transcribeMs: 500, leadMs: totalMs - 700, voiceMs: 200, totalMs, early: totalMs < 3000 })
  let turns: TalkTurnTimes[] = []
  for (let index = 1; index <= 12; index++) turns = addTurn(turns, turn(index * 1000))
  expect(turns).toHaveLength(KEPT_TURNS)
  expect(turns[0].totalMs).toBe(3000)
  expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3)
  expect(percentile([5, 1, 3, 2, 4, 6, 7, 8, 9, 10], 0.9)).toBe(9)
  expect(timesSummary(turns)).toMatchObject({ count: 10, early: 0, median: { totalMs: 7000, transcribeMs: 500, voiceMs: 200 }, p90: { totalMs: 11000 } })
  expect(timesSummary([])).toBeNull()
  expect(parseTimes(JSON.stringify([...turns, { bad: 1 }, null]))).toEqual(turns)
  expect(parseTimes("not json")).toEqual([])
})

test("feed: sentences come in order, as they are pushed, and the reader ends when the feed does", async () => {
  const feed = sentenceFeed()
  expect(feed.take()).toBeUndefined()
  const first = feed.next()
  feed.push(["One.", "Two."])
  expect(await first).toBe("One.")
  expect(feed.take()).toBe("Two.")
  feed.unshift(["Again."])
  expect(await feed.next()).toBe("Again.")
  const waiting = feed.next()
  feed.end()
  expect(await waiting).toBeNull()
  feed.push(["Late."])
  expect(feed.take()).toBeNull()
  expect(feed.done()).toBe(true)
  expect(sentenceFeed(["A."], true).done()).toBe(false)
})

test("unsent talk words go after what is in the box, never in place of it", () => {
  expect(appendTranscript("", "fix the login")).toBe("fix the login")
  expect(appendTranscript("Also check", "fix the login")).toBe("Also check fix the login")
  expect(appendTranscript("Also check ", " fix it ")).toBe("Also check fix it")
  expect(appendTranscript("x".repeat(30_000), "more")).toHaveLength(30_005)
})
