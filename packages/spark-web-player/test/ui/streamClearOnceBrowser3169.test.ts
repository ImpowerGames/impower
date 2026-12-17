// @vitest-environment node
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Entry {
  text: string;
  top: number;
  bottom: number;
  height: number;
  visibility: string;
  opacity: number;
  layoutMoving: boolean;
}

interface Sample {
  shown: string;
  stream: { top: number; bottom: number; height: number };
  entries: Entry[];
}

interface Across {
  frames: Sample[];
  moves: Sample[][];
  settled: Sample;
}

const PHONE = (stack: string) => `define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble { text }
    }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0.6s"
  clear = "run"
  carry = 1
  stack = "${stack}"
}

define style.thread {
  gap = "6px"
}

define style.bubble {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  transition_timing_function = "linear"
  (@initial) { opacity = 0, translate = "0 12px" }
  (@hide) { opacity = 0, transition_duration = "0.22s" }
  (@carried) { padding_bottom = "10px" }
  (@latest) { padding_top = "4px" }
  (@last) { padding_bottom = "3px" }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: still locked
  BUNNY: Anything you can do about it? >
  RAFFLES: maybe
  RAFFLES: could try picking it
end
`;

const CARRIED = "Anything you can do about it?";
const FIRST = "maybe";
const LAST = "could try picking it";

const { open } = streamStackBrowser();

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const entry = (sample: Sample, text: string) => sample.entries.find((e) => e.text === text);

const monotonic = (heights: number[]) => {
  const steps = heights.slice(1).map((height, index) => height - heights[index]!);
  return steps.every((step) => step > -0.6) || steps.every((step) => step < 0.6);
};

describe.each(["bottom", "top"])("in Chromium, a clear in a stream that fits its box with `stack = %s` (I-3169)", (stack) => {
  let page: Page;
  let clear: Across;

  beforeAll(async () => {
    page = await open(PHONE(stack));
    await call<Sample>(page, "until", CARRIED);
    clear = await call<Across>(page, "across", FIRST);
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  const all = () => [...clear.frames, ...clear.moves.flat(), clear.settled];

  test("never makes the box taller than the taller of the two pages", () => {
    const tallest = Math.max(clear.frames[0]!.stream.height, clear.settled.stream.height);
    for (const sample of all()) {
      expect(sample.stream.height, `height while "${sample.shown}" shows`).toBeLessThanOrEqual(tallest + 0.6);
    }
    expect(Math.abs(clear.settled.stream.height - clear.frames[0]!.stream.height)).toBeGreaterThan(0.6);
  });

  test("keeps the leaving page's size while it leaves, with `@carried`, `@latest` and `@last` styles that change size, then moves once to the new page's size", () => {
    const leavingHeight = clear.frames[0]!.stream.height;
    const removed = clear.frames.findIndex((sample) => !entry(sample, "doors locked"));
    expect(removed).toBeGreaterThan(1);
    for (const sample of clear.frames.slice(0, removed)) {
      near(sample.stream.height, leavingHeight, "height while the first page leaves");
    }
    const after = [...clear.frames.slice(removed), clear.settled].map((sample) => sample.stream.height);
    expect(monotonic(after), after.join(", ")).toBe(true);
  });

  test("moves the carried entry by one layout motion across the clear and the first line's arrival", () => {
    const moving = clear.moves.filter((frames) => entry(frames[0]!, CARRIED)?.layoutMoving);
    expect(moving).toHaveLength(1);
  });
});

describe("in Chromium, the carried entry of a bottom-stacking stream across a clear (I-3169)", () => {
  let page: Page;
  let clear: Across;
  let last: Sample;

  beforeAll(async () => {
    page = await open(PHONE("bottom"));
    await call<Sample>(page, "until", CARRIED);
    clear = await call<Across>(page, "across", FIRST);
    last = (await call<{ settled: Sample }>(page, "line", LAST)).settled;
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("goes straight to the place above the first line, whose room is at the bottom", () => {
    const settled = clear.settled;
    const carried = entry(settled, CARRIED)!;
    const first = entry(settled, FIRST)!;
    near(first.bottom, settled.stream.bottom, "the first line at the bottom");
    near(carried.bottom + 6, first.top, "the carried entry just above the first line");
    const [motion] = clear.moves.filter((frames) => entry(frames[0]!, CARRIED)?.layoutMoving);
    near(entry(motion!.at(-1)!, CARRIED)!.top, carried.top, "the carried entry's motion ends at that place");
    const arriving = clear.frames.filter((sample) => (entry(sample, FIRST)?.opacity ?? 0) > 0);
    expect(arriving.length).toBeGreaterThan(0);
    for (const frame of arriving) {
      near(entry(frame, CARRIED)!.top, carried.top, `the carried entry keeps its place while "${FIRST}" arrives`);
    }
  });

  test("is at the top of the page once the run's last line has landed", () => {
    const carried = entry(last, CARRIED)!;
    near(carried.top, last.stream.top, "the carried entry at the top");
    expect(entry(last, LAST)!.top).toBeGreaterThan(entry(last, FIRST)!.top);
    near(entry(last, LAST)!.bottom, last.stream.bottom, "the last line at the bottom");
  });
});

const EXTENDED = `define character.RAFFLES {
  name = "RAFFLES"
}

define character.ADA {
  name = "ADA"
}

layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble { text }
    }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0.6s"
  carry = 1
  stack = "bottom"
}

define style.handset {
  width = "160px"
}

define style.thread {
  gap = "6px"
}

define style.bubble {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  transition_timing_function = "linear"
  (@initial) { opacity = 0, translate = "0 12px" }
  (@hide) { opacity = 0, transition_duration = "0.22s" }
}

scene start
  [[open phone]]
  RAFFLES: one
  RAFFLES: two
  ADA: kept .. >
  [[clear phone]] ADA: .. and a continuation long enough to wrap over several lines of the narrow thread
end
`;

describe("in Chromium, a clear whose first line extends the carried entry (I-3169)", () => {
  let page: Page;
  let clear: Across;

  beforeAll(async () => {
    page = await open(EXTENDED);
    await call<Sample>(page, "until", "kept");
    clear = await call<Across>(page, "across", "kept and a continuation long enough to wrap over several lines of the narrow thread");
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("keeps the carried entry and the leaving page's size until the leaving entries are removed", () => {
    const leavingHeight = clear.frames[0]!.stream.height;
    const removed = clear.frames.findIndex((sample) => !entry(sample, "one"));
    expect(removed).toBeGreaterThan(1);
    for (const sample of clear.frames.slice(0, removed)) {
      near(sample.stream.height, leavingHeight, "height while the first page leaves");
      expect(entry(sample, "kept")?.text, "the carried entry while the first page leaves").toBe("kept");
    }
    expect(clear.settled.stream.height).toBeGreaterThan(leavingHeight);
  });

  test("moves the carried entry by one layout motion, from its place under the leaving entries to the top", () => {
    const kept = (sample: Sample) => sample.entries.find((e) => e.text.startsWith("kept"));
    const moving = clear.moves.filter((frames) => kept(frames[0]!)?.layoutMoving);
    expect(moving).toHaveLength(1);
    const [start, , end] = moving[0]!;
    near(kept(start!)!.top, kept(clear.frames[0]!)!.top, "the carried entry starts where it was");
    near(kept(end!)!.top, clear.settled.stream.top, "the carried entry ends at the top");
  });
});
