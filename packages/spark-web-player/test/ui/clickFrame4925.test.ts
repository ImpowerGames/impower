// @vitest-environment node
import { describe, expect, test } from "vitest";
import { expectShownByClick, type Played } from "./harness/wordsWaitBrowser";

const CLICKED = 12;

const played = (typed: number, clickedAtMs: number): Played => ({
  start: 0,
  told: [],
  seen: Array.from({ length: 24 }, (_, i) => ({
    at: clickedAtMs + (i - CLICKED) * 16.6,
    clicks: i === 0 ? 0 : i < CLICKED ? 1 : 2,
    words: i >= typed ? 57 : 0,
    old: false,
    name: "MIA",
    nameOpacity: 1,
    width: 133.3,
    height: 49.8,
    boxOpacity: 1,
    portraits: [],
  })),
});

describe("the frame that a click sent at 200 ms is measured from (I-4925)", () => {
  test.each([
    ["just before 200 ms", 199.7],
    ["just after 200 ms", 200.3],
  ])("is the one that followed the click, where that frame began %s", (_, at) => {
    expect(() => expectShownByClick(played(CLICKED, at))).not.toThrow();
    expect(() => expectShownByClick(played(CLICKED + 4, at))).not.toThrow();
    expect(() => expectShownByClick(played(CLICKED + 5, at))).toThrow(/expected 5 to be less than or equal to 4/);
    expect(() => expectShownByClick(played(CLICKED - 1, at))).toThrow(/expected 11 to be greater than or equal to 12/);
  });
});
