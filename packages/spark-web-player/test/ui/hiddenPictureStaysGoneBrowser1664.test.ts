// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Frame } from "./harness/pictureOpacityPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const FADES = `override style.stage {
  (>> portrait) {
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}`;

const BARE_HIDE = `override animation.hide {
  keyframes { { translate = "0 0" } }
  timing { duration = 0 }
}`;

const story = (styles: string, lines: string[]) => `override config.ui {
  layouts_initial = { }
}

define image.raffles {
  src = "https://example.com/raffles.png"
}

define image.bunny {
  src = "https://example.com/bunny.png"
}

define animation.vanish {
  keyframes { { opacity = "0" } }
  timing { duration = 0 }
}

replace layout stage {
  portrait { image }
}
replace layout main {
  content #kind=action #clear { text }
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
  outDir = mkdtempSync(join(tmpdir(), "hidden-picture-"));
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

async function open<T>(styles: string, lines: string[], run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "pictureProbe" in window);
    await call(page, "boot", story(styles, lines), css, true);
    return await run(page);
  } finally {
    await context.close();
  }
}

const played = (styles: string, lines: string[]): Promise<Frame[][]> =>
  open(styles, lines, async (page) => {
    const frames: Frame[][] = [[]];
    for (let i = 1; i < lines.length; i += 1) {
      frames.push(await call<Frame[]>(page, "advance", ".portrait", 1400));
    }
    return frames;
  });

const tell = (frames: Frame[]) =>
  frames
    .map(({ at, looks }) => `${Math.round(at)} ms ${looks.map((l) => l.pictures.map((p, i) => `${p}=${l.drawnEach[i]}`).join(" ")).join(" | ")}`)
    .join("\n");

const drawnOf = (frames: Frame[], picture: string): number[] =>
  frames.map(({ looks }) => Math.max(0, ...looks.flatMap((l) => l.drawnEach.filter((_, i) => l.pictures[i] === picture))));

const mounted = (frames: Frame[], picture: string): Frame[] =>
  frames.filter(({ looks }) => looks.some(({ pictures }) => pictures.includes(picture)));

const SHOWN = "[[show portrait raffles]] Raffles is here.";

type Turn = [name: string, lines: string[]];

const turnsOf = (styles: string, turns: Turn[]) => {
  let frames: Promise<Frame[][]> | undefined;
  return async (name: string): Promise<Frame[]> => {
    frames ??= played(styles, turns.flatMap(([, lines]) => [SHOWN, ...lines]));
    const end = turns.slice(0, turns.findIndex(([each]) => each === name) + 1).reduce((sum, [, lines]) => sum + 1 + lines.length, 0);
    return (await frames)[end - 1]!;
  };
};

const FADED = "[[hide portrait using fade]] Raffles leaves.";

const PLAIN: Turn[] = [
  ["a screenfade after a fade", [FADED, "[[show portrait bunny using screenfade]] Bunny arrives."]],
  ["a screenflash after a fade", [FADED, "[[show portrait bunny using screenflash]] Bunny arrives."]],
  ["a fade after a fade", [FADED, "[[show portrait bunny using fade over 0.5s]] Bunny arrives."]],
  ["a screenfade after a plain hide", ["[[hide portrait]] Raffles leaves.", "[[show portrait bunny using screenfade]] Bunny arrives."]],
  ["a screenfade that starts later in its line", [FADED, "[[show portrait bunny after 0.3s using screenfade]] Bunny arrives."]],
  ["a screenfade after an animation that takes the layer to 0", ["[[animate portrait with vanish]] Raffles leaves.", "[[show portrait bunny using screenfade]] Bunny arrives."]],
];

const STYLED: Turn[] = [
  ["a screenfade on a portrait with its own `@hide`", ["[[hide portrait]] Raffles leaves.", "[[show portrait bunny using screenfade]] Bunny arrives."]],
  ["a fade on a portrait with its own `@hide`", ["[[hide portrait]] Raffles leaves.", "[[show portrait bunny using fade over 0.5s]] Bunny arrives."]],
];

const TOGETHER: Turn[] = [
  ["a hide and a later show in one line", ["[[hide portrait using fade over 0.4s]] [[show portrait bunny after 0.7s using screenfade over 0.6s]] They trade places."]],
];

const OVERLAPPING: Turn[] = [
  ["a show that starts while its line's hide still fades", ["[[hide portrait using fade over 1s]] [[show portrait bunny after 0.4s using screenfade]] They trade places."]],
];

const VISIBLE: Turn[] = [
  ["screenfade", ["[[show portrait bunny using screenfade]] Bunny arrives."]],
  ["fade over 0.5s", ["[[show portrait bunny using fade over 0.5s]] Bunny arrives."]],
];

const RETURNS: Turn[] = ["[[show portrait]]", "[[show portrait raffles]]", "[[show portrait raffles using fade]]"].map(
  (show): Turn => [show, [FADED, `${show} Raffles returns.`]],
);

const names = (turns: Turn[]) => turns.map(([name]) => name);

describe("in Chromium, a picture that was hidden is not drawn again by the show that replaces it (I-1664)", () => {
  const unstyled = turnsOf("", [...PLAIN, ...TOGETHER, ...OVERLAPPING, ...VISIBLE, ...RETURNS]);
  const styled = turnsOf(FADES, STYLED);
  const bare = turnsOf(`${FADES}\n\n${BARE_HIDE}`, STYLED);
  const still = turnsOf(`${FADES.replace(/ *transition.*\n/, "")}\n\n${BARE_HIDE}`, STYLED);

  const staysGone = (frames: Frame[]) => {
    const told = tell(frames);
    expect(Math.max(...drawnOf(frames, "raffles")), told).toBe(0);
    expect(drawnOf(frames, "bunny")[1], told).toBeLessThan(0.2);
    expect(drawnOf(frames, "bunny").at(-1), told).toBe(1);
    expect(frames.at(-1)!.looks[0]!.pictures, told).toEqual(["bunny"]);
  };

  test.each(names(PLAIN))("%s", async (name) => staysGone(await unstyled(name)), 300_000);

  test.each(names(STYLED))("%s", async (name) => staysGone(await styled(name)), 300_000);

  test.each(names(STYLED))("%s, when `animation.hide` sets no opacity", async (name) => staysGone(await bare(name)), 300_000);

  test.each(names(STYLED))("%s, when `animation.hide` sets no opacity and the style has no transition", async (name) => staysGone(await still(name)), 300_000);

  test.each(names(TOGETHER))("%s", async (name) => {
    const frames = await unstyled(name);
    const told = tell(frames);
    const early = frames.filter(({ at }) => at > 0 && at < 200);
    const late = frames.filter(({ at }) => at > 600);
    expect(early.length, told).toBeGreaterThan(0);
    expect(late.length, told).toBeGreaterThan(0);
    expect(Math.max(...drawnOf(early, "raffles")), told).toBeGreaterThan(0.3);
    expect(Math.max(...drawnOf(late, "raffles")), told).toBe(0);
    expect(drawnOf(frames, "bunny").at(-1), told).toBe(1);
  }, 300_000);

  const neverRises = (frames: Frame[]) => {
    const told = tell(frames);
    const raffles = drawnOf(frames, "raffles");
    expect(raffles.some((drawn) => drawn > 0.2 && drawn < 0.9), told).toBe(true);
    for (let i = 1; i < raffles.length; i += 1) {
      expect(raffles[i], told).toBeLessThanOrEqual(raffles[i - 1]! + 0.001);
    }
    expect(drawnOf(frames, "bunny").at(-1), told).toBe(1);
    expect(frames.at(-1)!.looks[0]!.pictures, told).toEqual(["bunny"]);
  };

  const leavesFromPartWay = (frames: Frame[]) => {
    neverRises(frames);
    const released = mounted(frames, "bunny").filter(({ looks }) => looks[0]!.opacity === 1);
    expect(Math.max(...drawnOf(released, "raffles")), tell(frames)).toBeGreaterThan(0.2);
  };

  const goesAtOnce = (frames: Frame[]) => {
    neverRises(frames);
    expect(Math.max(...drawnOf(mounted(frames, "bunny"), "raffles")), tell(frames)).toBe(0);
  };

  test.each(names(OVERLAPPING))("%s", async (name) => leavesFromPartWay(await unstyled(name)), 300_000);

  test.each(["screenfade", "fade over 0.5s"])("a click while the hide still fades, then `using %s`", async (using) => {
    const lines = [SHOWN, "[[hide portrait using fade over 1s]] <speed=0>Go.", `[[show portrait bunny using ${using}]] Bunny arrives.`];
    leavesFromPartWay(await open("", lines, (page) => call<Frame[]>(page, "cut", ".portrait", 400, 1400)));
  }, 300_000);

  test.each([
    ["with the built-in `animation.hide`", ""],
    ["when `animation.hide` sets no opacity", BARE_HIDE],
  ])("a click while the style's own `@hide` still fades removes the picture, %s", async (_, hide) => {
    const lines = [SHOWN, "[[hide portrait]] <speed=0>Go.", "[[show portrait bunny using screenfade]] Bunny arrives."];
    const styles = `${FADES.replace("0.3s", "1s")}\n\n${hide}`;
    goesAtOnce(await open(styles, lines, (page) => call<Frame[]>(page, "cut", ".portrait", 400, 1400)));
  }, 300_000);

  test.each(names(VISIBLE))("a picture still on screen leaves with `using %s`", async (name) => {
    const frames = await unstyled(name);
    const told = tell(frames);
    const early = frames.filter(({ at }) => at > 0 && at < 200);
    expect(early.length, told).toBeGreaterThan(0);
    expect(Math.min(...drawnOf(early, "raffles")), told).toBeGreaterThan(0.3);
    expect(frames.at(-1)!.looks[0]!.pictures, told).toEqual(["bunny"]);
    expect(drawnOf(frames, "bunny").at(-1), told).toBe(1);
  }, 300_000);

  test.each(names(RETURNS))("`%s` brings the hidden picture back", async (name) => {
    const frames = await unstyled(name);
    const told = tell(frames);
    expect(frames.at(-1)!.looks[0]!.pictures, told).toEqual(["raffles"]);
    expect(drawnOf(frames, "raffles").at(-1), told).toBe(1);
  }, 300_000);
});
