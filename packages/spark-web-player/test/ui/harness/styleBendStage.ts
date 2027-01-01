import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { expect } from "vitest";
import type { BendSample, PictureFile } from "./styleBendPage";
import { VM_IN_PAGE } from "./vmInPage";

export const SHAPES = { speech: 100, action: 40, small: 10 };

export type Shape = keyof typeof SHAPES;

export const picture = (shape: Shape) => `ui_box:shape.${shape}`;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

export const PICTURES: PictureFile[] = [
  {
    name: "ui_box",
    data: drawing(
      Object.entries(SHAPES)
        .map(([name, wide], i) => {
          const from = (100 - wide) / 2;
          return `<g data-name="shape.${name}${i === 0 ? " default" : ""}"><path data-name="shape" d="M${from},0 L${100 - from},0 L${100 - from},100 L${from},100Z" fill="#204060"/></g>`;
        })
        .join(""),
    ),
  },
  { name: "bunny", data: drawing(`<rect width="100" height="100" fill="#fff"/>`) },
];

export const MORPH = (seconds: number) => `define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = ${seconds}
    easing = "linear"
  }
}
`;

export const FRAME = (box: string, bend = 0.3, frame = "") => `override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  top = 0
  (>> frame) {
    position = "absolute"
    left = 0
    top = 0
    height = "100px"
    width = "40em"
    transition = "layout 0.2s"
    ${frame}
  }
  (@showing(action)) { (>> frame) { width = "30em" } }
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

export const CHOICE = `image = "${picture("speech")}"
  (@showing(action)) { image = "${picture("action")}" }`;

export const FADES = `opacity = 1
  transition = "opacity 0.3s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }`;

export const FOLDS = `(@initial) { image = "${picture("small")}" }
  (@hide) { image = "${picture("small")}" }`;

export const GUEST = (...lines: string[]) => `override config.ui {
  layouts_initial = { "main", "stage" }
}

replace layout main {
  content #kind=dialogue #clear { text }
}

replace layout stage {
  guest {
    image
    box { image }
  }
}

override style.stage {
  (>> guest) {
    position = "absolute"
    left = 0
    top = 0
    width = "100px"
    height = "100px"
    ${FADES}
  }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "${picture("action")}"
  ${FOLDS}
}

${MORPH(0.3)}

scene start
  Hello there.
  ${lines.join("\n  ")}
end
`;

export type Probe = (name: string, ...args: unknown[]) => Promise<any>;

export class BendStage {
  protected constructor(
    protected readonly _dir: string,
    protected readonly _browser: Browser,
    readonly css: string,
  ) {}

  static async open(): Promise<BendStage> {
    const dir = mkdtempSync(join(tmpdir(), "style-bends-"));
    await build({
      entryPoints: [resolve(__dirname, "styleBendPage.ts")],
      bundle: true,
      define: VM_IN_PAGE,
      format: "iife",
      outfile: join(dir, "page.js"),
      loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
      logLevel: "silent",
    });
    writeFileSync(join(dir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
    const css = readFileSync(resolve(__dirname, "../../../src/spark-web-player.css"), "utf8");
    return new BendStage(dir, await chromium.launch(), css);
  }

  async close(): Promise<void> {
    await this._browser.close();
    rmSync(this._dir, { recursive: true, force: true });
  }

  async played(source: string, work: (probe: Probe, page: Page) => Promise<void>, play = true): Promise<void> {
    const context = await this._browser.newContext({ viewport: { width: 640, height: 480 } });
    try {
      const page = await context.newPage();
      page.on("pageerror", (error) => console.error(error.message));
      await page.goto(pathToFileURL(join(this._dir, "page.html")).href);
      await page.waitForFunction(() => "styleBendProbe" in window);
      const probe: Probe = (name, ...args) =>
        page.evaluate(
          ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
          [name, args] as const,
        );
      await probe("boot", source, this.css, PICTURES, undefined, play);
      await work(probe, page);
    } finally {
      await context.close();
    }
  }
}

export const told = (frames: BendSample[][]) =>
  frames
    .map((boxes, i) =>
      [
        `${i}:`,
        boxes
          .map((s) => `${s.at} ms drawn=${s.drawn} w=${s.width} ${s.shown} wide=${s.wide} ${s.presence} o=${s.opacity.toFixed(2)} letters=${s.letters}${s.unfitted ? ` unfitted=${s.unfitted}` : ""}${s.leaving ? " leaving" : ""}`)
          .join(" | "),
      ].join(" "),
    )
    .join("\n");

export const firstWhere = (frames: BendSample[][], test: (sample: BendSample) => boolean) =>
  frames.findIndex(([sample]) => sample !== undefined && test(sample));

export const reads = (sample: BendSample | undefined, shape: Shape) =>
  sample?.shown === picture(shape) && Math.abs(sample.wide - SHAPES[shape]) < 1;

const FIRST_STEP_MS = 1000 / 60;

export function expectStartsToBend(frames: BendSample[][], seen: (sample: BendSample) => boolean, [from, to]: readonly [Shape, Shape], bendMs: number) {
  const first = frames.findIndex((boxes) => boxes.some(seen));
  expect(first, told(frames)).toBeGreaterThan(0);
  const { wide, drawn } = frames[first]!.find(seen)!;
  const travel = SHAPES[to] - SHAPES[from];
  const moved = (wide - SHAPES[from]) * Math.sign(travel);
  const unseenFor = Math.max(drawn - frames[first - 1]![0]!.drawn, FIRST_STEP_MS);
  expect(moved, told(frames)).toBeGreaterThan(-1);
  expect(moved, told(frames)).toBeLessThan((Math.abs(travel) * unseenFor) / bendMs + 1);
}

export const widths = (frames: BendSample[][]) => new Set(frames.map(([sample]) => sample!.width)).size;

export async function expectEnds(probe: Probe, frames: BendSample[][], shape: Shape) {
  const boxes = frames.at(-1)!;
  expect(boxes, told(frames)).toHaveLength(1);
  expect(reads(boxes[0], shape), told(frames)).toBe(true);
  expect(await probe("recordOf", ".box")).toEqual([picture(shape)]);
}

export function expectBendsWithSize(frames: BendSample[][]) {
  const [before] = frames[0]!;
  const sized = firstWhere(frames, (s) => Math.abs(s.width - before!.width) > 0.05);
  const bent = firstWhere(frames, (s) => Math.abs(s.wide - before!.wide) > 0.05);
  expect(sized, told(frames)).toBeGreaterThan(0);
  expect(bent, told(frames)).toBe(sized);
  expect(widths(frames), told(frames)).toBeGreaterThan(5);
}
