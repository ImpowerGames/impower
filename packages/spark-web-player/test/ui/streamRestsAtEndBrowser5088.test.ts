// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface ScrollSample {
  top: number;
  height: number;
  client: number;
}

const MOVES = `transition = "layout 1.2s linear"`;

const RISES = `transition = "opacity 1.2s linear, translate 1.2s linear, layout 1.2s linear"
    (@initial) { opacity = 0, translate = "0 12px" }`;

const thread = (minHeight: string, motion: string) => `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  stream.thread.messages #advance=auto #pause=0.6s #stack=bottom #height=240px {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"
  }
  (>> messages) {
    gap = "6px"
  }
  (>> bubble) {
    min_height = "${minHeight}"
    ${motion}
  }
}

scene start
  [[open phone]]
${Array.from({ length: 10 }, (_, i) => `  RAFFLES: message ${i + 1}${i >= 8 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();

const told = (samples: ScrollSample[]) => samples.map(({ top, height, client }, i) => `${i}: ${top}/${height - client}`).join("\n");

describe("in Chromium, a bottom-stacking thread whose entries shrink to make room for its newest (I-5088)", () => {
  test.each([
    ["the older entries move", MOVES],
    ["the older entries move and the newest rises into place", RISES],
  ])("rests at its end once the motion is over when %s", async (_, motion) => {
    const page = await browser.open(thread("10px", motion));
    try {
      await call(page, "follow", "message 9");
      const samples = await call<ScrollSample[]>(page, "ride", "message 10");
      const rest = samples.at(-1)!;
      expect(rest.height, told(samples)).toBeGreaterThan(rest.client + 1);
      expect(rest.top, told(samples)).toBe(rest.height - rest.client);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("rests at its end when a click skips the motion", async () => {
    const page = await browser.open(thread("10px", MOVES));
    try {
      await call(page, "follow", "message 9");
      const { moved, ticks, rest } = await call<{ moved: boolean; ticks: number; rest: ScrollSample }>(page, "skip", "message 10");
      expect(moved).toBe(true);
      expect(ticks).toBeLessThan(20);
      expect(rest.height).toBeGreaterThan(rest.client + 1);
      expect(rest.top).toBe(rest.height - rest.client);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("stays where a reader has scrolled to once the motion is over", async () => {
    const page = await browser.open(thread("30px", MOVES));
    try {
      await call(page, "follow", "message 9");
      const read = await call<ScrollSample>(page, "read", 20);
      const samples = await call<ScrollSample[]>(page, "ride", "message 10");
      const rest = samples.at(-1)!;
      expect(read.top).toBe(20);
      expect(rest.height, told(samples)).toBeGreaterThan(read.height);
      expect(rest.top, told(samples)).toBe(20);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("stays where a reader scrolls to while the entries move", async () => {
    const page = await browser.open(thread("30px", MOVES));
    try {
      await call(page, "follow", "message 9");
      const { moved, read, rest } = await call<{ moved: boolean; read: ScrollSample; rest: ScrollSample }>(page, "readWhileMoving", "message 10", 20);
      expect(moved).toBe(true);
      expect(read.top).toBe(20);
      expect(rest.height - rest.client).toBeGreaterThan(40);
      expect(rest.top).toBe(20);
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
