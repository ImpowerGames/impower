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

const shape = (name: string, from: number, to: number, first = false) =>
  `<g data-name="shape.${name}${first ? " default" : ""}"><path data-name="shape" d="M${from},0 L${to},0 L${to},100 L${from},100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [
  {
    name: "ui_box",
    data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${shape("speech", 0, 100, true)}${shape("action", 30, 70)}${shape("small", 45, 55)}</svg>`,
  },
];

const MORPH = (seconds: number) => `define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = ${seconds}
    easing = "linear"
  }
}
`;

const FRAME = (box: string, bend = 0.3) => `define config.ui {
  layouts_initial = { "textbox" }
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  position = "absolute"
  left = 0
  top = 0
  height = "100px"
  width = "40em"
  transition = "layout 0.2s"
  (@showing(action)) { width = "30em" }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  ${box}
}

${MORPH(bend)}
`;

const CHOICE = `image = "ui_box:shape.speech"
  (@showing(action)) { image = "ui_box:shape.action" }`;

const LINES = `scene start
  SAM: Hello there.
  They leave.
  SAM: Back again.
  They go.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "style-bends-"));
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

type Probe = Record<string, (...args: unknown[]) => unknown>;

async function played(source: string, work: (probe: (name: string, ...args: unknown[]) => Promise<any>, page: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe = (name: string, ...args: unknown[]) =>
      page.evaluate(([name, args]) => (window as unknown as { styleBendProbe: Probe }).styleBendProbe[name as string]!(...(args as unknown[])), [name, args] as const);
    await probe("boot", source, css, PICTURES);
    await work(probe, page);
  } finally {
    await context.close();
  }
}

const told = (frames: BendSample[][]) =>
  frames
    .map((boxes, i) => `${i}: ${boxes.map((s) => `${s.at} ms w=${s.width} ${s.shown} wide=${s.wide} ${s.presence} letters=${s.letters}${s.leaving ? " leaving" : ""}`).join(" | ")}`)
    .join("\n");

const firstWhere = (frames: BendSample[][], test: (sample: BendSample) => boolean) => frames.findIndex(([sample]) => sample !== undefined && test(sample));

describe("in Chromium, a box's picture bends with the frame that holds it (I-3800)", () => {
  test("starts to bend in the first frame the frame's width changes", async () => {
    await played(`${FRAME(CHOICE)}${LINES}`, async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      const [before] = frames[0]!;
      expect(before, told(frames)).toMatchObject({ shown: "ui_box:shape.speech", wide: 100 });
      const sized = firstWhere(frames, (s) => Math.abs(s.width - before!.width) > 0.05);
      const bent = firstWhere(frames, (s) => Math.abs(s.wide - before!.wide) > 0.05);
      expect(sized, told(frames)).toBeGreaterThan(0);
      expect(bent, told(frames)).toBe(sized);
      expect(frames.at(-1)![0]!.shown, told(frames)).toBe("ui_box:shape.action");
      expect(Math.round(frames.at(-1)![0]!.wide), told(frames)).toBe(40);
      expect(await probe("sent")).not.toContain("ui/style-images");
      expect(await probe("recordOf", ".box")).toEqual(["ui_box:shape.action"]);
    });
  }, 60_000);
});
