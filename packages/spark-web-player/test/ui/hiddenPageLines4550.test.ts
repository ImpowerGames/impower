// @vitest-environment node
import { describe, expect, test } from "vitest";
import { boot, FADES, LONG, onPage, openWordsPage, SOURCE } from "./harness/wordsWaitBrowser";
import type { PausedWhen } from "./harness/wordsWaitPage";

openWordsPage();

describe("in Chromium, a page that is hidden paints no frame, and a line does not wait for one (I-4550)", () => {
  const LINE = SOURCE({ line: FADES + LONG });

  test.each([200, 500])("a line that comes %i ms after the page was hidden is applied and answered at once", async (ms) => {
    await onPage(async (page) => {
      await boot(page, LINE);
      expect(await page.evaluate((ms) => (window as any).wordsProbe.answersWhileHidden(ms), ms)).toBe(true);
    });
  }, 120_000);

  const shownOnceHidden = async (paused: PausedWhen) => {
    let line: unknown;
    await onPage(async (page) => {
      await boot(page, LINE, 40);
      line = await page.evaluate((paused) => (window as any).wordsProbe.shownOnceHidden(paused), paused);
    });
    return line;
  };

  test("a line that waits for a frame is applied and answered when the page hides", async () => {
    expect(await shownOnceHidden("never")).toEqual({ before: false, hidden: true, resumed: true, answered: true });
  }, 120_000);

  test.each<PausedWhen>(["before the line is due", "before the line comes"])(
    "a game paused %s keeps the line off the hidden page until the game goes on",
    async (paused) => {
      expect(await shownOnceHidden(paused)).toEqual({ before: false, hidden: false, resumed: true, answered: true });
    },
    120_000,
  );
});
