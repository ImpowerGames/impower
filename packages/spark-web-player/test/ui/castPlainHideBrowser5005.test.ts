// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Frame, Look } from "./harness/pictureOpacityPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const CAST = "cast { template.actor { portrait { image } } }";

const TALKING_CAST = "cast { template.actor { portrait { image } content #kind=dialogue #clear { text } } }";

const TWO_PICTURES = "cast { template.actor { portrait { image } prop { image } } }";

const fading = (name: string, layout = "stage") => `override style.${layout} {
  (>> ${name}) {
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}
`;

const FADES = fading("portrait") + fading("actor");

const story = (portrait: string, lines: string[], styles = "") => `override config.ui {
  layouts_initial = { }
}

define character.mia {
  name = "MIA"
}

define image.mia {
  src = "https://example.com/mia.png"
}

replace layout stage {
  ${portrait}
}
replace layout main {
  content #kind=dialogue #clear { text }
  content #kind=action #clear { text }
  speakername #clear { text }
}

${styles}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "cast-plain-hide-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/pictureOpacityPage.ts")],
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

const call = <T>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).pictureProbe[name](...args), { name, args }) as Promise<T>;

async function open<T>(source: string, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    await call(page, "boot", source, css, true);
    return await run(page);
  } finally {
    await context.close();
  }
}

const drawnOf = (looks: Look[]) => Math.max(0, ...looks.map(({ drawn }) => drawn));

const tell = (frames: Frame[]) =>
  frames.map(({ at, looks }) => `${Math.round(at)} ms ${looks.map((l) => `[${l.pictures}] ${l.drawn}`).join(" | ")}`).join("\n");

const drawnBetween = (frames: Frame[], from: number, to: number): number[] => {
  const drawn = frames.filter(({ at }) => at >= from && at <= to).map(({ looks }) => drawnOf(looks));
  expect(drawn.length, `from ${from} to ${to} ms: ${tell(frames)}`).toBeGreaterThan(3);
  return drawn;
};

const SHOWING = "MIA: [[show portrait mia]] Follow me.";

describe("in Chromium, a plain hide of a cast's picture that a timed hide still fades (I-5005)", () => {
  const OVER = "[[hide portrait over 4s]] Quietly.";
  const PLAIN = "[[hide portrait]] Nobody sees.";
  const BOTH_SHOWN = "MIA: [[show portrait mia]] [[show prop mia]] Follow me.";
  const ONE_LEVEL = "cast { template.portrait { image } }";
  const LEAVES_MS = 300;

  const expectFadesOn = (frames: Frame[], before: number, fades = 1) => {
    const told = tell(frames);
    const drawn = frames.map(({ at, looks }) => ({ at, drawn: drawnOf(looks) }));
    const gone = drawn.findIndex((frame) => frame.drawn === 0);
    expect(gone, told).toBeGreaterThan(5);
    expect(drawn.slice(gone).every((frame) => frame.drawn === 0), told).toBe(true);
    drawn.slice(0, gone + 1).forEach((frame, i) => {
      const was = drawn[i - 1] ?? { at: frame.at, drawn: before };
      expect(frame.drawn, told).toBeLessThanOrEqual(was.drawn + 0.001);
      expect(was.drawn - frame.drawn, told).toBeLessThan(((frame.at - was.at) / LEAVES_MS) * 2 * fades + 0.05);
    });
    expect(drawn[gone]!.at, told).toBeLessThan(LEAVES_MS + 150);
  };

  test.each([
    ["the picture inside the card", CAST, [SHOWING, OVER, PLAIN], fading("portrait")],
    ["the picture that is the card", ONE_LEVEL, [SHOWING, OVER, PLAIN], fading("portrait")],
    ["the picture and the card", CAST, [SHOWING, OVER, PLAIN], FADES],
    ["the picture, hidden by the character's name", CAST, [SHOWING, OVER, "[[hide mia]] Nobody sees."], fading("portrait")],
    ["the picture, whose timed hide has not begun", CAST, [SHOWING, "[[hide portrait after 4s]] Quietly.", PLAIN], fading("portrait")],
    ["the picture of a card that its words keep", TALKING_CAST, [SHOWING, "MIA: [[hide portrait over 4s]] Goodbye.", "MIA: [[hide portrait]] Next."], fading("portrait")],
    ["the picture of a card that its other picture keeps", TWO_PICTURES, [BOTH_SHOWN, OVER, "[[hide mia]] [[show prop mia]] Next."], fading("portrait")],
    ["the picture of a card whose other picture still fades", TWO_PICTURES, [BOTH_SHOWN, "[[hide portrait over 4s]] [[hide prop over 4s]] Quietly.", PLAIN], fading("portrait")],
  ])("plays the `@hide` of the style of %s from the look it has", async (_, portrait, lines, styles) => {
    await open(story(portrait, lines, styles), async (page) => {
      const before = await call<Frame[]>(page, "advanceAndHold", ".portrait", 300);
      const from = drawnOf(before.at(-1)!.looks);
      expect(from, tell(before)).toBeGreaterThan(0.6);
      expectFadesOn(await call<Frame[]>(page, "advance", ".portrait", 600), from, styles === FADES ? 2 : 1);
    });
  }, 120_000);

  test.each([
    ["a layout that closes", "portrait { image }", "[[close stage]]\n  Gone."],
    ["the branch of an `if` that goes", "if on then\n    portrait { image }\n  end", "& on = false\n  Gone."],
  ])("plays the `@hide` of a picture inside %s from the look it has", async (_, portrait, line) => {
    await open(`store on = true\n${story(portrait, [SHOWING, OVER, line], fading("portrait"))}`, async (page) => {
      const before = await call<Frame[]>(page, "advanceAndHold", ".portrait", 300);
      const from = drawnOf(before.at(-1)!.looks);
      expect(from, tell(before)).toBeGreaterThan(0.6);
      expectFadesOn(await call<Frame[]>(page, "advance", ".portrait", 600), from);
    });
  }, 120_000);

  test("turns round when the character comes back during that `@hide`", async () => {
    await open(story(CAST, [SHOWING, OVER, PLAIN, "MIA: [[show portrait mia]] Back."], fading("portrait")), async (page) => {
      await call(page, "advanceAndHold", ".portrait", 300);
      await call(page, "advanceAndHold", ".portrait", 120);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
      const drawn = frames.map(({ looks }) => drawnOf(looks));
      expect(Math.min(...drawn), tell(frames)).toBeGreaterThan(0.1);
      expect(Math.min(...drawn), tell(frames)).toBeLessThan(0.8);
      expect(drawn.at(-1), tell(frames)).toBe(1);
      expect(Math.max(...frames.map(({ looks }) => looks.length)), tell(frames)).toBe(1);
    });
  }, 120_000);

  test("removes the card once the `@hide` has ended", async () => {
    await open(story(CAST, [SHOWING, OVER, PLAIN], fading("portrait")), async (page) => {
      await call(page, "advanceAndHold", ".portrait", 300);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 600);
      expect(await page.evaluate(() => document.querySelectorAll("#game-ui .portrait").length), tell(frames)).toBe(0);
    });
  }, 120_000);

  test("ends the timed fade at once where only another element's style has a `@hide`", async () => {
    await open(story(CAST, [SHOWING, OVER, PLAIN], fading("speakername", "main")), async (page) => {
      await call(page, "advanceAndHold", ".portrait", 300);
      const frames = await call<Frame[]>(page, "advance", ".portrait", 500);
      expect(new Set(drawnBetween(frames, 180, 500)), tell(frames)).toEqual(new Set([0]));
    });
  }, 120_000);
});
