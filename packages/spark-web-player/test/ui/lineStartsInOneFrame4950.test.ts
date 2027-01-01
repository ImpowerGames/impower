// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { filmNumbered, type FilmedFrame } from "./harness/numberedFilm";
import type { BendSample, PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FULL = 40;

const SMALL = 10;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [
  { name: "ui_box", data: drawing(shape("speech default", 100) + shape("tall", 40)) },
  { name: "plate", data: drawing(shape("full default", FULL) + shape("small", SMALL)) },
  { name: "bunny", data: drawing(`<rect width="100" height="100" fill="#fff"/>`) },
  { name: "iris", data: drawing(`<rect width="100" height="100" fill="#a03050"/>`) },
  { name: "toby", data: drawing(`<rect width="100" height="100" fill="#3050a0"/>`) },
];

const TALL = `(@speaker(toby)) { (>> frame) { height = "300px" } }`;

const STORY = (bends: string, sizes: string, words = "<speed=0>Where to?") => `define character.iris {
  name = "IRIS"
}

define character.toby {
  name = "TOBY"
}

override config.ui {
  layouts_initial = { "stage" }
}

replace layout stage {
  cast {
    template.actor { portrait #clear { image } }
  }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

override style.stage {
  (>> actor) {
    position = "absolute"
    top = 0
    left = 0
    width = "100px"
    height = "100px"
  }
  (>> portrait) {
    position = "absolute"
    inset = 0
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

override style.textbox {
  position = "absolute"
  inset = 0
  display = "flex"
  flex_direction = "column"
  justify_content = "flex-end"
  (>> frame) {
    position = "relative"
    width = "300px"
    height = "100px"
    color = "rgb(0, 0, 0)"
    transition = "layout 0.3s linear, letter-spacing 0.3s linear"
    letter_spacing = "0px"
  }
  (@speaker(toby)) { (>> frame) { color = "rgb(0, 0, 200)", letter_spacing = "6px" } }
  ${sizes}
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "ui_box:shape.speech"
  (@speaker(toby)) { image = "ui_box:shape.tall" }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = ${bends}
    easing = "linear"
  }
}

scene start
  IRIS:
    [[iris]]
    <speed=0>Follow me.
  TOBY:
    [[toby]]
    ${words}
  IRIS:
    [[iris]]
    <speed=0>Over the wall.
end
`;

const SWAPPED = (sizes: string, pictures: string, plate = "", between = "", look = "") => {
  const story = STORY("0.3", sizes);
  const defined = story.slice(0, story.indexOf("define morph.box_shape")).replace("  cast {", "  guest {\n    image\n    plate { image }\n  }\n  cast {");
  return `${defined}override style.stage {
  (>> guest) {
    position = "absolute"
    left = 0
    top = 0
    width = "100px"
    height = "100px"
    background_color = "#ffffff"
    opacity = 1
    ${look}
  }
  (>> plate) {
    position = "absolute"
    left = 0
    top = 0
    width = "100px"
    height = "100px"
    image = "plate:shape.full"
  }
  ${plate}
}

define animation.slow {
  keyframes = { { opacity = 0 } }
  timing {
    duration = 1
    easing = "linear"
  }
}

define animation.gone {
  keyframes = { { opacity = 0 } }
  timing {
    duration = 0.3
    easing = "linear"
  }
}

scene start
  IRIS:
    [[show guest bunny]]
    <speed=0>Follow me.
  ${between}
  TOBY:
    ${pictures} Where are you going to now?
end
`;
};

interface Painted {
  name: string;
  colour: string;
  height: number;
  top: number;
  wide: number;
  faded: number;
  arrived: number;
  spaced: string;
  words: number;
  at: number;
}

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "line-starts-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

type Act = "click" | "two clicks" | "pause" | "step back" | "stop";

interface Probe {
  boot(source: string, css: string, pictures: PictureFile[]): Promise<void>;
  rest(): Promise<void>;
  click(): void;
  watch(box: string, sized: string, ms: number): Promise<BendSample[][]>;
  samples(box: string, sized: string): BendSample[];
  whileHeld(act: Act): void;
  heldAt(): number;
  resume(): void;
  delaySound(ms: number): void;
}

const clicked = (page: Page, busy: number, act?: Act): Promise<Painted[]> =>
  page.evaluate(async ({ busy, act }) => {
    const probe = (window as unknown as { styleBendProbe: Probe }).styleBendProbe;
    const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));
    const kept = (el: Element) => el.closest("[data-leaving]") === null;
    const opacity = (el: HTMLElement | undefined) => (el ? Number(getComputedStyle(el).opacity) : 0);
    const portraits = () => all(".portrait").filter((el) => el.querySelector(".instance"));
    await probe.rest();
    const [old] = portraits();
    const see = (): Painted => {
      const frame = all(".frame")[0]!;
      const { height, top } = frame.getBoundingClientRect();
      return {
        name: all(".speakername").filter(kept).map((el) => el.textContent!.trim()).join(""),
        colour: getComputedStyle(frame).color,
        spaced: getComputedStyle(frame).letterSpacing,
        height: Math.round(height * 100) / 100,
        top: Math.round(top * 100) / 100,
        wide: probe.samples(".box", ".frame")[0]!.wide,
        faded: old?.isConnected ? opacity(old) : 0,
        arrived: Math.max(0, ...portraits().filter((el) => el !== old).map(opacity)),
        words: all(".content").filter(kept).map((el) => el.textContent!.trim()).join("").length,
        at: performance.now(),
      };
    };
    const seen = [see()];
    const { port1, port2 } = new MessageChannel();
    let watching = true;
    port1.onmessage = () => {
      seen.push(see());
      const until = performance.now() + busy;
      while (performance.now() < until);
    };
    const mark = () => {
      if (watching) {
        port2.postMessage(null);
        requestAnimationFrame(mark);
      }
    };
    requestAnimationFrame(mark);
    if (act) {
      probe.whileHeld(act);
    }
    probe.click();
    await probe.watch(".box", ".frame", 700);
    if (act === "pause") {
      probe.resume();
      await probe.watch(".box", ".frame", 700);
    }
    watching = false;
    const heldAt = act ? probe.heldAt() : 0;
    if (heldAt < 0) {
      throw new Error("the line was never held");
    }
    return seen.filter(({ at }, i) => i === 0 || at > heldAt);
  }, { busy, act });

const told = (frames: Painted[]) => frames.map((frame, i) => `${i}: ${JSON.stringify(frame)}`).join("\n");

const firstChanges = (frames: Painted[], keys: (keyof Painted)[]) =>
  new Map(keys.map((key) => [key, frames.findIndex((frame) => frame[key] !== frames[0]![key])]));

async function played(source: string, work: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    await page.evaluate(([source, css, pictures]) => (window as unknown as { styleBendProbe: Probe }).styleBendProbe.boot(source, css, pictures), [source, css, PICTURES] as const);
    await work(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

const CHANGES: (keyof Painted)[] = ["name", "colour", "spaced", "wide", "faded", "arrived"];

describe("in Chromium, everything a line changes shows its first change in one painted frame (I-4950)", () => {
  describe.each([
    ["on a page that keeps up", 0, 0],
    ["on a page 25 ms busy after every frame", 25, 0],
    ["on a page 60 ms busy after every frame", 60, 0],
    ["on a page whose sound comes out 200 ms late", 0, 200],
  ])("%s", (_, busy, delay) => {
    test.each([
      ["resizes its box", TALL, [...CHANGES, "height", "top"] as (keyof Painted)[]],
      ["keeps its box's size", "", CHANGES],
    ])("where a line %s, and where the next one goes back", async (_, sizes, keys) => {
      await played(STORY("0.3", sizes), async (page) => {
        await page.evaluate((delay) => (window as unknown as { styleBendProbe: Probe }).styleBendProbe.delaySound(delay), delay);
        for (const name of ["TOBY", "IRIS"]) {
          const frames = await clicked(page, busy);
          expect(frames.at(-1)!.name, told(frames)).toBe(name);
          const first = firstChanges(frames, keys);
          expect(first.get("name"), told(frames)).toBeGreaterThan(0);
          expect(first, told(frames)).toEqual(new Map(keys.map((key) => [key, first.get("name")])));
        }
      });
    }, 60_000);
  });
});

const TOBY = { name: "TOBY", colour: "rgb(0, 0, 200)", height: 133.33, wide: 40.3, faded: 0, arrived: 1, words: 27 };

const IRIS = { name: "IRIS", colour: "rgb(0, 0, 0)", height: 44.44, wide: 100, arrived: 1 };

const held = async (act: Act, check: (frames: Painted[]) => void, words = "Where are you going to now?") =>
  played(STORY("0.3", TALL, words), async (page) => {
    const frames = await clicked(page, 0, act);
    check(frames);
  });

describe("in Chromium, a line that still stands at its first step (I-4950)", () => {
  test("shows all of itself at one click", async () => {
    await held("click", (frames) => {
      for (const frame of frames.slice(4)) {
        expect(frame, told(frames)).toMatchObject(TOBY);
      }
    });
  }, 60_000);

  test("gives way to the next line at the second click", async () => {
    await held(
      "two clicks",
      (frames) => {
        expect(frames.at(-1), told(frames)).toMatchObject({ ...IRIS, words: 14 });
      },
      "<speed=0>Where to?",
    );
  }, 60_000);

  test("stands still through a pause, then goes on from there", async () => {
    await held("pause", (frames) => {
      const stood = frames.slice(2).filter(({ at }) => at < frames[1]!.at + 250);
      expect(stood.length, told(frames)).toBeGreaterThan(5);
      for (const { at, ...frame } of stood) {
        expect(frame, told(frames)).toEqual({ ...stood[0], at: undefined });
      }
      const after = frames.slice(1);
      after.forEach(({ height }, i) => expect(height, told(frames)).toBeGreaterThanOrEqual(after[i - 1]?.height ?? 0));
      expect(after.some(({ height }) => height > 60 && height < 120), told(frames)).toBe(true);
      expect(frames.at(-1), told(frames)).toMatchObject(TOBY);
    });
  }, 60_000);

  test("goes away with the game as it stops", async () => {
    await held("stop", (frames) => {
      expect(frames.length).toBeGreaterThan(1);
    });
  }, 60_000);

  test("gives way to the line before it at a step back", async () => {
    await held("step back", (frames) => {
      expect(frames.at(-1), told(frames)).toMatchObject({ ...IRIS, words: 10 });
    });
  }, 60_000);
});

const filmedSwap = async (source: string, busy: number, clicks: boolean, before = 0): Promise<FilmedFrame[]> => {
  let film: FilmedFrame[] = [];
  await played(source, async (page) => {
    const probe = (name: string, ...args: unknown[]): Promise<any> =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    await page.evaluate((clicks) => {
      document.body.style.background = "#000";
      const click = () => (window as unknown as { styleBendProbe: Probe }).styleBendProbe.click();
      const look = () => {
        if (document.querySelector("#game-ui .speakername")?.textContent?.includes("TOBY")) {
          click();
        } else {
          requestAnimationFrame(look);
        }
      };
      if (clicks) {
        requestAnimationFrame(look);
      }
    }, clicks);
    await probe("rest");
    await probe("numberFrames", ".plate", ".guest", busy, undefined, ".frame");
    film = await filmNumbered(page, await probe("areaOf", 100), () => (before ? probe("hurry", ".plate", ".guest", before, 700) : probe("advance", ".plate", ".guest", 700)), () => probe("numbered"));
  });
  return film;
};

const FADE_STEPS = 18;

describe("in Chromium, on screen, a picture changed in one frame inside a fade changes with the rest of its line (I-4942, I-4950)", () => {
  describe.each([
    ["on a page that keeps up", 0],
    ["on a page 25 ms busy after every frame", 25],
  ])("%s", (_, busy) => {
    describe.each([
      ["resizes its box", TALL, 133.33],
      ["keeps its box's size", "", 44.44],
    ])("where a line %s", (_, sizes, height) => {
      test.each([
        ["and swaps the picture", "[[hide guest with gone]] [[show plate plate:shape.small]]", "", SMALL, false],
        ["and hides the picture", "[[hide guest with gone]] [[hide plate]]", "", 0, false],
        ["and its style swaps the picture", "[[hide guest with gone]]", `(@speaker(toby)) { (>> plate) { image = "plate:shape.small" } }`, SMALL, false],
        ["and swaps the picture 8 ms later", "[[hide guest with gone]] [[show plate plate:shape.small after 0.008s]]", "", SMALL, false],
        ["and hides the picture 8 ms later", "[[hide guest with gone]] [[hide plate after 0.008s]]", "", 0, false],
        ["and swaps the picture, with one click a frame after it first shows", "[[hide guest with gone]] [[show plate plate:shape.small]]", "", SMALL, true],
      ])("%s", async (_, pictures, plate, becomes, clicks) => {
        const film = await filmedSwap(SWAPPED(sizes, pictures, plate), busy, clicks);
        const seen = film.map(({ page, shown }, i) => `${i}: ${JSON.stringify({ page, shown })}`).join("\n");
        const [before] = film;
        const starts = film.findIndex(({ page }) => page.line!.name === "TOBY");
        expect(starts, seen).toBeGreaterThan(0);
        expect(film.findIndex(({ page }) => page.line!.colour !== before!.page.line!.colour), seen).toBe(starts);
        expect(film.findIndex(({ shown }) => Math.abs(shown.wide - before!.shown.wide) > 1), seen).toBe(starts);
        expect(film.findIndex(({ shown }) => Math.abs(shown.opacity - before!.shown.opacity) > 0.02), seen).toBe(starts);
        if (sizes) {
          expect(film.findIndex(({ page }) => page.line!.height !== before!.page.line!.height), seen).toBe(starts);
        }
        expect(Math.abs(film[starts]!.shown.wide - becomes), seen).toBeLessThan(1);
        for (const { shown, page } of film.filter(({ shown }) => shown.opacity > 0.1)) {
          expect(Math.abs(shown.opacity - page.opacity), seen).toBeLessThan(0.5 / FADE_STEPS);
          expect(Math.abs(shown.wide - page.wide), seen).toBeLessThan(1);
        }
        expect(film.at(-1)!.page, seen).toMatchObject({ opacity: 0, line: { name: "TOBY", height } });
        if (clicks) {
          const ends = film.findIndex(({ page }) => page.opacity === 0);
          expect(ends - starts, seen).toBeLessThan(FADE_STEPS / 3);
          expect(film.findIndex(({ page }, i) => i >= starts && page.line!.height === height), seen).toBe(sizes ? ends : starts);
        }
      }, 60_000);
    });
  });
});

const SLOW_STEPS = 60;

describe("in Chromium, on screen, a fade from the line before changes with a picture a line that resizes its box changes in one frame (I-4942, I-4950)", () => {
  test.each([
    ["on a page that keeps up", 0],
    ["on a page 25 ms busy after every frame", 25],
    ["on a page 60 ms busy after every frame", 60],
  ])("%s", async (_, busy) => {
    const film = await filmedSwap(SWAPPED(TALL, "[[show plate plate:shape.small]]", "", "IRIS:\n    [[hide guest with slow]]\n    <speed=0>Over there."), busy, false, 150);
    const seen = film.map(({ page, shown }, i) => `${i}: ${JSON.stringify({ page, shown })}`).join("\n");
    const starts = film.findIndex(({ page }) => page.line!.name === "TOBY");
    expect(film.findIndex(({ shown }) => Math.abs(shown.wide - film[0]!.shown.wide) > 1), seen).toBe(starts);
    const fading = film.slice(starts).filter(({ shown }) => shown.opacity > 0.1);
    expect(fading.length, seen).toBeGreaterThan(5);
    for (const { shown, page } of fading) {
      expect(Math.abs(shown.opacity - page.opacity), seen).toBeLessThan(0.5 / SLOW_STEPS);
      expect(Math.abs(shown.wide - page.wide), seen).toBeLessThan(1);
    }
  }, 60_000);
});

const FADING_LOOK = `transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0, transition_duration = "600ms" }`;

describe("in Chromium, on screen, an element still fading away that a line that resizes its box fades back in 8 ms later turns round in the line's first frame (I-4950, I-4960)", () => {
  test.each([
    ["on a page that keeps up", 0],
    ["on a page 25 ms busy after every frame", 25],
  ])("%s", async (_, busy) => {
    const film = await filmedSwap(SWAPPED(TALL, "[[show guest after 0.008s over 0.3s]]", "", "IRIS:\n    [[hide guest]]\n    <speed=0>Over there.", FADING_LOOK), busy, false, 150);
    const seen = film.map(({ page, shown }, i) => `${i}: ${JSON.stringify({ page, shown })}`).join("\n");
    const starts = film.findIndex(({ page }) => page.line!.name === "TOBY");
    expect(starts, seen).toBeGreaterThan(0);
    expect(film[starts]!.shown.opacity, seen).toBeGreaterThan(0.2);
    const rising = film.slice(starts).filter(({ page }) => page.line!.height < TOBY.height);
    expect(rising.length, seen).toBeGreaterThan(5);
    rising.forEach(({ shown, page }, i) => {
      expect(Math.abs(shown.opacity - page.opacity), seen).toBeLessThan(0.5 / FADE_STEPS);
      expect(shown.opacity, seen).toBeGreaterThanOrEqual(rising[Math.max(0, i - 1)]!.shown.opacity);
    });
    expect(film.at(-1)!.shown.opacity, seen).toBe(1);
  }, 60_000);
});

describe("in Chromium, on screen, an element shown again with `over` while it is still fading away rises from the opacity it has and stays there (I-5021)", () => {
  describe.each([
    ["on a page that keeps up", 0],
    ["on a page 25 ms busy after every frame", 25],
  ])("%s", (_, busy) => {
    test.each([
      ["after a plain hide, by a show at once (I-5015)", "[[hide guest]]", "[[show guest over 0.3s]]"],
      ["after a plain hide, by a show 8 ms later (I-5015)", "[[hide guest]]", "[[show guest after 0.008s over 0.3s]]"],
      ["after a hide with `over`, by a show 8 ms later (I-5017)", "[[hide guest over 1.2s]]", "[[show guest after 0.008s over 0.3s]]"],
      ["after a plain hide, by a show 100 ms later (I-5018)", "[[hide guest]]", "[[show guest after 0.1s over 0.3s]]"],
      ["after a hide with `over`, by a show 100 ms later (I-5017)", "[[hide guest over 1.2s]]", "[[show guest after 0.1s over 0.3s]]"],
    ])("%s", async (_, hide, show) => {
      const film = await filmedSwap(SWAPPED(TALL, show, "", `IRIS:\n    ${hide}\n    <speed=0>Over there.`, FADING_LOOK.replace("600ms", "1200ms")), busy, false, 150);
      const seen = film.map(({ number, page, shown }, i) => `${i} (${number}): ${JSON.stringify({ page, shown })}`).join("\n");
      const starts = film.findIndex(({ page }) => page.line!.name === "TOBY");
      expect(starts, seen).toBeGreaterThan(0);
      const line = film.slice(starts);
      const lowest = Math.min(...line.map(({ page }) => page.opacity));
      const dimmest = Math.min(...line.map(({ shown }) => shown.opacity));
      const turn = line.findIndex(({ shown }) => shown.opacity === dimmest);
      const fading = line.slice(0, turn);
      const rising = line.slice(turn);
      fading.forEach(({ shown, page }, i) => {
        expect(shown.opacity, seen).toBeGreaterThan(0.2);
        expect(shown.opacity, seen).toBeLessThanOrEqual((fading[i - 1] ?? film[starts - 1]!).shown.opacity + 0.005);
        expect(page.opacity, seen).toBeLessThanOrEqual((fading[i - 1] ?? film[starts - 1]!).page.opacity);
      });
      expect(lowest, seen).toBeGreaterThan(0.2);
      expect(lowest, seen).toBeLessThan(0.95);
      rising.forEach(({ shown, page }, i) => {
        const before = rising[Math.max(0, i - 1)]!.shown.opacity;
        expect(shown.opacity, seen).toBeGreaterThanOrEqual(before - 0.005);
        expect(shown.opacity - before, seen).toBeLessThan(0.3);
        if (i > 0) {
          expect(Math.abs(shown.opacity - page.opacity), seen).toBeLessThan(0.5 / FADE_STEPS);
        }
      });
      expect(rising.filter(({ shown }) => shown.opacity === 1).length, seen).toBeGreaterThan(3);
      expect(rising.at(-1)!.shown.opacity, seen).toBe(1);
    }, 60_000);
  });
});

describe("in Chromium, on screen, a picture changed inside an element still fading away that its line shows again later is the new one from the frame the element turns round (I-5016)", () => {
  test.each([
    ["on a page that keeps up, 8 ms later", 0, 0.008],
    ["on a page that keeps up, 100 ms later", 0, 0.1],
    ["on a page 25 ms busy after every frame, 8 ms later", 25, 0.008],
    ["on a page 25 ms busy after every frame, 100 ms later", 25, 0.1],
  ])("%s", async (_, busy, after) => {
    const film = await filmedSwap(SWAPPED(TALL, `[[show guest after ${after}s]] [[show plate plate:shape.small]]`, "", "IRIS:\n    [[hide guest]]\n    <speed=0>Over there.", FADING_LOOK), busy, false, 150);
    const seen = film.map(({ page, shown }, i) => `${i}: ${JSON.stringify({ page, shown })}`).join("\n");
    const starts = film.findIndex(({ page }) => page.line!.name === "TOBY");
    const turns = film.findIndex(({ shown }) => Math.abs(shown.wide - FULL) > 2);
    expect(starts, seen).toBeGreaterThan(0);
    expect(turns, seen).toBeGreaterThanOrEqual(starts);
    expect(film[turns]!.shown.opacity, seen).toBeGreaterThan(0.2);
    const lowest = Math.min(...film.slice(starts).map(({ page }) => page.opacity));
    expect(film[turns]!.page.opacity, seen).toBeCloseTo(lowest, 5);
    for (const { shown } of film.slice(turns)) {
      expect(Math.abs(shown.wide - SMALL), seen).toBeLessThan(1);
    }
    expect(film.at(-1)!.shown.opacity, seen).toBe(1);
  }, 60_000);
});
