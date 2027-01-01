// @vitest-environment node
import { chromium, type Browser, type CDPSession, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { filmNumbered, NUMBER_BITS, NUMBER_CELL, NUMBER_TOP, type NumberedSample } from "./harness/numberedFilm";

interface Numbered {
  numbered: NumberedSample[];
}

interface ScreencastFrame {
  data: string;
  sessionId: number;
  metadata: { timestamp?: number };
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const numberPage = (page: Page) =>
  page.evaluate(
    ({ bits, cell, top }) => {
      document.body.style.cssText = "margin: 0; background: #000";
      const area = document.body.appendChild(document.createElement("div"));
      area.style.cssText = "width: 100px; height: 100px; background: #fff";
      const marks = document.body.appendChild(document.createElement("div"));
      marks.style.cssText = `position: fixed; left: 0; top: ${top}px; display: flex`;
      const cells = Array.from({ length: bits }, () => marks.appendChild(document.createElement("i")));
      const numbered = ((window as unknown as Numbered).numbered = [{ opacity: 0, wide: 0 }]);
      const mark = () => {
        const number = numbered.length;
        cells.forEach((each, bit) => {
          each.style.cssText = `width: ${cell}px; height: ${cell}px; background: ${(number >> bit) & 1 ? "#fff" : "#000"}`;
        });
        numbered.push({ opacity: 1, wide: 0 });
        requestAnimationFrame(mark);
      };
      requestAnimationFrame(mark);
    },
    { bits: NUMBER_BITS, cell: NUMBER_CELL, top: NUMBER_TOP },
  );

const withLateFrames = (page: Page, late: number): Page => {
  const lateSession = (cdp: CDPSession) => {
    const waiting: ScreencastFrame[] = [];
    return {
      on: (event: "Page.screencastFrame", receive: (frame: ScreencastFrame) => void) =>
        cdp.on(event, (frame) => {
          cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
          waiting.push(frame);
          if (waiting.length > late) {
            receive({ ...waiting.shift()!, metadata: frame.metadata });
          }
        }),
      send: async (method: "Page.startScreencast" | "Page.stopScreencast" | "Page.screencastFrameAck", params?: never) =>
        method === "Page.screencastFrameAck" ? undefined : cdp.send(method, params),
      detach: () => cdp.detach(),
    };
  };
  return {
    context: () => ({
      newCDPSession: async () => lateSession(await page.context().newCDPSession(page)),
      newPage: () => page.context().newPage(),
    }),
    evaluate: page.evaluate.bind(page),
  } as unknown as Page;
};

test.each([0, 1, 10])("a film of numbered frames reaches the last frame the page drew when the screen hands each one over %i frames late (I-5089)", async (late) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    await numberPage(page);
    const samples = () => page.evaluate(() => (window as unknown as Numbered).numbered);
    let drawn = 0;
    const filming = filmNumbered(
      withLateFrames(page, late),
      { left: 0, top: 0, width: 100, height: 100 },
      async () => {
        await page.waitForFunction(() => (window as unknown as Numbered).numbered.length > 30);
        drawn = (await samples()).length - 1;
      },
      samples,
    );
    await expect(filming).resolves.toBeInstanceOf(Array);
    const film = await filming;
    const numbers = film.map(({ number }) => number);
    expect(numbers.at(-1), numbers.join()).toBeGreaterThanOrEqual(drawn);
    expect(numbers, numbers.join()).toEqual([...numbers].sort((a, b) => a - b));
    expect(film.at(-1)).toMatchObject({ shown: { opacity: 1, wide: 0 }, page: { opacity: 1, wide: 0 } });
  } finally {
    await context.close();
  }
}, 60_000);
