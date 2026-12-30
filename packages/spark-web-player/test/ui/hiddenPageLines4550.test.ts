// @vitest-environment node
import { describe, expect, test } from "vitest";
import { boot, FADES, LONG, onPage, openWordsPage, SOURCE } from "./harness/wordsWaitBrowser";

openWordsPage();

describe("in Chromium, a page that is hidden paints no frame, and a line does not wait for one (I-4550)", () => {
  const LINE = SOURCE({ line: FADES + LONG });

  test.each([200, 500])("a line that comes %i ms after the page was hidden is applied and answered at once", async (ms) => {
    await onPage(async (page) => {
      await boot(page, LINE);
      expect(await page.evaluate((ms) => (window as any).wordsProbe.answersWhileHidden(ms), ms)).toBe(true);
    });
  }, 120_000);

  test.each([
    ["a line that waits for a frame is applied and answered when the page hides", false, { seen: false, hidden: true, resumed: true }],
    ["a line that waits while the game is paused stays off the hidden page until the game goes on", true, { seen: false, hidden: false, resumed: true }],
  ])("%s", async (_, paused, answers) => {
    await onPage(async (page) => {
      await boot(page, LINE, 40);
      expect(await page.evaluate((paused) => (window as any).wordsProbe.answersOnceHidden(paused), paused)).toEqual(answers);
    });
  }, 120_000);
});
