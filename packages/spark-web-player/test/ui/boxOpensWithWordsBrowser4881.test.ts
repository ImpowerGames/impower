// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BendSample, PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number, more = "") =>
  `<g data-name="shape.${name}${more}"><path data-name="shape" d="M0,0 L${wide},0 L${wide},100 L0,100Z" fill="#204060"/></g>`;

const PICTURES: PictureFile[] = [{ name: "ui_box", data: drawing(`${shape("speech", 100, " default")}${shape("action", 40)}`) }];

const SPEECH = "ui_box:shape.speech";
const ACTION = "ui_box:shape.action";
const PLAIN = "plain_box";

const story = (lines: string, { styles = "", image = SPEECH } = {}) => `define image.${PLAIN} {
  src = "https://example.com/plain_box.png"
}

override config.ui {
  layouts_initial = { }
}

layout phone {
  text "Phone"
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (>> frame) {
    position = "absolute"
    left = 0
    top = 0
    width = "40em"
    height = "100px"
  }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "${image}"
  (@showing(action)) { image = "${ACTION}" }
}

${styles}

scene start
${lines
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
  outDir = mkdtempSync(join(tmpdir(), "box-opens-"));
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

type Probe = (name: string, ...args: unknown[]) => Promise<any>;

async function played(source: string, work: (probe: Probe) => Promise<void>) {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe: Probe = (name, ...args) =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    await probe("boot", source, css, PICTURES);
    await work(probe);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

const told = (frames: BendSample[][]) =>
  frames
    .map((boxes, i) => `${i}: ${boxes.map((s) => `${s.at} ms ${s.shown || "no picture"} wide=${s.wide} letters=${s.letters}${s.leaving ? " leaving" : ""}`).join(" | ")}`)
    .join("\n");

function expectOpensWith(frames: BendSample[][], shown: string, wide?: number) {
  const closed = frames.findIndex((boxes) => !boxes.some(({ leaving }) => !leaving));
  expect(closed, told(frames)).toBeGreaterThanOrEqual(0);
  const lettered = frames.slice(closed).flatMap((boxes) => boxes.filter(({ letters, leaving }) => letters > 0 && !leaving));
  expect(lettered.length, told(frames)).toBeGreaterThan(5);
  const without = lettered.filter((sample) => sample.shown !== shown || (wide !== undefined && Math.abs(sample.wide - wide) > 1));
  expect(without, told(frames)).toEqual([]);
}

describe("in Chromium, a text box that comes back shows its picture in the frame of the line's first letters (I-4881)", () => {
  test.each([
    ["closed by a `[[close]]` that waits", "[[close textbox wait]]\nSAM: Back again, after a while.", SPEECH, 100],
    ["closed by a row of directives alone", "[[open phone using fade over 0.2s wait]]\nSAM: Back again, after a while.", SPEECH, 100],
    ["that opens on another kind of line, whose picture its style picks", "[[close textbox wait]]\nThey come back, after a while.", ACTION, 40],
  ])("%s", async (_, lines, shown, wide) => {
    await played(story(`SAM: Hello there.\n${lines}\nSAM: Bye.`), async (probe) => {
      expectOpensWith(await probe("advance", ".box", ".frame", 900), shown, wide);
      expect(await probe("recordOf", ".box")).toEqual([shown]);
    });
  }, 60_000);

  test("on every reopening", async () => {
    const again = "[[close textbox wait]]\nSAM: Back again, after a while.";
    await played(story(`SAM: Hello there.\n${again}\n${again}\n${again}`), async (probe) => {
      for (let i = 0; i < 3; i += 1) {
        expectOpensWith(await probe("advance", ".box", ".frame", 900), SPEECH, 100);
      }
    });
  }, 60_000);

  test("with a picture that is a plain file, not drawn in layers", async () => {
    await played(story("SAM: Hello there.\n[[close textbox wait]]\nSAM: Back again, after a while.", { image: PLAIN }), async (probe) => {
      expectOpensWith(await probe("advance", ".box", ".frame", 900), PLAIN);
    });
  }, 60_000);

  test("when its layout fades in", async () => {
    const styles = `override style.textbox {
  opacity = 1
  transition = "opacity 0.2s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}`;
    await played(story("SAM: Hello there.\n[[close textbox wait]]\nSAM: Back again, after a while.", { styles }), async (probe) => {
      expectOpensWith(await probe("advance", ".box", ".frame", 1200), SPEECH, 100);
    });
  }, 60_000);
});

describe("in Chromium, a text box that comes back while it is still leaving turns round with its picture (I-4881, I-3805)", () => {
  const LEAVES = `opacity = 1
  transition = "opacity 1s linear"
  (@hide) { opacity = 0 }`;
  const ARRIVES = "(@initial) { opacity = 0 }";

  test.each([
    ["on the kind of line it left on", "SAM: Back again, after a while.", SPEECH, 100, ARRIVES],
    ["on another kind of line, whose picture its style picks", "They come back, after a while.", ACTION, 40, ARRIVES],
    ["whose style names a way to leave and none to arrive", "SAM: Back again, after a while.", SPEECH, 100, ""],
  ])("%s", async (_, line, shown, wide, arrives) => {
    const styles = `override style.textbox {\n  ${LEAVES}\n  ${arrives}\n}`;
    await played(story(`SAM: Hello there.\n[[close textbox]] >\n${line}`, { styles }), async (probe) => {
      const left = (await probe("advance", ".box", ".textbox", 200)).at(-1) as BendSample[];
      expect(left.map(({ leaving }) => leaving), told([left])).toEqual([true]);
      expect(left[0]!.opacity, told([left])).toBeGreaterThan(0.6);
      await probe("click");
      const frames: BendSample[][] = await probe("watch", ".box", ".textbox", 1300);
      expect(frames.filter((boxes) => boxes.length !== 1), told(frames)).toEqual([]);
      const back = frames.flat().filter(({ leaving }) => !leaving);
      expect(back[0]!.opacity, told(frames)).toBeGreaterThan(0.4);
      expect(back[0]!.opacity < 1, told(frames)).toBe(arrives !== "");
      expect(back.at(-1)!.opacity, told(frames)).toBe(1);
      expect(back.filter(({ letters }) => letters > 0).length, told(frames)).toBeGreaterThan(5);
      expect(back.filter((sample) => sample.shown !== shown || Math.abs(sample.wide - wide) > 1), told(frames)).toEqual([]);
    });
  }, 60_000);
});
