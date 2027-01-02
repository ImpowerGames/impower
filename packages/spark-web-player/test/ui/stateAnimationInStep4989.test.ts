// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const STEP_MS = 1000 / 60;

const MOTION_MS = 300;

const HALF_STEP = STEP_MS / MOTION_MS / 2;

const FAR = 180;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [
  { name: "ui_box", data: drawing(shape("speech default", 100) + shape("tall", 40)) },
  { name: "iris", data: drawing(`<rect width="100" height="100" fill="#a03050"/>`) },
  { name: "toby", data: drawing(`<rect width="100" height="100" fill="#3050a0"/>`) },
];

const TALL = `(@speaker(toby)) { (>> frame) { height = "300px" } }`;

const STORY = (sizes: string, iterations: string) => `define character.iris {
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
    marker
    slot { dialogue | action | title | heading | transitional }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

define animation.slide {
  keyframes {
    (from) { translate = "0px 0px" }
    (to) { translate = "${FAR}px 0px" }
  }
  timing { duration = 0.3, easing = "linear", fill = "both"${iterations} }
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
    transition = "layout 0.3s linear"
  }
  (>> marker) {
    position = "absolute"
    right = 0
    top = 0
    width = "20px"
    height = "20px"
    background_color = "red"
  }
  (@speaker(toby)) { (>> marker) { animation = "slide" } }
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
    duration = 0.3
    easing = "linear"
  }
}

scene start
  IRIS:
    [[iris]]
    <speed=0>Follow me.
  TOBY:
    [[toby]]
    <speed=0>Where to?
  IRIS:
    [[iris]]
    <speed=0>Over the wall.
end
`;

interface Painted {
  name: string;
  faded: number;
  slid: number;
}

interface Probe {
  boot(source: string, css: string, pictures: PictureFile[]): Promise<void>;
  rest(): Promise<void>;
  click(): void;
  watch(box: string, sized: string, ms: number): Promise<unknown>;
}

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "state-animation-"));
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

const clicked = async (source: string, busy: number): Promise<{ frames: Painted[]; next: Painted }> => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    await page.evaluate(([source, css, pictures]) => (window as unknown as { styleBendProbe: Probe }).styleBendProbe.boot(source, css, pictures), [source, css, PICTURES] as const);
    const seen = await page.evaluate(
      async ({ busy, far }) => {
        const probe = (window as unknown as { styleBendProbe: Probe }).styleBendProbe;
        const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));
        await probe.rest();
        const old = all(".portrait").find((el) => el.querySelector(".instance"))!;
        const marker = all(".marker")[0]!;
        const see = (): Painted => ({
          name: all(".speakername").filter((el) => !el.closest("[data-leaving]")).map((el) => el.textContent!.trim()).join(""),
          faded: old.isConnected ? 1 - Number(getComputedStyle(old).opacity) : 1,
          slid: (parseFloat(getComputedStyle(marker).translate) || 0) / far,
        });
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
        probe.click();
        await probe.watch(".box", ".frame", 700);
        watching = false;
        await probe.rest();
        probe.click();
        await probe.watch(".box", ".frame", 400);
        return { frames: seen, next: see() };
      },
      { busy, far: FAR },
    );
    expect(errors).toEqual([]);
    return seen;
  } finally {
    await context.close();
  }
};

describe("in Chromium, an animation a line's state selector starts keeps step with the line's fade (I-4989)", () => {
  describe.each([
    ["on a page that keeps up", 0],
    ["on a page 25 ms busy after every frame", 25],
  ])("%s", (_, busy) => {
    test.each([
      ["keeps its box's size", "", ""],
      ["resizes its box", TALL, ""],
      ["starts an animation that never ends", "", `, iterations = "infinite"`],
    ])("where the line %s", async (_, sizes, iterations) => {
      const { frames, next } = await clicked(STORY(sizes, iterations), busy);
      const told = frames.map((frame, i) => `${i}: ${JSON.stringify(frame)}`).join("\n");
      const starts = frames.findIndex(({ faded }) => faded > 0);
      expect(starts, told).toBeGreaterThan(0);
      expect(frames[starts]!.name, told).toBe("TOBY");
      expect(frames.findIndex(({ slid }) => slid > 0), told).toBe(starts);
      const moving = frames.slice(starts).filter(({ faded }) => faded < 1 - 2 * HALF_STEP);
      expect(moving.length, told).toBeGreaterThan(3);
      for (const { faded, slid } of moving) {
        expect(Math.abs(slid - faded), told).toBeLessThan(HALF_STEP);
      }
      if (!iterations) {
        expect(frames.at(-1), told).toMatchObject({ faded: 1, slid: 1 });
      }
      expect(next).toMatchObject({ name: "IRIS", slid: 0 });
    }, 60_000);
  });
});
