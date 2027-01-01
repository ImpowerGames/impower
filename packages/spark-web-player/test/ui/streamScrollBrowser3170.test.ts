// @vitest-environment node
import type { Page } from "playwright";
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface ScrollEntry {
  text: string;
  top: number;
  bottom: number;
  visibility: string;
  reserved: boolean;
}

interface ScrollSample {
  shown: string;
  top: number;
  height: number;
  client: number;
  atEnd: boolean;
  entries: ScrollEntry[];
}

interface StreamEntry {
  scrollTop: number;
  top: number | null;
  visibility: string | null;
  reserved: number;
}

const message = (n: number) => `message ${n}`;

const lines = (from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => `  RAFFLES: ${message(from + i)}${from + i === to ? " >" : ""}`,
  ).join("\n");

const stream = (settings: string) => `stream.messages ${settings} {
      template.bubble #kind=dialogue { text }
    }`;

const thread = ({
  smooth = false,
  wrapped = false,
  ordered = false,
  shared = false,
  heading = "" as "" | "sticky" | "relative",
  stickyEntries = false,
  carry = 0,
  footer = false,
  height = 240,
  headingHeight = 32,
  shortCarried = false,
  still = false,
  stack = "bottom" as "bottom" | "top",
  runs = [6, 10, 13],
} = {}) => {
  const settings = `#advance=auto #pause=0.6s${carry ? ` #replace=run #carry=${carry}` : ""}${stack === "bottom" ? " #stack=bottom" : ""}`;
  return `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
${
  wrapped || shared || heading || footer
    ? `  thread #height=${height}px {${heading ? `\n    chat_title "Chat"` : ""}
    ${stream(settings)}${shared ? `\n    ${stream(settings)}` : ""}${footer ? `\n    notes "Read receipts"` : ""}
  }`
    : `  stream.thread.messages ${settings} #height=${height}px {
    template.bubble #kind=dialogue { text }
  }`
}
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"${smooth ? '\n  scroll_behavior = "smooth"' : ""}
  }
  (>> chat_title) {
    position = "${heading || "sticky"}"
    top = 0
    height = "${headingHeight}px"
    flex_shrink = 0
    background_color = "#202020"
  }
  (>> notes) {
    position = "relative"
    height = "300px"
    flex_shrink = 0
  }
  (>> messages) {
    gap = "6px"
  }
  (>> bubble) {
    min_height = "50px"${
      still
        ? ""
        : `
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    transition_timing_function = "linear"
    (@initial) { opacity = 0, translate = "0 12px" }`
    }${ordered ? "\n  (@nth_child(1)) { order = 1 }" : ""}${stickyEntries ? '\n  position = "sticky"\n  top = "-1000px"' : ""}${shortCarried ? '\n  (@carried) { min_height = "20px", height = "20px" }' : ""}
  }
}

scene start
  [[open phone]]
${runs.map((to, i) => lines(i === 0 ? 1 : runs[i - 1]! + 1, to)).join("\n")}
end
`;
};

const browser = streamStackBrowser();

const open = (
  options: Parameters<typeof thread>[0] = {},
  frame?: string,
  hasTouch = false,
) => browser.open(thread(options), frame, hasTouch);

const follow = (page: Page, n: number) => call<ScrollSample[]>(page, "follow", message(n));

const entry = (sample: ScrollSample, n: number) => sample.entries.find((e) => e.text === message(n))!;

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const expectRead = (sample: StreamEntry, expected: number, label: string) => {
  expect(sample.visibility, `${label}: the entry is on the page and shown`).toBe("visible");
  expect(sample.top, `${label}: the entry has a place`).not.toBeNull();
  near(sample.top!, expected, label);
};

const expectHeldThroughRun = async (page: Page, n: number, at: number, label: string) => {
  await call(page, "click");
  const reserved = await call<StreamEntry>(page, "streamEntry", 0, message(n));
  expect(reserved.reserved, "the run has reserved its room").toBeGreaterThan(0);
  expectRead(reserved, at, `${label} when the run starts`);
  for (let i = 0; i < 1500; i += 1) {
    await call(page, "tick", 20);
    const sample = await call<StreamEntry>(page, "streamEntry", 0, message(n));
    expectRead(sample, at, `${label} while the run's lines land`);
    if (sample.reserved === 0) {
      break;
    }
  }
  await call(page, "finish");
  expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(n)), at, `${label} once the run settles`);
};

const expectAtEnd = (sample: ScrollSample, n: number) => {
  expect(sample.atEnd, `the stream is at its end once ${message(n)} lands`).toBe(true);
  const newest = entry(sample, n);
  expect(newest.visibility).toBe("visible");
  near(newest.bottom, sample.client, `${message(n)} at the bottom of the box`);
};

const expectLandsAtEnd = (samples: ScrollSample[], n: number) => {
  const settled = samples.at(-1)!;
  expectAtEnd(settled, n);
  for (const landing of samples.slice(-2)) {
    near(landing.top, settled.top, `the scroll goes to its end once, with ${message(n)}`);
    expect(entry(landing, n).visibility).toBe("visible");
  }
};

const SCROLLERS = [
  { name: "the stream itself", wrapped: false },
  { name: "the element around the stream", wrapped: true },
];

describe("in Chromium, a bottom-stacking stream taller than its box (I-3170)", () => {
  test("scrolls up to an offset of 0 with its first entry's top edge inside the box", async () => {
    const page = await open();
    try {
      const landed = (await follow(page, 6)).at(-1)!;
      expect(landed.height).toBeGreaterThan(landed.client);
      const top = await call<ScrollSample>(page, "read", 0);
      expect(top.top).toBe(0);
      const first = entry(top, 1);
      expect(first.top).toBeGreaterThanOrEqual(-0.5);
      expect(first.top).toBeLessThan(top.client);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  describe.each(SCROLLERS)("when $name scrolls", ({ wrapped }) => {
    test("is at its end after each line of a run lands, in a thread without `#replace` with an earlier run on screen", async () => {
      const page = await open({ wrapped });
      try {
        for (const n of [2, 3, 4, 5, 6]) {
          expectLandsAtEnd(await follow(page, n), n);
        }
        await call(page, "click");
        for (const n of [7, 8, 9, 10]) {
          const samples = await follow(page, n);
          expect(entry(samples.at(-1)!, 1).visibility).toBe("visible");
          expectLandsAtEnd(samples, n);
        }
      } finally {
        await page.context().close();
      }
    }, 180_000);

    test("keeps a reader who has scrolled up on the entry they are reading while a run starts and its lines land, and follows again once they scroll to the bottom", async () => {
      const page = await open({ wrapped });
      try {
        await follow(page, 6);
        const reading = await call<ScrollSample>(page, "read", 0);
        expect(reading.atEnd).toBe(false);
        const read = entry(reading, 1).top;
        near(read, 0, "the reader reads the first entry at the top of the box");
        await call(page, "click");
        const reserved = await call<ScrollSample>(page, "scrolled");
        expect(reserved.entries.some((e) => e.reserved), "the run has reserved its room").toBe(true);
        near(entry(reserved, 1).top, read, "the read entry when the run starts");
        for (const n of [7, 8, 9, 10]) {
          for (const sample of await follow(page, n)) {
            near(entry(sample, 1).top, read, `the read entry while ${message(n)} lands`);
            expect(sample.atEnd).toBe(false);
          }
        }
        const bottom = await call<ScrollSample>(page, "read", 100_000);
        expect(bottom.atEnd).toBe(true);
        await call(page, "click");
        for (const n of [11, 12, 13]) {
          const samples = await follow(page, n);
          expectAtEnd(samples.at(-1)!, n);
        }
      } finally {
        await page.context().close();
      }
    }, 180_000);
  });

  test("keeps a reader on the entry at the top of the box when an `order` moves the first entry below the others", async () => {
    const page = await open({ ordered: true });
    try {
      await follow(page, 6);
      const reading = await call<ScrollSample>(page, "read", 0);
      expect(reading.atEnd).toBe(false);
      near(entry(reading, 2).top, 0, "message 2 at the top of the box");
      expect(entry(reading, 1).top, "message 1 is below the box").toBeGreaterThan(reading.client);
      await call(page, "click");
      const reserved = await call<ScrollSample>(page, "scrolled");
      expect(reserved.entries.some((e) => e.reserved), "the run has reserved its room").toBe(true);
      near(entry(reserved, 2).top, 0, "message 2 when the run starts");
      for (const n of [7, 8, 9, 10]) {
        for (const sample of await follow(page, n)) {
          near(entry(sample, 2).top, 0, `message 2 while ${message(n)} lands`);
        }
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps a reader on an entry of the second of two bottom-stacking streams that share one scroller", async () => {
    const page = await open({ shared: true });
    try {
      await follow(page, 6);
      const landed = await call<StreamEntry>(page, "streamEntry", 1, message(1));
      expect(landed.top, "the second stream's message 1 has a place").not.toBeNull();
      await call(page, "read", landed.scrollTop + landed.top!);
      expectRead(await call<StreamEntry>(page, "streamEntry", 1, message(1)), 0, "the second stream's message 1 at the top of the box");
      const above = await call<StreamEntry>(page, "streamEntry", 0, message(6));
      expect(above.top, "the first stream's message 6 has a place").not.toBeNull();
      expect(above.top!, "the first stream is above the box").toBeLessThan(0);
      await call(page, "click");
      const reserved = await call<StreamEntry>(page, "streamEntry", 1, message(1));
      expect(reserved.reserved, "the run has reserved its room").toBeGreaterThan(0);
      expectRead(reserved, 0, "the second stream's message 1 when the run starts");
      for (let i = 0; i < 1500; i += 1) {
        await call(page, "tick", 20);
        const sample = await call<StreamEntry>(page, "streamEntry", 1, message(1));
        expectRead(sample, 0, "the second stream's message 1 while the run's lines land");
        if (sample.reserved === 0) {
          break;
        }
      }
      await call(page, "finish");
      expectRead(await call<StreamEntry>(page, "streamEntry", 1, message(1)), 0, "the second stream's message 1 once the run settles");
      expect((await call<StreamEntry>(page, "streamEntry", 1, message(10))).visibility).toBe("visible");
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test.each(["sticky", "relative"] as const)(
    "keeps a reader on the entry under a %s heading in the scroller, not on the heading",
    async (heading) => {
      const page = await open({ heading });
      try {
        await follow(page, 6);
        await call(page, "read", 0);
        expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(1)), 32, "message 1 just under the heading");
        await expectHeldThroughRun(page, 1, 32, "message 1");
      } finally {
        await page.context().close();
      }
    },
    180_000,
  );

  test("keeps a reader on an entry whose own style makes it sticky while it still moves with the content", async () => {
    const page = await open({ stickyEntries: true });
    try {
      await follow(page, 6);
      await call(page, "read", 0);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(1)), 0, "message 1 at the top of the box");
      await expectHeldThroughRun(page, 1, 0, "message 1");
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("does not track content outside the stream when no entry of the stream is in view", async () => {
    const page = await open({ footer: true });
    try {
      await follow(page, 6);
      const placed = await call<{ scrollTop: number; top: number | null }>(page, "box", ".notes");
      expect(placed.top, "the notes have a place").not.toBeNull();
      await call(page, "read", placed.scrollTop + placed.top!);
      const reading = await call<{ scrollTop: number; atEnd: boolean; top: number | null }>(page, "box", ".notes");
      near(reading.top!, 0, "the notes at the top of the box");
      expect(reading.atEnd, "the reader is above the end").toBe(false);
      const last = await call<StreamEntry>(page, "streamEntry", 0, message(6));
      expect(last.top!, "no entry of the stream is in view").toBeLessThan(0);
      await call(page, "click");
      const moved = await call<{ scrollTop: number; top: number | null }>(page, "box", ".notes");
      expect((await call<StreamEntry>(page, "streamEntry", 0, message(1))).reserved, "the run has reserved its room").toBeGreaterThan(0);
      near(moved.scrollTop, reading.scrollTop, "the scroll position is left alone");
      expect(moved.top!, "the run's room pushed the notes down").toBeGreaterThan(100);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps a reader's place, and does not follow the end, after a clear clamps the scroll position", async () => {
    const page = await open({ height: 140, carry: 4, shortCarried: true, still: true, runs: [6, 10, 11, 15] });
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const eighth = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expect(eighth.top, "message 8 has a place").not.toBeNull();
      await call(page, "read", eighth.scrollTop + eighth.top!);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(8)), 0, "message 8 at the top of the box");
      await call(page, "click");
      await follow(page, 11);
      const after = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expect(after.visibility, "message 8 survived the clear").toBe("visible");
      expect(after.top!, "message 8 is still in the box").toBeGreaterThanOrEqual(-0.5);
      await call(page, "click");
      for (let i = 0; i < 1500; i += 1) {
        await call(page, "tick", 20);
        const sample = await call<StreamEntry>(page, "streamEntry", 0, message(8));
        expect(sample.visibility, "message 8 is shown while the next run lands").toBe("visible");
        expect(sample.top!, "message 8 stays in the box while the next run lands").toBeGreaterThanOrEqual(-0.5);
        expect(sample.top!, "message 8 stays in the box while the next run lands").toBeLessThan(140);
        if (sample.reserved === 0) {
          break;
        }
      }
      await call(page, "finish");
      const settled = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expect(settled.top!, "message 8 is in the box once the run settles").toBeGreaterThanOrEqual(-0.5);
      expect(settled.top!, "message 8 is in the box once the run settles").toBeLessThan(140);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("follows the end again when a reader a clamp left at the end wheels down", async () => {
    const page = await open({ height: 140, carry: 4, shortCarried: true, still: true, runs: [6, 10, 11, 15] });
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const eighth = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expect(eighth.top, "message 8 has a place").not.toBeNull();
      await call(page, "read", eighth.scrollTop + eighth.top!);
      await call(page, "click");
      await follow(page, 11);
      const clamped = await call<{ scrollTop: number; atEnd: boolean; top: number | null }>(page, "box", ".messages");
      expect(clamped.atEnd, "the one-line run's clear left the scroller at its end").toBe(true);
      const wheeled = await call<ScrollSample>(page, "wheel", 100);
      expect(wheeled.top, "a wheel at the end cannot move the scroller").toBe(clamped.scrollTop);
      await call(page, "click");
      for (const n of [12, 13, 14, 15]) {
        const samples = await follow(page, n);
        expectAtEnd(samples.at(-1)!, n);
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps the visible entries in place when the entry at the top of the view stops being laid out", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const fifth = await call<StreamEntry>(page, "streamEntry", 0, message(5));
      expect(fifth.top, "message 5 has a place").not.toBeNull();
      await call(page, "read", fifth.scrollTop + fifth.top!);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(5)), 0, "message 5 at the top of the box");
      const sixth = await call<StreamEntry>(page, "streamEntry", 0, message(6));
      expect(sixth.visibility, "message 6 is shown").toBe("visible");
      const at = sixth.top!;
      await call(page, "hide", 0, message(5));
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(6)), at, "message 6 once message 5 is no longer laid out");
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("leaves a top-filling stream where the reader left it when they wheel down at an end the box reached by resizing", async () => {
    const page = await open({ stack: "top" });
    try {
      await follow(page, 6);
      const end = await call<ScrollSample>(page, "scrolled");
      expect(end.atEnd, "the top-filling stream follows its end").toBe(true);
      const reading = await call<ScrollSample>(page, "read", end.top - 60);
      expect(reading.atEnd, "the reader is above the end").toBe(false);
      const resized = await call<ScrollSample>(page, "resize", reading.client + 60);
      expect(resized.top, "the resize leaves the scroll position alone").toBe(reading.top);
      expect(resized.atEnd, "the taller box now ends where the reader is").toBe(true);
      await call(page, "wheel", 100);
      await call(page, "click");
      const landed = (await follow(page, 7)).at(-1)!;
      expect(landed.top, "the next line leaves the reader where they were").toBe(reading.top);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps a rereading reader's place when a resize clamps the scroll position to the end", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const end = await call<ScrollSample>(page, "scrolled");
      const reading = await call<ScrollSample>(page, "read", end.top - 20);
      expect(reading.atEnd, "the reader is above the end").toBe(false);
      await call(page, "quiet", 400);
      const clamped = await call<ScrollSample>(page, "resize", reading.client + 100);
      expect(clamped.atEnd, "the taller box clamps the scroll position to the end").toBe(true);
      expect(entry(clamped, 8).visibility, "message 8 is in view").toBe("visible");
      await call(page, "click");
      for (let i = 0; i < 1500; i += 1) {
        await call(page, "tick", 20);
        const sample = await call<StreamEntry>(page, "streamEntry", 0, message(8));
        expect(sample.visibility, "message 8 is shown while the next run lands").toBe("visible");
        expect(sample.top!, "message 8 stays in the box while the next run lands").toBeGreaterThanOrEqual(-0.5);
        expect(sample.top!, "message 8 stays in the box while the next run lands").toBeLessThan(clamped.client);
        if (sample.reserved === 0) {
          break;
        }
      }
      await call(page, "finish");
      const settled = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expectRead(settled, entry(reading, 8).top, "message 8 back where the reader left it once the run settles");
      expect((await call<ScrollSample>(page, "scrolled")).atEnd, "the stream did not start following").toBe(false);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("lets a reader leave the end with the wheel even when a beat holds the place before the scroll event arrives", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      const end = await call<ScrollSample>(page, "scrolled");
      expect(end.atEnd, "the stream follows its end").toBe(true);
      const { held, settled } = await call<{ held: number; settled: ScrollSample }>(page, "wheelThenHold", -80);
      expect(held, "the hold leaves the reader's upward scroll in place").toBe(end.top - 80);
      expect(settled.top, "the reader stays 80 px above the end").toBe(end.top - 80);
      expect(settled.atEnd).toBe(false);
      await call(page, "click");
      const landed = (await follow(page, 7)).at(-1)!;
      expect(landed.atEnd, "the next run does not pull the reader back to the end").toBe(false);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps the reader's place when a script scrolls the thread, and follows again once the reader scrolls to the end", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      await call(page, "read", 0);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(1)), 0, "message 1 at the top of the box");
      await call(page, "quiet", 400);
      const scripted = await call<ScrollSample>(page, "hostScroll", 100_000);
      expect(scripted.atEnd, "the script scrolled the thread to its end").toBe(true);
      await call(page, "click");
      const landed = (await follow(page, 7)).at(-1)!;
      expect(landed.atEnd, "a scroll the reader did not make does not resume following").toBe(false);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(1)), 0, "message 1 back where the reader left it");
      await follow(page, 10);
      const bottom = await call<ScrollSample>(page, "read", 100_000);
      expect(bottom.atEnd).toBe(true);
      await call(page, "click");
      for (const n of [11, 12, 13]) {
        const samples = await follow(page, n);
        expectAtEnd(samples.at(-1)!, n);
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("listens on the document for a scrollbar press's release only while the press is held", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      expect(await call<number>(page, "documentReleases"), "no release listener before a press").toBe(0);
      expect(await call<number>(page, "pressScrollbar"), "a press beside the content listens for its release").toBe(2);
      expect(await call<number>(page, "releasePress"), "the release stops listening").toBe(0);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test.each([15, -15])(
    "keeps following when a wheel of %d at the end that does not move the thread comes just before room is reserved",
    async (deltaY) => {
      const page = await open();
      try {
        const end = (await follow(page, 6)).at(-1)!;
        expect(end.atEnd).toBe(true);
        const { before, settled } = await call<{ before: number; settled: ScrollSample }>(
          page,
          "wheelThenReserve",
          deltaY,
          200,
        );
        expect(before, "the wheel came at the end").toBe(end.top);
        expect(settled.atEnd, "the thread still follows its end").toBe(true);
        expect(settled.top, "the thread moved to the new end").toBeGreaterThan(end.top);
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test("keeps a reader's newest place when a wheel moves the thread before its scroll event and a beat holds the place", async () => {
    const page = await open();
    try {
      const end = (await follow(page, 6)).at(-1)!;
      const reading = await call<ScrollSample>(page, "read", end.top - 40);
      expect(reading.atEnd).toBe(false);
      expect(reading.top, "the reader has room to wheel up 30 px").toBeGreaterThan(30);
      const { held, settled } = await call<{ held: number; settled: ScrollSample }>(page, "wheelThenHold", -30);
      expect(held, "the hold leaves the wheel's movement in place").toBe(reading.top - 30);
      expect(settled.top, "the reader stays where the wheel took them").toBe(reading.top - 30);
      const kept = settled.entries.find((e) => e.top >= 0 && e.visibility === "visible")!;
      await expectHeldThroughRun(page, Number(kept.text.split(" ")[1]), kept.top, `${kept.text}`);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps the reader's place when a script scrolls the thread to its end while the reader's wheel is settling", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      const { read, elapsed, settled } = await call<{ read: number; elapsed: number; settled: ScrollSample }>(
        page,
        "readThen",
        0,
        "host",
        100_000,
      );
      expect(read, "the reader wheeled to the top").toBe(0);
      expect(elapsed, "the script scrolled within the reader's settle window").toBeLessThan(200);
      expect(settled.atEnd, "the script scrolled the thread to its end").toBe(true);
      await call(page, "click");
      const landed = (await follow(page, 7)).at(-1)!;
      expect(landed.atEnd, "the script's scroll does not resume following").toBe(false);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(1)), 0, "message 1 back where the reader left it");
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("does not follow the end after a resize clamps a reader's upward wheel to the end while it settles", async () => {
    const page = await open();
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const end = await call<ScrollSample>(page, "scrolled");
      const { read, elapsed, settled } = await call<{ read: number; elapsed: number; settled: ScrollSample }>(
        page,
        "readThen",
        end.top - 20,
        "resize",
        end.client + 100,
      );
      expect(read, "the reader wheeled up 20 px").toBe(end.top - 20);
      expect(elapsed, "the resize came within the reader's settle window").toBeLessThan(200);
      expect(settled.atEnd, "the taller box clamps the scroll position to the end").toBe(true);
      const kept = entry(settled, 8);
      expect(kept.visibility, "message 8 is in view").toBe("visible");
      await expectHeldThroughRun(page, 8, kept.top, "message 8");
      expect((await call<ScrollSample>(page, "scrolled")).atEnd, "the stream did not start following").toBe(false);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("scrolls under a finger dragged down the thread", async () => {
    const page = await open({}, undefined, true);
    try {
      const end = (await follow(page, 6)).at(-1)!;
      const box = (await page.locator("#game-ui .thread").boundingBox())!;
      const point = (y: number) => [{ x: box.x + 35, y: box.y + y, id: 1 }];
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(28) });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(72) });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(125) });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      const after = await call<ScrollSample>(page, "still");
      expect(after.top, "the finger scrolled the thread up").toBeLessThan(end.top - 20);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("keeps the place a finger reaches after pausing while still down", async () => {
    const page = await open({}, undefined, true);
    try {
      const end = (await follow(page, 6)).at(-1)!;
      await page.locator("#game-ui .thread").evaluate((el) => {
        const state = window as unknown as { touchEvents: string[] };
        state.touchEvents = [];
        for (const kind of ["pointercancel", "touchend", "touchcancel"]) {
          el.addEventListener(kind, () => state.touchEvents.push(kind), { passive: true });
        }
      });
      const box = (await page.locator("#game-ui .thread").boundingBox())!;
      const scale = box.height / 240;
      const point = (y: number) => [{ x: box.x + 45 * scale, y: box.y + y * scale, id: 1 }];
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(20) });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(58) });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(78) });
      const first = await call<ScrollSample>(page, "quiet", 350);
      expect(first.top, "the finger moved the thread").toBeLessThan(end.top - 20);
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(108) });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(132) });
      const read = await call<ScrollSample>(page, "quiet", 350);
      const events = await page.evaluate(() => (window as unknown as { touchEvents: string[] }).touchEvents);
      expect(events, "the browser cancelled the pointer stream for the pan").toContain("pointercancel");
      expect(events, "the finger is still down").not.toContain("touchend");
      expect(read.top, "the same finger moved the thread again").toBeLessThan(first.top - 20);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await call(page, "quiet", 350);
      const kept = read.entries.find((e) => e.top >= 0 && e.visibility === "visible")!;
      await expectHeldThroughRun(page, Number(kept.text.split(" ")[1]), kept.top, `${kept.text}`);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("treats an entry below the view of a scaled player as out of view", async () => {
    const page = await open(
      { heading: "relative", headingHeight: 300 },
      "position: relative; width: 640px; height: 480px; transform: scale(0.5); transform-origin: 0 0;",
    );
    try {
      await follow(page, 6);
      await call(page, "read", 0);
      const reading = await call<{ scrollTop: number; atEnd: boolean; top: number | null }>(page, "box", ".chat_title");
      expect(reading.scrollTop).toBe(0);
      near(reading.top!, 0, "the heading at the top of the box");
      expect(
        (await call<StreamEntry>(page, "streamEntry", 0, message(1))).top!,
        "message 1 is below the 120 px the scaled box shows",
      ).toBeGreaterThan(120);
      await call(page, "click");
      for (let i = 0; i < 1500; i += 1) {
        const sample = await call<{ scrollTop: number; top: number | null }>(page, "box", ".chat_title");
        expect(sample.scrollTop, "the scroll position is left alone while the run lands").toBe(0);
        near(sample.top!, 0, "the heading while the run lands");
        if ((await call<StreamEntry>(page, "streamEntry", 0, message(1))).reserved === 0) {
          break;
        }
        await call(page, "tick", 20);
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps a reader's offset inside the box through a clear that shortens the page", async () => {
    const page = await open({ carry: 6 });
    try {
      await follow(page, 6);
      await call(page, "click");
      await follow(page, 10);
      const eighth = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expect(eighth.top, "message 8 has a place").not.toBeNull();
      await call(page, "read", eighth.scrollTop + eighth.top! - 100);
      const reading = await call<StreamEntry>(page, "streamEntry", 0, message(8));
      expectRead(reading, 100, "message 8 at 100 px");
      expect(reading.scrollTop, "the reader is inside the scroll range").toBeGreaterThan(0);
      await expectHeldThroughRun(page, 8, 100, "message 8");
      expect((await call<StreamEntry>(page, "streamEntry", 0, message(1))).top, "the clear removed message 1").toBeNull();
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("keeps a reader on an entry that survives a clear when the clear removes the entry above it, until the run's last line pushes it to the top of the page", async () => {
    const page = await open({ carry: 4 });
    try {
      await follow(page, 6);
      const second = await call<StreamEntry>(page, "streamEntry", 0, message(2));
      expect(second.top, "message 2 has a place").not.toBeNull();
      await call(page, "read", second.scrollTop + second.top!);
      expectRead(await call<StreamEntry>(page, "streamEntry", 0, message(2)), 0, "message 2 at the top of the box");
      const kept = await call<StreamEntry>(page, "streamEntry", 0, message(3));
      expect(kept.visibility, "message 3 is shown").toBe("visible");
      const at = kept.top!;
      expect(at, "message 3 is inside the box").toBeLessThan(240);
      await call(page, "click");
      for (let i = 0; i < 1500; i += 1) {
        const gone = await call<StreamEntry>(page, "streamEntry", 0, message(2));
        const sample = await call<StreamEntry>(page, "streamEntry", 0, message(3));
        if (gone.top === null && sample.reserved === 0) {
          break;
        }
        expectRead(sample, at, "message 3 while the clear removes message 2 and the run's lines land");
        await call(page, "tick", 20);
      }
      expect((await call<StreamEntry>(page, "streamEntry", 0, message(2))).top, "the clear removed message 2").toBeNull();
      let last = at;
      for (let i = 0; i < 200; i += 1) {
        const sample = await call<StreamEntry>(page, "streamEntry", 0, message(3));
        expect(sample.scrollTop, "the scroller is at its top once the run's last line lands").toBe(0);
        expect(sample.visibility, "message 3 is shown while the last line pushes it up").toBe("visible");
        expect(sample.top!, "message 3 never drops below where it was while the last line pushes it up").toBeLessThan(last + 0.6);
        expect(sample.top!, "message 3 stops at the top of the page").toBeGreaterThanOrEqual(-0.5);
        last = sample.top!;
        if (last < 0.6) {
          break;
        }
        await call(page, "tick", 20);
      }
      await call(page, "finish");
      const settled = await call<StreamEntry>(page, "streamEntry", 0, message(3));
      expect(settled.visibility, "message 3 is still shown once the run settles").toBe("visible");
      expect(settled.scrollTop, "the scroller is at its top once the run settles").toBe(0);
      near(settled.top!, 0, "message 3 at the top of the page once the run's last line has landed");
    } finally {
      await page.context().close();
    }
  }, 180_000);

  test("stays at its end in every frame of a run when its style asks for smooth scrolling", async () => {
    const page = await open({ smooth: true });
    try {
      await follow(page, 6);
      await call(page, "click");
      const reserved = await call<ScrollSample>(page, "scrolled");
      expect(reserved.entries.some((e) => e.reserved), "the run has reserved its room").toBe(true);
      for (const n of [7, 8, 9, 10]) {
        const samples = await follow(page, n);
        for (const sample of samples) {
          near(sample.top, reserved.top, `at the end of the run's room in every frame while ${message(n)} lands`);
        }
        expectAtEnd(samples.at(-1)!, n);
      }
    } finally {
      await page.context().close();
    }
  }, 180_000);
});
