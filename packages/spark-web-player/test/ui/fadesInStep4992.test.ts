// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { filmNumbered, type FilmedFrame } from "./harness/numberedFilm";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FULL = 40;

const SMALL = 10;

const SUBPIXEL_CLIP = 2;

const BUSY = 25;

const HOVERS = 4;

const HOVER_STEPS = 18;

const SLOW_STEPS = 60;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const shape = (name: string, wide: number) =>
  `<g data-name="shape.${name}"><path data-name="shape" d="M${50 - wide / 2},0 L${50 + wide / 2},0 L${50 + wide / 2},100 L${50 - wide / 2},100Z" fill="#204060"/></g>`;

const PICTURES = [
  { name: "ui_box", data: drawing(shape("full default", FULL) + shape("small", SMALL)) },
  { name: "bunny", data: drawing(`<rect width="100" height="100" fill="#fff"/>`) },
];

const FRONT = `define config.ui {
  layouts_initial = { "main", "stage" }
}

layout main {
  content #kind=dialogue #clear { text }
}
`;

const GUEST = `position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  background_color = "#ffffff"
  opacity = 1`;

const STRIPE = `position = "absolute"
  left = "30px"
  top = 0
  width = "40px"
  height = "100px"`;

const DARK = `background_color = "#204060"`;

const SHOWN = "[[open textbox]] [[show guest bunny]] Quietly.";

const HOVERED = (bends: boolean) => `${FRONT}
layout stage {
  guest {
    image
    box { image }
  }
}

define style.guest {
  ${GUEST}
  pointer_events = "auto"
  transition = "opacity 0.3s linear"
  (@hovered) { opacity = 0 }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "ui_box:shape.full"
  ${bends ? `(@initial) { image = "ui_box:shape.small" }` : ""}
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 6
    easing = "linear"
  }
}

scene start
  Hello there.
  ${SHOWN}
end
`;

const PLAIN = (lines: readonly string[]) => `store flag = ${!lines.includes("& flag = true")}

${FRONT}
layout stage {
  guest {
    image
    bar
    if flag then
      ${lines.some((line) => line.includes("wrap")) ? "wrap { plain }" : "plain"}
    end
  }
  other
}

define style.guest {
  ${GUEST}
}

define style.other {
  position = "absolute"
  left = "200px"
  top = 0
  width = "100px"
  height = "100px"
  ${DARK}
}

define style.bar {
  ${STRIPE}
  ${lines.some((line) => line.includes("animate bar")) ? DARK : ""}
}

define style.wrap {
  ${lines.some((line) => line.includes("hidden")) ? `visibility = "hidden"` : `display = "contents"`}
}

define style.plain {
  ${STRIPE}
  ${lines.some((line) => line.includes("flag")) ? DARK : ""}
  ${lines.some((line) => line.includes("unseen")) ? "opacity = 0" : ""}
  ${lines.some((line) => line.includes("hidden")) ? `visibility = "visible"` : ""}
  ${lines.some((line) => line.includes("slowly")) ? `transition = "opacity 1s linear"
  (@initial) { opacity = 0 }` : ""}
}

define animation.wipe {
  keyframes = { { clip_path = "inset(0 0 0 0)" }, { clip_path = "inset(0 50% 0 50%)" } }
  timing {
    duration = 1
    easing = "linear"
    fill = "both"
  }
}

define animation.shift {
  keyframes = { { transform = "none" }, { transform = "translateY(20px)" } }
  timing {
    duration = 1
    easing = "linear"
  }
}

define animation.slow {
  keyframes = { { opacity = 0 } }
  timing {
    duration = 1
    easing = "linear"
  }
}

scene start
  Hello there.
  ${SHOWN}
  ${lines.join("\n  ")}
end
`;

const PAGED = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout main {
  content #kind=dialogue #clear { text }
}

layout phone {
  guest {
    stream.thread #advance=auto #pause=0.2s #replace=run #swap=wait {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
  }
}

define style.guest {
  position = "absolute"
  left = 0
  top = 0
  width = "300px"
  height = "300px"
  background_color = "#ffffff"
  pointer_events = "auto"
  transition = "opacity 5s linear"
  (@hovered) { opacity = 0.2 }
}

define style.bubble {
  background_color = "#204060"
  transition = "opacity 0.6s linear"
  (@hide) { opacity = 0 }
}

scene start
  Hello there.
  [[open phone]] >
  MIA [receive]: one
  MIA [receive]: two
  SAM [send]: reply >
  MIA [receive]: three >
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "fades-in-step-"));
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

type Probe = (name: string, ...args: unknown[]) => Promise<any>;

async function played<T>(story: string, run: (page: Page, probe: Probe) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe: Probe = (name, ...args) =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    await probe("boot", story, css, PICTURES, undefined, true);
    return await run(page, probe);
  } finally {
    await context.close();
  }
}

const untilDrawn = (page: Page, low: { opacity?: number; wide?: number }, high: { opacity?: number } = {}) =>
  page.waitForFunction(
    ([low, high]) => {
      const last = (window as unknown as { styleBendProbe: { numbered(): { opacity: number; wide: number }[] } }).styleBendProbe.numbered().at(-1);
      return !!last && last.opacity >= (low.opacity ?? 0) && last.opacity <= (high.opacity ?? 1) && last.wide >= (low.wide ?? -1);
    },
    [low, high] as const,
    { timeout: 20_000 },
  );

const told = (frames: FilmedFrame[]) =>
  frames
    .map(({ number, shown, page }) => `#${number}: screen o=${shown.opacity.toFixed(3)} w=${shown.wide.toFixed(1)} | page o=${page.opacity.toFixed(3)} w=${page.wide.toFixed(1)}`)
    .join("\n");

const drawnIn = (frames: readonly FilmedFrame[]) => new Set(frames.map(({ number }) => number)).size;

const visible = ({ shown }: FilmedFrame) => shown.opacity > 0.1 && shown.opacity < 0.97;

const outOfStep = (frames: readonly FilmedFrame[], steps: number) => frames.filter(({ shown, page }) => Math.abs(shown.opacity - page.opacity) > 0.5 / steps);

const outOfShape = (frames: readonly FilmedFrame[]) => frames.filter(({ shown, page }) => Math.abs(shown.wide - page.wide) > 1);

const hover = async (page: Page, times: number) => {
  for (let i = 0; i < times; i += 1) {
    await page.mouse.move(40, 40);
    await untilDrawn(page, {}, { opacity: 0 });
    await page.mouse.move(400, 400);
    await untilDrawn(page, { opacity: 1 });
  }
};

describe("in Chromium, each frame on screen shows the fade and the change beside it as the page drew them, while the page is busy (I-4992)", () => {
  test("a fade the pointer starts around a box that is already bending (I-4941)", async () => {
    const film = await played(HOVERED(true), async (page, probe) => {
      await page.mouse.move(400, 400);
      await probe("rest");
      await probe("numberFrames", ".box", ".guest", BUSY);
      return filmNumbered(
        page,
        await probe("areaOf", 100),
        async () => {
          const watched = probe("advance", ".box", ".guest", 4500);
          await untilDrawn(page, { opacity: 1, wide: SMALL + 1 });
          await hover(page, HOVERS);
          await watched;
        },
        () => probe("numbered"),
      );
    });
    const fading = film.filter((frame) => visible(frame) && frame.page.wide > SMALL + 0.5 && frame.page.wide < FULL - 0.5);
    expect(drawnIn(fading), told(film)).toBeGreaterThan(4 * HOVERS);
    expect(told(outOfStep(fading, HOVER_STEPS))).toBe("");
    expect(told(outOfShape(fading))).toBe("");
  }, 90_000);

  test.each([
    ["a fade around an element an animation wipes (I-4982)", ["[[hide guest with slow]] [[animate bar with wipe]] >"], ({ page }: FilmedFrame) => page.wide > 1 && page.wide < FULL - 1],
    ["a fade around a plain element its line removes (I-4983)", ["[[animate guest with slow]]", "& flag = false", "<speed=0>Gone."], ({ page }: FilmedFrame) => page.wide === 0],
    ["a fade still running as the next line removes a plain element in it (I-4983)", ["[[animate guest with slow]] >", "& flag = false", "<speed=0>Gone."], ({ page }: FilmedFrame) => page.wide === 0, true],
    ["a fade around a plain element its line adds", ["[[animate guest with slow]]", "& flag = true", "<speed=0>Here."], ({ page }: FilmedFrame) => page.wide === FULL],
    ["a fade still running as the next line adds a plain element in it", ["[[animate guest with slow]] >", "& flag = true", "<speed=0>Here."], ({ page }: FilmedFrame) => page.wide === FULL, true],
  ])("%s", async (_, lines, changed, hurries = false) => {
    const film = await played(PLAIN(lines), async (page, probe) => {
      await probe("advance", ".guest", ".guest", 300);
      await probe("numberFrames", ".guest", ".guest", BUSY, lines.some((line) => line.includes("flag")) ? ".plain" : ".bar");
      return filmNumbered(page, await probe("areaOf", 100), () => (hurries ? probe("hurry", ".guest", ".guest", 100, 1300) : probe("advance", ".guest", ".guest", 1400)), () => probe("numbered"));
    });
    const fading = film.filter((frame) => visible(frame) && changed(frame));
    expect(drawnIn(fading), told(film)).toBeGreaterThan(4);
    expect(told(outOfStep(fading, SLOW_STEPS))).toBe("");
    expect(told(outOfShape(fading.filter(({ page }) => page.wide === FULL || page.wide <= FULL - SUBPIXEL_CLIP)))).toBe("");
  }, 60_000);
});

describe("in Chromium, a fade runs with the page only beside a change the page draws (I-4992)", () => {
  test.each([
    ["a line that only fades an element", ["[[animate guest with slow]] >"], false],
    ["a line that moves an element inside the one it fades", ["[[animate guest with slow]] [[animate bar with shift]] >"], false],
    ["a line that wipes an element outside the one it fades", ["[[animate guest with slow]] [[animate other with wipe]] >"], false],
    ["a line that wipes an element inside the one it fades", ["[[animate guest with slow]] [[animate bar with wipe]] >"], true],
    ["a line that removes an element inside the one it fades", ["[[animate guest with slow]]", "& flag = false", "<speed=0>Gone."], true],
    ["a line that removes a wrapper without a box of its own", ["[[animate guest with slow]]", "& flag = false", "<speed=0>The wrap is gone."], true],
    ["a line that removes an element nobody could see", ["[[animate guest with slow]]", "& flag = false", "<speed=0>The unseen is gone."], false],
    ["a line that adds an element inside the one it fades", ["[[animate guest with slow]]", "& flag = true", "<speed=0>Here."], true],
    ["a line that adds a hidden wrapper with an element that shows", ["[[animate guest with slow]]", "& flag = true", "<speed=0>The hidden wrap is here."], true],
    ["a line that adds an element nobody can see", ["[[animate guest with slow]]", "& flag = true", "<speed=0>The unseen is here."], false],
    ["a line that adds an element that fades in", ["[[animate guest with slow]]", "& flag = true", "<speed=0>It comes slowly."], false],
  ])("%s", async (_, lines, ticked) => {
    const fades = await played(PLAIN(lines), async (_page, probe) => {
      await probe("advance", ".guest", ".guest", 300);
      await probe("advance", ".guest", ".guest", 200);
      return (await probe("fadesOf", ".guest")) as { ticked: boolean }[];
    });
    expect(fades.length).toBeGreaterThan(0);
    expect(fades.every((fade) => fade.ticked === ticked), JSON.stringify(fades)).toBe(true);
  }, 60_000);

  test("a fade the pointer starts before a stream shows its next page", async () => {
    const seen = await played(PAGED, async (page, probe) => {
      await page.mouse.move(600, 400);
      await probe("advance", ".guest", ".guest", 1500);
      await probe("advance", ".guest", ".guest", 1500);
      await page.mouse.move(100, 110);
      const watched = probe("advance", ".guest", ".guest", 1500);
      await page.waitForSelector("#game-ui [data-sd-staged]", { state: "attached" });
      const before = (await probe("fadesOf", ".guest")) as { ticked: boolean }[];
      await page.waitForFunction(() => !document.querySelector("#game-ui [data-sd-staged]"));
      await watched;
      return { before, after: (await probe("fadesOf", ".guest")) as { ticked: boolean }[] };
    });
    expect(seen).toEqual({ before: [{ ticked: false }], after: [{ ticked: true }] });
  }, 60_000);

  test("a fade the pointer starts around a box that is still", async () => {
    const fades = await played(HOVERED(false), async (page, probe) => {
      await page.mouse.move(400, 400);
      await probe("advance", ".box", ".guest", 300);
      await probe("numberFrames", ".box", ".guest");
      const watched = probe("watch", ".box", ".guest", 600);
      await page.mouse.move(40, 40);
      await untilDrawn(page, { opacity: 0.01 }, { opacity: 0.9 });
      const seen = (await probe("fadesOf", ".guest")) as { ticked: boolean }[];
      await watched;
      return seen;
    });
    expect(fades.length).toBeGreaterThan(0);
    expect(fades.every((fade) => !fade.ticked), JSON.stringify(fades)).toBe(true);
  }, 60_000);
});
