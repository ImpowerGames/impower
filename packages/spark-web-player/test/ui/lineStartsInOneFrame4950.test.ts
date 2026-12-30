// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BendSample, PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [
  { name: "ui_box", data: drawing(shape("speech default", 100) + shape("tall", 40)) },
  { name: "iris", data: drawing(`<rect width="100" height="100" fill="#a03050"/>`) },
  { name: "toby", data: drawing(`<rect width="100" height="100" fill="#3050a0"/>`) },
];

const TALL = `(@speaker(toby)) { height = "300px" }`;

const STORY = (bends: string, sizes: string, words = "<speed=0>Where to?") => `define character.iris {
  name = "IRIS"
}

define character.toby {
  name = "TOBY"
}

define config.ui {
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

define style.actor {
  position = "absolute"
  top = 0
  left = 0
  width = "100px"
  height = "100px"
}

override style.stage {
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
}

define style.frame {
  position = "relative"
  width = "300px"
  height = "100px"
  color = "rgb(0, 0, 0)"
  transition = "layout 0.3s linear, letter-spacing 0.3s linear"
  (@speaker(toby)) { color = "rgb(0, 0, 200)" }
  letter_spacing = "0px"
  (@speaker(toby)) { letter_spacing = "6px" }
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

type Act = "click" | "pause" | "step back" | "stop";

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

  test("gives way to the next line", async () => {
    await held(
      "click",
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
