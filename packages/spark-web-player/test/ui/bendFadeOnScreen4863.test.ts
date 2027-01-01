// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { filmNumbered, type FilmedFrame } from "./harness/numberedFilm";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FULL = 40;

const SMALL = 10;

const STEPS = 18;

const SLOW_STEPS = 60;

const BUSY = 25;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES = [
  { name: "ui_box", data: drawing(shape("full default", FULL) + shape("small", SMALL)) },
  { name: "bunny", data: drawing(`<rect width="100" height="100" fill="#fff"/>`) },
];

const FADES = `transition = "opacity 0.3s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }`;

const SLOW_FADES = `transition = "opacity 0.6s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0, transition_duration = "2s" }`;

const comesBack = (lines: readonly string[]) => lines.some((line) => line.includes("on = "));

const GUEST = (box: Box) => `guest {
    image
    box${box === "clears" || box === "empties" ? " #clear" : ""} { image }
  }`;

type Box = "bends" | "swaps" | "restyles" | "clears" | "empties" | "everything";

const MORPH = (duration: number) => `define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = ${duration}
    easing = "linear"
  }
}

`;

const STORY = (lines: readonly string[], box: Box) => `store on = true

override config.ui {
  layouts_initial = { "main", "stage" }
}

replace layout main {
  content #kind=dialogue #clear { text }
}

replace layout stage {
  ${comesBack(lines) ? `if on then
  ${GUEST(box)}
  end` : GUEST(box)}
}

override style.stage {
  (>> guest) {
    position = "absolute"
    left = 0
    top = 0
    width = "100px"
    height = "100px"
    background_color = "#ffffff"
    opacity = 1
    ${lines.some((line) => line.includes(" with ")) ? "" : comesBack(lines) ? SLOW_FADES : box === "everything" ? FADES.replace("opacity 0.3s", "all 0.3s") : FADES}
  }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  ${box === "empties" ? "" : `image = "ui_box:shape.full"`}
  ${box === "swaps" || box === "clears" || box === "empties" ? "" : `(@initial) { image = "ui_box:shape.small" }
  (@hide) { image = "ui_box:shape.small" }`}
}

${box === "bends" || box === "everything" ? MORPH(comesBack(lines) ? 2 : 0.3) : ""}define animation.slow {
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
  Hello there.
  ${lines.join("\n  ")}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "bend-fade-film-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><script src="page.js"></script></body>`);
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

type How = "click" | "preview" | "hurry" | "return";

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

async function filmed(lines: string[], hides: boolean, how: How, box: Box = "bends"): Promise<FilmedFrame[]> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe = (name: string, ...args: unknown[]): Promise<any> =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    const story = STORY(lines, box);
    await probe("boot", story, css, PICTURES, undefined, how !== "preview");
    if (how === "preview") {
      await probe("preview", lineOf(story, lines[0]!));
    } else if (hides) {
      await probe("advance", ".box", ".guest", 900);
    }
    if (how === "return") {
      await probe("settled", ".box", ".guest");
    }
    await probe("numberFrames", ".box", ".guest", BUSY);
    const played = () =>
      how === "preview"
        ? probe("replay", lineOf(story, lines[0]!), lineOf(story, lines[1]!), ".box", ".guest", 900)
        : how === "hurry"
          ? probe("hurry", ".box", ".guest", 100, 900)
          : how === "return"
            ? probe("turnRound", 0.3, 0.7)
            : probe("advance", ".box", ".guest", 900);
    return await filmNumbered(page, await probe("areaOf", 100), played, () => probe("numbered"));
  } finally {
    await context.close();
  }
}

const told = (frames: FilmedFrame[]) =>
  frames
    .map(({ number, shown, page }) => `#${number}: screen o=${shown.opacity.toFixed(3)} w=${shown.wide.toFixed(1)} | page o=${page.opacity.toFixed(3)} w=${page.wide.toFixed(1)}`)
    .join("\n");

const drawnIn = (frames: readonly FilmedFrame[]) => new Set(frames.map(({ number }) => number)).size;

const SHOWN = "[[open textbox]] [[show guest bunny]] Quietly.";

describe("in Chromium, each frame on screen shows the fade and the bend the page drew for it, while the page is busy (I-4863)", () => {
  test.each([
    ["an element a line hides", [SHOWN, "[[hide guest]] >"], true],
    ["an element a line hides, with its line's words on screen", [SHOWN, "[[hide guest]] <speed=0>Gone."], true],
    ["an element an animation with one keyframe fades, while a box inside it hides", [SHOWN, "[[hide box]] [[hide guest with gone]] >"], true],
    ["an element an animation fades a little later, while a box inside it hides", [SHOWN, "[[hide box]] [[hide guest with gone after 0.1s]] >"], true],
    ["an element an animation fades, while a box inside it shows later", [`${SHOWN} [[hide box]]`, "[[hide guest with gone]] [[show box after 0.1s]] >"], true],
    ["an element a line shows", [SHOWN], false],
    ["an element a line shows later", ["[[show guest bunny after 0.4s]] Quietly."], false],
    ["an element a line hides, when the editor plays that line in Preview", [SHOWN, "[[hide guest]] <speed=0>Gone."], true, "preview" as const],
    ["an element still fading from the line before, while a box inside it hides", [SHOWN, "[[hide guest with slow]] >", "[[hide box]] >"], true, "hurry" as const],
    ["an element a line fades, while a box inside it still hides from the line before", [SHOWN, "[[hide box]] >", "[[hide guest with slow]] >"], true, "hurry" as const],
    ["an element a line hides, whose transition covers every property", [SHOWN, "[[hide guest]] >"], true, "click" as const, "everything" as const],
    ["an element that comes back while the one it takes over from still leaves", [SHOWN, "& on = false", "<speed=0>Gone.", "& on = true", "<speed=0>Back."], true, "return" as const],
  ])("%s", async (_, lines, hides, how: How = "click", box: Box = "bends") => {
    const film = await filmed(lines, hides, how, box);
    const fading = film.filter(({ shown, page }) => shown.opacity > 0.1 && shown.opacity < 0.97 && page.wide > SMALL + 0.5 && page.wide < FULL - 0.5);
    expect(fading.length, told(film)).toBeGreaterThan(3);
    const ahead = fading.filter(({ shown, page }) => Math.abs(shown.opacity - page.opacity) > 0.5 / (how === "return" ? SLOW_STEPS : STEPS));
    expect(ahead.length, told(fading)).toBe(0);
    const behind = fading.filter(({ shown, page }) => Math.abs(shown.wide - page.wide) > (0.5 * (FULL - SMALL)) / STEPS);
    expect(behind.length, told(fading)).toBe(0);
    if (how === "return") {
      const drawn = film.map(({ page }) => page.opacity);
      const turn = drawn.indexOf(Math.min(...drawn));
      expect(drawn[turn], told(film)).toBeGreaterThan(0.1);
      expect(drawn[turn], told(film)).toBeLessThan(0.7);
      expect(drawn.at(-1), told(film)).toBe(1);
      expect(drawnIn(fading.filter((frame) => film.indexOf(frame) < turn)), told(film)).toBeGreaterThan(3);
      expect(drawnIn(fading.filter((frame) => film.indexOf(frame) > turn)), told(film)).toBeGreaterThan(3);
    }
  }, 60_000);
});

const SLOW_FADE_STEPS = 60;

describe("in Chromium, each frame on screen shows the fade the page drew for it from a picture's change in one frame on, while the page is busy (I-4942)", () => {
  test.each([
    ["a picture swapped as its element's fade starts", [SHOWN, "[[hide guest with gone]] [[show box ui_box:shape.small]] >"], SMALL],
    ["a picture swapped during its element's fade", [SHOWN, "[[hide guest with gone]] [[show box ui_box:shape.small after 0.12s]] >"], SMALL],
    ["a picture swapped while its element still fades from the line before", [SHOWN, "[[hide guest with slow]] >", "[[show box ui_box:shape.small]] >"], SMALL, "hurry" as const],
    ["a picture hidden while its element still fades from the line before", [SHOWN, "[[hide guest with slow]] >", "[[hide box]] >"], 0, "hurry" as const],
    ["a fade that starts while the line before still has a swap to come", [SHOWN, "[[show box ui_box:shape.small after 0.4s]] >", "[[hide guest with slow]] >"], SMALL, "hurry" as const],
    ["a picture swapped with a shake while its element still fades from the line before", [SHOWN, "[[hide guest with slow]] >", "[[show box ui_box:shape.small with shake]] >"], SMALL, "hurry" as const],
    ["a picture the next line clears while its element still fades", [`${SHOWN} [[show box ui_box:shape.small]]`, "[[hide guest with slow]] >", "Next."], FULL, "hurry" as const, "clears" as const],
    ["a picture cleared by the line that starts its element's fade", [`${SHOWN} [[show box ui_box:shape.small]]`, "[[hide guest with gone]] <speed=0>Gone."], 0, "click" as const, "empties" as const],
    ["a picture cleared by the line that hides its element", [`${SHOWN} [[show box ui_box:shape.small]]`, "[[hide guest]] <speed=0>Gone."], 0, "click" as const, "empties" as const],
    ["a picture its element's style swaps as the element hides", [SHOWN, "[[hide guest]] >"], SMALL, "click" as const, "restyles" as const],
  ])("%s", async (_, lines, becomes, how: How = "click", box: Box = "swaps") => {
    const film = await filmed(lines, true, how, box);
    const changed = ({ page }: FilmedFrame) => Math.abs(page.wide - becomes) < 0.5;
    const swapped = film.findIndex(changed);
    expect(swapped, told(film)).toBeGreaterThan(0);
    const visible = film.filter(({ shown }, i) => (how === "click" || i >= swapped) && shown.opacity > 0.1 && shown.opacity < 0.97);
    expect(drawnIn(visible.filter(changed)), told(film)).toBeGreaterThan(2);
    const steps = lines.some((line) => line.includes("with slow")) ? SLOW_FADE_STEPS : STEPS;
    const ahead = visible.filter(({ shown, page }) => Math.abs(shown.opacity - page.opacity) > 0.5 / steps);
    expect(ahead.length, told(visible)).toBe(0);
    const behind = visible.filter(({ shown, page }) => Math.abs(shown.wide - page.wide) > 1);
    expect(behind.length, told(visible)).toBe(0);
  }, 60_000);
});

describe("in Chromium, a fade runs with the page only beside a picture that changes in one frame (I-4942)", () => {
  test.each([
    ["a line that fades an element out", [SHOWN, "[[hide guest with slow]] >"], false],
    ["a line that fades an element out later", [SHOWN, "[[hide guest with slow after 0.05s]] >"], false],
    ["a line that fades an element in", [`${SHOWN} [[hide guest]]`, "[[show guest with fadein]] >"], false],
    ["a line that dissolves a picture inside the element it fades", [SHOWN, "[[hide guest with slow]] [[show box ui_box:shape.small using fade]] >"], false],
    ["a line that swaps a picture inside the element it fades", [SHOWN, "[[hide guest with slow]] [[show box ui_box:shape.small]] >"], true],
  ])("%s", async (_, lines, ticked) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
    try {
      const page = await context.newPage();
      await page.goto(pathToFileURL(join(outDir, "page.html")).href);
      await page.waitForFunction(() => "styleBendProbe" in window);
      const fades = await page.evaluate(
        async ([story, css, pictures]) => {
          const probe = (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => Promise<unknown>> }).styleBendProbe;
          await probe["boot"]!(story, css, pictures, undefined, true);
          await probe["advance"]!(".box", ".guest", 900);
          await probe["advance"]!(".box", ".guest", 200);
          return probe["fadesOf"]!(".guest") as unknown as { ticked: boolean }[];
        },
        [STORY(lines, "swaps"), css, PICTURES] as const,
      );
      expect(fades.length).toBeGreaterThan(0);
      expect(fades.every((fade) => fade.ticked === ticked), JSON.stringify(fades)).toBe(true);
    } finally {
      await context.close();
    }
  }, 60_000);
});
