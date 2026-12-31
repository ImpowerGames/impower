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

const story = (lines: string, waitsOn: "frame" | "slot" = "frame", leaves = "0.2s") => `override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame${waitsOn === "frame" ? " #swap=wait" : ""} {
    slot${waitsOn === "slot" ? " #swap=wait" : ""} { dialogue | action | title | heading | transitional | exchange_part }
  }
}

replace layout dialogue {
  box { image }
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
  image = "${SPEECH}"
  (@showing(action)) { image = "${ACTION}" }
}

override style.action {
  opacity = 1
  transition = "opacity ${leaves} linear"
  (@hide) { opacity = 0 }
}

scene start
${lines
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "waiting-box-"));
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

function expectShowsWithWords(frames: BendSample[][]) {
  const lettered = frames.flat().filter(({ letters, leaving, at }) => at > 0 && letters > 0 && !leaving);
  expect(lettered.length, told(frames)).toBeGreaterThan(5);
  expect(
    lettered.filter(({ shown, wide }) => shown !== SPEECH || Math.abs(wide - 100) > 1),
    told(frames),
  ).toEqual([]);
}

describe("in Chromium, a page that waits for the page before it comes in with the picture its own line gives its box (I-4917)", () => {
  test.each(["frame", "slot"] as const)("where the %s waits", async (waitsOn) => {
    await played(story("They wait.\nSAM: Hello there, after a while.\nSAM: Bye.", waitsOn), async (probe) => {
      expectShowsWithWords(await probe("advance", ".box", ".frame", 900));
      expect(await probe("recordOf", ".box")).toEqual([SPEECH]);
    });
  }, 60_000);

  test("on every such turn", async () => {
    await played(story("They wait.\nSAM: Hello there.\nThey wait again.\nSAM: And hello again."), async (probe) => {
      expectShowsWithWords(await probe("advance", ".box", ".frame", 900));
      await probe("advance", ".box", ".frame", 900);
      expectShowsWithWords(await probe("advance", ".box", ".frame", 900));
    });
  }, 60_000);

  test("when a click completes the line while its page still waits", async () => {
    await played(story("They wait.\nSAM: Hello there, after a while.\nSAM: Bye.", "frame", "5s"), async (probe) => {
      let waiting: BendSample[] = (await probe("advance", ".box", ".frame", 50)).at(-1);
      for (let tries = 0; waiting.length === 0 && tries < 40; tries += 1) {
        waiting = (await probe("watch", ".box", ".frame", 50)).at(-1);
      }
      expect(waiting.map(({ letters, leaving }) => ({ letters, leaving })), told([waiting])).toEqual([{ letters: 0, leaving: false }]);
      await probe("click");
      expectShowsWithWords(await probe("watch", ".box", ".frame", 500));
      expect(await probe("recordOf", ".box")).toEqual([SPEECH]);
    });
  }, 60_000);
});
