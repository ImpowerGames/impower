// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Moment, Seen } from "./harness/leavingPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Look {
  stream?: string;
  pause?: string;
  outer?: string;
  hall?: string;
  beside?: string;
  template?: string;
  thread?: string;
  bubble?: string;
  extra?: string;
  first?: string;
  next?: string;
}

const FIRST = `mia [in]: <speed=0>one
mia [in]: <speed=0>two
mia [in]: <speed=0>three >`;

const NEXT = `mia [in]: <speed=0>four
mia [in]: <speed=0>five >`;

const story = ({ stream = "#replace=run", pause = "0.4s", outer = "", hall = "", beside = "", template = "", thread = "", bubble = "", extra = "", first = FIRST, next = NEXT }: Look) => `define character.mia {
  name = "MIA"
}

store shown = true

layout main {
  action #clear { text }
  hall${outer} {
    stream.thread #advance=auto #pause=${pause} ${stream} {
      template.dialogue.bubble #variant=in { text }
      template.dialogue.bubble.reply #variant=out #add=after { text }
      ${template}
    }
    draft.dialogue #variant=out #clear { text }
    ${beside}
  }
  below { text "Below" }
}

define style.hall {
  position = "relative"
  display = "block"
  width = "300px"
  ${hall}
}

define style.below {
  position = "static"
  height = "20px"
  transition = "layout 0.4s linear"
}

define style.thread {
  position = "static"
  display = "flex"
  flex_direction = "column"
  gap = "6px"
  transition = "layout 0.4s linear"
  ${thread}
}

define style.bubble {
  position = "static"
  height = "40px"
  flex_shrink = 0
  opacity = 1
  background = "rgb(0, 0, 200)"
  transition = "opacity 0.4s linear, layout 0.4s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
  ${bubble}
}

${extra}

scene start
${[first, next]
  .join("\n")
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "stream-pages-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/leavingPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(
    join(outDir, "page.html"),
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`,
  );
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

const BUBBLE = ".thread .bubble";

const reach = async (page: Page, last: string) => {
  for (let i = 0; i < 100; i += 1) {
    const { seen } = (await call<Moment[]>(page, "watch", [BUBBLE], 60)).at(-1)!;
    if (seen[BUBBLE]!.some(({ text, shown }) => text === last && shown === 1)) {
      await call(page, "settled");
      return;
    }
  }
  throw new Error(`"${last}" never came`);
};

const inPage = async (source: string, last: string | undefined, run: (page: Page) => Promise<void>, play = true) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "leavingProbe" in window);
    await call(page, "boot", source, css, play);
    if (play) {
      await (last ? reach(page, last) : call(page, "settled"));
    }
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
};

interface Drawn {
  at: number;
  height: number;
  below: number;
  old: Seen[];
  next: Seen[];
}

const press = async (page: Page, old: readonly string[], ms: number): Promise<{ frames: Drawn[]; told: string }> => {
  const moments = await call<Moment[]>(page, "press", [BUBBLE, ".thread", ".below"], ms);
  const frames = moments.map(({ at, seen }) => ({
    at,
    height: seen[".thread"]![0]!.height,
    below: seen[".below"]![0]!.y,
    old: seen[BUBBLE]!.filter(({ text }) => old.includes(text)),
    next: seen[BUBBLE]!.filter(({ text }) => !old.includes(text)),
  }));
  const each = ({ text, y, shown, leaving }: Seen) => `${text}@${y.toFixed(1)}/${shown.toFixed(2)}${leaving ? "-" : ""}`;
  const told = frames
    .map(({ at, height, below, old, next }, i) => `${i}: ${Math.round(at)} height=${height.toFixed(1)} below=${below.toFixed(1)} ${[...old, ...next].map(each).join(" ")}`)
    .join("\n");
  return { frames, told };
};

const OLD = ["one", "two", "three"];

const SCROLLED = `height = "100px"
  overflow_y = "auto"`;

const near = (actual: number, expected: number, told: string) => expect(Math.abs(actual - expected), told).toBeLessThan(0.6);

const goesOnce = (heights: readonly number[], told: string) => {
  const steps = heights.slice(1).map((height, i) => height - heights[i]!);
  expect(steps.every((step) => step > -0.6) || steps.every((step) => step < 0.6), told).toBe(true);
};

const staysPut = (frames: readonly Drawn[], told: string) => {
  const from = new Map(frames[0]!.old.map(({ id, y }) => [id, y]));
  for (const { id, y, leaving } of frames.flatMap(({ old }) => old)) {
    if (leaving) {
      near(y, from.get(id)!, told);
    }
  }
};

const parted = (frames: readonly Drawn[], told: string) => {
  const turn = frames.findIndex(({ old }) => old.some(({ leaving }) => leaving));
  const over = frames.findIndex(({ old }, i) => i > turn && !old.some(({ leaving }) => leaving));
  expect(turn, told).toBeGreaterThan(0);
  expect(over, told).toBeGreaterThan(turn + 3);
  return { before: frames[0]!, turning: frames.slice(turn, over), after: frames.slice(over) };
};

const named = (entries: readonly Seen[], text: string) => entries.find((entry) => entry.text === text);

const SLOW_LEAVE = '(@hide) { opacity = 0, transition_duration = "0.7s, 0.4s" }';

const TOGETHER: [string, Look, string[]][] = [
  ["that fits its box", {}, []],
  ["that fits its box and stacks from the bottom", { stream: "#replace=run #stack=bottom" }, []],
  ["that keeps an entry", { stream: "#replace=run #carry=1" }, ["three"]],
  ["scrolled to its end", { thread: SCROLLED }, []],
  ["scrolled to its end that stacks from the bottom", { stream: "#replace=run #stack=bottom", thread: SCROLLED }, []],
  ["scrolled to its end that keeps an entry and stacks from the bottom", { stream: "#replace=run #stack=bottom #carry=1", thread: SCROLLED }, ["three"]],
];

describe("in Chromium, a stream's next page starts with the line that turns it (#3803)", () => {
  test.each(TOGETHER)("a stream %s: the old page leaves in place while the box goes once to the new page's size and the first line arrives", async (_name, look, kept) => {
    await inPage(story(look), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1300);
      const { before, turning, after } = parted(frames, told);
      staysPut(frames, told);
      goesOnce(frames.map(({ height }) => height), told);
      goesOnce(frames.map(({ below }) => below), told);
      const from = before.height;
      const to = after.at(-1)!.height;
      expect(turning[0]!.old.find(({ leaving }) => leaving)!.shown, told).toBeGreaterThan(0.85);
      for (const { height, old, next } of turning) {
        const leaver = old.find(({ leaving }) => leaving)!;
        const four = named(next, "four")!;
        expect(Math.abs(leaver.shown + four.shown - 1), told).toBeLessThan(0.05);
        expect(Math.abs(from - height - (from - to) * four.shown), told).toBeLessThan(5);
        for (const text of kept) {
          expect(named(old, text)!.shown, told).toBe(1);
        }
      }
      expect(after.at(-1)!.next.map(({ text, shown }) => [text, shown]), told).toEqual([["four", 1], ["five", 1]]);
      expect(after.at(-1)!.old.map(({ text }) => text), told).toEqual(kept);
    });
  }, 60_000);

  test.each([TOGETHER[0]!, TOGETHER[3]!, TOGETHER[5]!])("a stream %s: nothing moves when the old page is removed", async (_name, look) => {
    await inPage(story({ ...look, bubble: SLOW_LEAVE, next: "mia [in]: <speed=0>four >" }), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1200);
      const { turning, after } = parted(frames, told);
      staysPut(frames, told);
      const end = after.at(-1)!;
      for (const { height, below, old, next } of [...turning.slice(-8), ...after]) {
        near(height, end.height, told);
        near(below, end.below, told);
        near(named(next, "four")!.y, named(end.next, "four")!.y, told);
        const kept = named(end.old, "three");
        if (kept) {
          near(named(old, "three")!.y, kept.y, told);
        }
      }
    });
  }, 60_000);

  test("a stream whose parent is scrolled to its end: the old page keeps its place on screen and nothing moves when it is removed", async () => {
    const look = { outer: ".scroller", extra: `define style.scroller {
  ${SCROLLED}
}`, thread: 'transition = "none"', bubble: SLOW_LEAVE };
    await inPage(story(look), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1300);
      near(named(frames[0]!.old, "one")!.y, -32, told);
      staysPut(frames, told);
      const { turning, after } = parted(frames, told);
      for (const { next } of [...turning, ...after]) {
        near(named(next, "four")!.y, 0, told);
      }
    });
  }, 60_000);

  test("a stream the reader has scrolled up: the old page keeps its place on screen and nothing moves when it is removed", async () => {
    await inPage(story({ thread: SCROLLED, bubble: SLOW_LEAVE }), "three", async (page) => {
      await call(page, "scrollBy", ".thread", -20);
      const { frames, told } = await press(page, OLD, 1300);
      near(named(frames[0]!.old, "one")!.y, -12, told);
      staysPut(frames, told);
      const { turning, after } = parted(frames, told);
      for (const { next } of [...turning, ...after]) {
        near(named(next, "four")!.y, 0, told);
      }
    });
  }, 60_000);

  test("a positioned stream scrolled to its end, on a line that adds nothing to it: the old page keeps its place on screen", async () => {
    const look = {
      stream: "#carry=1",
      thread: `position = "relative"
  ${SCROLLED}`,
      bubble: SLOW_LEAVE,
      first: FIRST.replace(" >", "") + "\nmia [in]: <speed=0>four >",
      next: "[[clear main]] They look up. >",
    };
    await inPage(story(look), "four", async (page) => {
      const { frames, told } = await press(page, [...OLD, "four"], 1200);
      near(named(frames[0]!.old, "three")!.y, 14, told);
      staysPut(frames, told);
      const { turning, after } = parted(frames, told);
      expect(turning[0]!.old.filter(({ leaving }) => leaving), told).toHaveLength(3);
      near(named(after.at(-1)!.old, "four")!.y, 0, told);
    });
  }, 60_000);

  test("a stream with room for its page in a parent that may scroll: the new entry's own motion does not scroll it", async () => {
    const look = {
      stream: "#replace=run #carry=1",
      outer: ".scroller",
      extra: 'define style.scroller {\n  max_height = "200px"\n  overflow_y = "auto"\n}',
      thread: 'transition = "none"',
      bubble: `transition = "opacity 0.4s linear, translate 0.4s linear"
  (@initial) { opacity = 0, translate = "0 24px" }`,
      next: "mia [in]: <speed=0>four >",
    };
    await inPage(story(look), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1000);
      const { turning, after } = parted(frames, told);
      for (const { old } of [...turning, ...after]) {
        near(named(old, "three")!.y, 0, told);
      }
    });
  }, 60_000);

  test.each(["#replace=run #carry=1", "#replace=run #carry=1 #swap=wait"])("with %s, a stream that may scroll and has room for its page does not scroll, and cuts what leaves at its edges", async (stream) => {
    const rises = `transition = "opacity 0.4s linear, translate 0.4s linear, layout 0.4s linear"
  (@initial) { opacity = 0, translate = "0 24px" }
  (@hide) { opacity = 0, transition_duration = "0.3s" }`;
    const look = {
      stream,
      hall: 'position = "absolute"\n  bottom = "40px"',
      thread: 'transition = "none"\n  max_height = "200px"\n  overflow_y = "auto"',
      bubble: rises,
      next: "mia [in]: <speed=0>four >",
    };
    await inPage(story(look), "three", async (page) => {
      const moments = await call<Moment[]>(page, "press", [BUBBLE, ".thread"], 1100);
      const frames = moments.map(({ seen }) => ({ box: seen[".thread"]![0]!, entries: seen[BUBBLE]! }));
      const told = frames
        .map(({ box, entries }, i) => `${i}: ${box.y.toFixed(1)}+${box.height.toFixed(1)} ${entries.map(({ text, y, clip }) => `${text}@${y.toFixed(1)} ${clip}`).join(" ")}`)
        .join("\n");
      const end = frames.at(-1)!;
      near(named(end.entries, "three")!.y, end.box.y, told);
      for (const { entries } of frames) {
        expect(named(entries, "three")!.y, told).toBeGreaterThan(end.box.y - 0.6);
      }
      const cuts = frames.flatMap(({ box, entries }) => entries.filter(({ clip }) => clip !== "none").map((entry) => ({ box, entry })));
      expect(cuts.length > 0, told).toBe(!stream.includes("wait"));
      for (const { box, entry } of cuts) {
        const [top, , bottom] = entry.clip.slice("inset(".length).split(" ").map(Number.parseFloat);
        near(entry.y + top!, box.y, told);
        near(entry.y + entry.height - bottom!, box.y + box.height, told);
      }
    });
  }, 60_000);

  test("a new page longer than its box goes to its end at once, and the line after it still follows the end", async () => {
    const lines = ["four", "five", "six", "seven"].map((line) => `mia [in]: <speed=0>${line}`).join("\n");
    await inPage(story({ stream: "#replace=run #carry=2", thread: SCROLLED, next: `${lines} >\nmia [in]: <speed=0>eight >` }), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 700);
      staysPut(frames, told);
      const { turning } = parted(frames, told);
      for (const { next } of turning) {
        near(named(next, "four")!.y, named(turning[0]!.next, "four")!.y, told);
      }
      await reach(page, "seven");
      const turned = await press(page, ["two", "three", "four", "five", "six", "seven"], 1000);
      const eight = named(turned.frames.at(-1)!.next, "eight")!;
      near(eight.y + eight.height, 100, turned.told);
    });
  }, 60_000);

  test("an entry takes its new look from the new page's first frame, and one on its way out keeps the look it had", async () => {
    const colors = `color = "rgb(9, 9, 9)"
  (@latest) { color = "rgb(250, 0, 0)" }
  (@carried) { color = "rgb(0, 250, 0)" }`;
    await inPage(story({ stream: "#replace=run #carry=1", bubble: colors }), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1000);
      const { before, turning } = parted(frames, told);
      expect(before.old.map(({ color }) => color), told).toEqual(["rgb(9, 9, 9)", "rgb(9, 9, 9)", "rgb(250, 0, 0)"]);
      for (const { old, next } of turning) {
        expect(old.map(({ color }) => color), told).toEqual(["rgb(9, 9, 9)", "rgb(9, 9, 9)", "rgb(0, 250, 0)"]);
        expect(named(next, "four")!.color, told).toBe("rgb(250, 0, 0)");
      }
    });
    await inPage(story({ bubble: colors }), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 600);
      for (const { old } of parted(frames, told).turning) {
        expect(named(old, "three")!.color, told).toBe("rgb(250, 0, 0)");
      }
    });
  }, 60_000);

  test("an entry with nothing leaving starts with its line while the ones above it move up", async () => {
    await inPage(story({ stream: "#stack=bottom", thread: SCROLLED, next: "mia [in]: <speed=0>four >" }), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1200);
      const first = frames.findIndex(({ next }) => (named(next, "four")?.shown ?? 0) > 0);
      expect(first, told).toBeGreaterThan(0);
      const [start, end] = [named(frames[0]!.old, "three")!.y, named(frames.at(-1)!.old, "three")!.y];
      expect(start - end, told).toBeGreaterThan(40);
      for (const { old, next } of frames.slice(first)) {
        const moved = (start - named(old, "three")!.y) / (start - end);
        expect(Math.abs(moved - named(next, "four")!.shown), told).toBeLessThan(0.05);
      }
    });
  }, 60_000);
});

const LONG = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

describe("in Chromium, a new entry of a thread that keeps its lines arrives while the ones above it move up (#3803)", () => {
  const scroller = `define style.scroller {
  ${SCROLLED}
}`;

  test.each([
    ["in its own scroller", { thread: SCROLLED }],
    ["in its parent's scroller", { outer: ".scroller", extra: scroller }],
  ] as [string, Look][])("a long thread %s: every line that follows by itself goes on from where the last one's motion is", async (_name, look) => {
    const source = story({
      ...look,
      stream: "#stack=bottom",
      pause: "0.2s",
      bubble: 'transition = "opacity 0.4s linear, translate 0.4s linear, layout 0.4s linear"\n  (@initial) { opacity = 0, translate = "0 12px" }',
      first: LONG.map((line) => `mia [in]: <speed=0>${line}`).join("\n") + " >",
      next: ["ten", "eleven", "twelve"].map((line) => `mia [in]: <speed=0>${line}`).join("\n") + " >",
    });
    await inPage(source, "nine", async (page) => {
      const { frames, told } = await press(page, LONG, 1500);
      const places = frames.map(({ old }) => named(old, "nine")!.y);
      near(places[0]! - places.at(-1)!, 3 * 46, told);
      const starts = ["ten", "eleven", "twelve"].map((text) => frames.findIndex(({ next }) => (named(next, text)?.shown ?? 0) > 0));
      starts.slice(1).forEach((start, i) => {
        expect(start, told).toBeGreaterThan(starts[i]!);
        expect(named(frames[start]!.next, ["ten", "eleven"][i]!)!.shown, told).toBeLessThan(1);
        expect(places[start]! - places.at(-1)!, told).toBeGreaterThan(46);
      });
      places.slice(1).forEach((place, i) => {
        const step = places[i]! - place;
        expect(step, told).toBeGreaterThan(-0.6);
        expect(step, told).toBeLessThan((frames[i + 1]!.at - frames[i]!.at) * (138 / 400) + 2);
      });
      near(named(frames.at(-1)!.next, "twelve")!.y, 60, told);
    });
  }, 60_000);
});

describe("in Chromium, a stream with `#swap=wait` keeps its next page back until the old one is gone (#3803)", () => {
  test.each([
    ["that fits its box", { stream: "#replace=run #swap=wait" }],
    ["that stacks from the bottom", { stream: "#replace=run #swap=wait #stack=bottom" }],
    ["that keeps an entry", { stream: "#replace=run #swap=wait #carry=1" }],
    ["scrolled to its end", { stream: "#replace=run #swap=wait", thread: SCROLLED }],
    ["scrolled to its end that stacks from the bottom", { stream: "#replace=run #swap=wait #stack=bottom", thread: SCROLLED }],
  ] as [string, Look][])("a stream %s", async (_name, look) => {
    await inPage(story(look), "three", async (page) => {
      const { frames, told } = await press(page, OLD, 1900);
      const { before, turning, after } = parted(frames, told);
      for (const { height, below, next, old } of turning) {
        near(height, before.height, told);
        near(below, before.below, told);
        next.forEach(({ shown }) => expect(shown, told).toBe(0));
        old.forEach(({ id, y }) => near(y, before.old.find((entry) => entry.id === id)!.y, told));
      }
      goesOnce(frames.map(({ height }) => height), told);
      const arrives = after.findIndex(({ next }) => (named(next, "four")?.shown ?? 0) > 0);
      expect(arrives, told).toBeGreaterThanOrEqual(0);
      expect(after[arrives]!.at - turning.at(-1)!.at, told).toBeLessThan(120);
      expect(after.at(-1)!.next.map(({ text, shown }) => [text, shown]), told).toEqual([["four", 1], ["five", 1]]);
    });
  }, 60_000);
});

describe("in Chromium, words that do not wait for their box start with their entry (#3803)", () => {
  test("in a page that waits, typed text begins when the entry comes, not while the old page leaves", async () => {
    const look = {
      stream: "#replace=run #swap=wait",
      bubble: SLOW_LEAVE,
      extra: 'override typewriter.dialogue {\n  letter_pause = 0.08\n  start_after = "nothing"\n}',
      next: "mia [in]: ABCDEFGHIJKLMNOPQRST >",
    };
    await inPage(story(look), "three", async (page) => {
      await call(page, "press", [BUBBLE], 0);
      const typed = () =>
        page.evaluate(() => {
          const entry = Array.from(document.querySelectorAll<HTMLElement>("#game-ui .thread .bubble")).find(
            (el) => !el.closest("[data-leaving]") && el.textContent!.startsWith("ABC") && Number(getComputedStyle(el).opacity) > 0 && getComputedStyle(el).visibility === "visible",
          );
          const letters = Array.from(entry?.querySelectorAll("span") ?? []).filter((el) => el.textContent!.length === 1);
          return entry && [letters.length, letters.filter((el) => Number(getComputedStyle(el).opacity) > 0.5 && getComputedStyle(el).visibility === "visible").length];
        });
      let first: number[] | undefined;
      for (let i = 0; i < 200 && !first; i += 1) {
        await call(page, "watch", [BUBBLE], 16);
        first = await typed();
      }
      expect(first![0]).toBe(20);
      expect(first![1]).toBeLessThan(5);
      await call(page, "watch", [BUBBLE], 2200);
      expect(await typed()).toEqual([20, 20]);
    });
  }, 60_000);
});

describe("in Chromium, a click, a save, a step back and the preview around a turn (#3803)", () => {
  test("a click finishes the turn of a line that went on by itself", async () => {
    const look = {
      stream: "#swap=wait",
      bubble: '(@hide) { opacity = 0, transition_duration = "0.9s, 0.4s" }',
      first: "mia [in]: <speed=0>one >",
      next: "[[clear main]] <speed=0>They look up. >>\nmia [in]: <speed=0>three >",
    };
    await inPage(story(look), "one", async (page) => {
      const leaving = (await call<Moment[]>(page, "press", [BUBBLE], 150)).at(-1)!;
      expect(leaving.seen[BUBBLE]!.some(({ text, leaving }) => text === "one" && leaving)).toBe(true);
      const clicked = (await call<Moment[]>(page, "press", [BUBBLE], 150)).at(-1)!;
      expect(clicked.seen[BUBBLE]!.map(({ text, leaving }) => [text, leaving])).toEqual([["three", false]]);
      expect(clicked.seen[BUBBLE]![0]!.shown).toBeGreaterThan(0);
    });
  }, 60_000);

  const settledPage = (frame: Moment) => frame.seen[BUBBLE]!.map(({ text, y, shown, leaving }) => [text, Math.round(y), shown, leaving]);

  test.each([
    ["together", "#replace=run", 200],
    ["waiting, while the old page leaves", "#replace=run #swap=wait", 200],
    ["waiting, while the new page arrives", "#replace=run #swap=wait", 600],
  ])("%s: a click shows the page the run ends on, and a save loads as that page", async (_name, stream, ms) => {
    const source = story({ stream });
    await inPage(source, "three", async (page) => {
      await press(page, OLD, ms);
      const saved = await call<string>(page, "save");
      const clicked = await call<Moment[]>(page, "press", [BUBBLE], 150);
      expect(settledPage(clicked.at(-1)!)).toEqual([["four", 0, 1, false], ["five", 46, 1, false]]);
      await call(page, "loadSave", source, css, BUBBLE, saved);
      const loaded = await call<Moment[]>(page, "watch", [BUBBLE], 700);
      for (const frame of loaded) {
        expect(frame.seen[BUBBLE]!.filter(({ text, leaving }) => leaving || OLD.includes(text))).toEqual([]);
      }
      expect(loaded.at(-1)!.seen[BUBBLE]![0]).toMatchObject({ text: "four", shown: 1 });
    });
  }, 60_000);

  test.each(["#replace=run #swap=wait"])("with %s the preview and a step back show the settled page", async (stream) => {
    const source = story({ stream });
    const lineOf = (text: string) => source.split("\n").findIndex((line) => line.endsWith(text));
    await inPage(source, "three", async (page) => {
      await press(page, OLD, 1500);
      await call(page, "stepBack", BUBBLE);
      const [back] = await call<Moment[]>(page, "watch", [BUBBLE], 1);
      expect(back!.seen[BUBBLE]!.filter(({ text, shown, leaving }) => leaving || (shown > 0 && !OLD.includes(text)))).toEqual([]);
    });
    await inPage(
      source,
      undefined,
      async (page) => {
        const seen = async (line: string) => {
          await call(page, "preview", lineOf(line), BUBBLE);
          const [frame] = await call<Moment[]>(page, "watch", [BUBBLE], 1);
          return frame!.seen[BUBBLE]!.filter(({ shown }) => shown > 0).map(({ text, y, leaving }) => [text, Math.round(y), leaving]);
        };
        expect(await seen("three >")).toEqual([["three", 0, false]]);
        expect(await seen("four")).toEqual([["four", 0, false]]);
      },
      false,
    );
  }, 60_000);
});

const pixelAt = async (page: Page, x: number, y: number): Promise<number[]> => {
  const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot.toString("base64"));
};

describe("in Chromium, an entry is drawn over what leaves beside its stream (#3803)", () => {
  const lamp = `define style.lamp {
  position = "absolute"
  top = 0
  left = 0
  width = "300px"
  height = "300px"
  background = "rgb(200, 0, 0)"
  opacity = 1
  transition = "opacity 0.4s linear"
  (@hide) { opacity = 0 }
}`;

  const isOver = async (page: Page, spot: { x: number; y: number } | undefined) => {
    expect(spot, "what leaves and the new entry are on the page together").toBeDefined();
    for (const part of [0, 0.05, 0.3, 0.6, 0.95]) {
      await page.evaluate((at) => {
        for (const animation of document.getAnimations()) {
          const end = Number(animation.effect!.getComputedTiming().endTime);
          if (Number.isFinite(end)) {
            animation.currentTime = at * end;
          }
        }
      }, part);
      expect(await pixelAt(page, spot!.x + 80, spot!.y), `at ${part} of the way out`).toEqual([0, 0, 200]);
    }
  };

  test.each([
    ["adds an entry", "", FIRST],
    ["turns the page", "#replace=run", FIRST],
    ["shows its first entry", "", ""],
  ])("on a line that empties an `if` after the stream and %s", async (_name, stream, first) => {
    const source = story({
      stream,
      beside: 'if shown then\n      lamp "Lamp"\n    end',
      extra: lamp,
      bubble: 'transition = "layout 0.4s linear"\n  (@initial) { opacity = 1 }',
      first: first || "The hall is dark. >",
      next: "& shown = false\nmia [in]: <speed=0>four >",
    });
    await inPage(source, first ? "three" : undefined, async (page) => {
      await call(page, "press", [BUBBLE], 0);
      const spot = await call<{ x: number; y: number } | undefined>(page, "freezeBoth", ".lamp", `${BUBBLE}:last-of-type`);
      await isOver(page, spot);
    });
  }, 60_000);

  test("on a later line of a run, whose room was already held, that empties a banner after the stream", async () => {
    const source = story({
      stream: "",
      template: "template.dialogue.bubble #variant=other { text }",
      beside: "banner.dialogue.lamp #variant=in #clear { text }",
      extra: lamp,
      bubble: 'transition = "layout 0.4s linear"\n  (@initial) { opacity = 1 }',
      first: "mia [in]: <speed=0>one >",
      next: "mia [in]: <speed=0>two\nmia [other]: <speed=0>three >",
    });
    await inPage(source, "one", async (page) => {
      await call(page, "press", [BUBBLE], 0);
      await isOver(page, await call<{ x: number; y: number } | undefined>(page, "freezeBoth", ".banner", `${BUBBLE}:nth-of-type(3)`));
    });
  }, 60_000);
});
