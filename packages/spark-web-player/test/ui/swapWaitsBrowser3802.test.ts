// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Moment, Seen } from "./harness/leavingPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const WAIT = "#swap=wait";

const LINE = "Two is on its way, and it says enough to be typing for a good while yet.";

const HEAD = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

define image.sam {
  src = "https://example.com/sam.png"
}

define image.mia {
  src = "https://example.com/mia.png"
}

store shown = false
store deep = false
`;

const look = (selector: string, height: number, { out = "0.4s", into = "0.4s", hide = "opacity = 0" } = {}) => `${selector} {
  position = "static"
  height = "${height}px"
  opacity = 1
  background = "rgb(0, 0, 90)"
  transition = "opacity ${into} linear"
  (@initial) { opacity = 0 }
  (@hide) { ${hide} transition_duration = "${out}" }
}
`;

const FRAME = `(>> frame) {
  position = "static"
  display = "block"
  width = "300px"
}
`;

const BELOW = `(>> below) {
  position = "static"
  height = "20px"
  transition = "layout 0.3s linear"
}
`;

const story = (layouts: string, styles: string, lines: string, initial = "") => `${HEAD}
override config.ui {
  layouts_initial = { ${initial} }
}

${layouts}

${styles}

scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

interface Place {
  name: string;
  old: string;
  next: string;
  source: (swap: string, looks?: { out?: string; into?: string; hide?: string }) => string;
}

const PLACES: Place[] = [
  {
    name: "a `cast`",
    old: '.actor[data-speaker="sam"]',
    next: '.actor[data-speaker="mia"]',
    source: (swap, looks) =>
      story(
        `replace layout stage {
          cast.frame ${swap} {
    template.actor { portrait #clear { image } }
  }
        }
        replace layout main {
          below { text "Below" }
  content #kind=action #clear { text }
  content #kind=dialogue #clear { text }
        }`,
        `override style.main {
${BELOW}}

override style.stage {
${FRAME}${look("(>> actor)", 120, looks)}(>> portrait) {
    height = "100px"
    width = "100px"
  }
}`,
        `SAM: [[show portrait sam]] <speed=0>One.
MIA: [[show portrait mia]] ${LINE}
MIA: <speed=0>Three.`,
      ),
  },
  {
    name: "an element around a `slot`",
    old: ".home",
    next: ".settings",
    source: (swap, looks) =>
      story(
        `replace layout main {
  content #kind=action #clear { text }
}

layout menu {
  frame ${swap} {
    slot { home | settings }
  }
  below { text "Below" }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}`,
        `define style.menu {
${FRAME}${BELOW}}

${look("define style.home", 120, looks)}
${look("define style.settings", 60, looks)}`,
        `<speed=0>One.
[[open menu to settings]] ${LINE}
<speed=0>Three.`,
        '"main", "menu", "home"',
      ),
  },
  {
    name: "an element around an `if`",
    old: ".plate",
    next: ".badge",
    source: (swap, looks) =>
      story(
        `replace layout main {
  frame ${swap} {
    if shown then
      badge { text "On" }
    else
      plate { text "Off" }
    end
  }
  below { text "Below" }
  content #kind=action #clear { text }
}`,
        `override style.main {
${FRAME}${BELOW}${look("(>> plate)", 120, looks)}${look("(>> badge)", 60, looks)}}`,
        `<speed=0>One.
& shown = true
${LINE}
<speed=0>Three.`,
      ),
  },
  {
    name: "an element around `#clear` elements",
    old: ".thought",
    next: ".aside",
    source: (swap, looks) =>
      story(
        `replace layout main {
  frame ${swap} {
    thought #clear { text }
    aside #clear { text }
  }
  below { text "Below" }
  content #kind=action #clear { text }
}`,
        `override style.main {
${FRAME}${BELOW}${look("(>> thought)", 120, looks)}${look("(>> aside)", 60, looks)}}`,
        `<speed=0>(write thought Hm) One.
(write aside Psst) ${LINE}
<speed=0>Three.`,
      ),
  },
];

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "swap-waits-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/leavingPage.ts")],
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

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

const inPage = async (source: string, first: string | undefined, run: (page: Page) => Promise<void>) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "leavingProbe" in window);
    await call(page, "boot", source, css, first !== undefined);
    if (first !== undefined) {
      await call(page, "arrived", first);
    }
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
};

const WORDS = ".content[data-kind=action]";

const press = (page: Page, { old, next }: Pick<Place, "old" | "next">, ms: number) =>
  call<Moment[]>(page, "press", [old, next, ".frame", ".below", ".content[data-kind=action], #game-ui .content[data-kind=dialogue]"], ms);

const shown = (seen: readonly Seen[] | undefined) => Math.max(0, ...(seen ?? []).map((each) => each.shown));

const drawn = (moments: Moment[], { old, next }: Pick<Place, "old" | "next">) =>
  moments.map(({ at, seen }) => ({
    at,
    old: shown(seen[old]),
    next: shown(seen[next]),
    frame: seen[".frame"]![0]!.height,
    below: seen[".below"]![0]!.y,
  }));

const tell = (frames: ReturnType<typeof drawn>) =>
  frames.map(({ at, old, next, frame, below }, i) => `${i}: ${Math.round(at)} old=${old.toFixed(2)} new=${next.toFixed(2)} frame=${frame.toFixed(1)} below=${below.toFixed(1)}`).join("\n");

describe("in Chromium, what arrives in an element with `#swap=wait` waits for what leaves it (#3802)", () => {
  for (const place of PLACES) {
    test(`${place.name}: the old one keeps its room until it is gone, then the new one arrives and the space closes up`, async () => {
      await inPage(place.source(WAIT), place.old, async (page) => {
        const frames = drawn(await press(page, place, 1300), place);
        const told = tell(frames);
        expect(frames.filter(({ old, next }) => old > 0.03 && next > 0), told).toEqual([]);
        const fades = frames.filter(({ old }) => old > 0.05 && old < 0.95);
        expect(fades.length, told).toBeGreaterThan(5);
        for (const { frame, below } of fades) {
          expect(Math.abs(frame - frames[0]!.frame), told).toBeLessThan(0.6);
          expect(Math.abs(below - frames[0]!.below), told).toBeLessThan(0.6);
        }
        const gone = frames.findLastIndex(({ old }) => old > 0) + 1;
        const comes = frames.findIndex(({ next }) => next > 0);
        expect(comes - gone, told).toBeLessThanOrEqual(6);
        expect(frames[comes]!.next, told).toBeLessThan(0.5);
        expect(frames.slice(comes).filter(({ next }) => next > 0.05 && next < 0.95).length, told).toBeGreaterThan(5);
        expect(frames.at(-1), told).toMatchObject({ old: 0, next: 1 });
      });
    }, 60_000);

    test(`${place.name}: without the prop the two overlap`, async () => {
      await inPage(place.source(""), place.old, async (page) => {
        const frames = drawn(await press(page, place, 700), place);
        expect(frames.filter(({ old, next }) => old > 0.05 && next > 0.05).length, tell(frames)).toBeGreaterThan(5);
      });
    }, 60_000);

    test.each([
      ["the old one is leaving", 200],
      ["the new one comes in", 600],
    ])(`${place.name}: a click while %s finishes both`, async (_, ms) => {
      await inPage(place.source(WAIT), place.old, async (page) => {
        await press(page, place, ms);
        const frames = drawn(await press(page, place, 120), place);
        const told = tell(frames);
        expect(frames[0]!.next, told).toBeLessThan(1);
        expect(frames.slice(4).filter(({ old, next }) => old !== 0 || next !== 1), told).toEqual([]);
        expect(await call(page, "marked")).toBe(0);
        expect(await page.locator("[data-swap-state]").count()).toBe(0);
      });
    }, 60_000);
  }

  const [cast, slot, branch] = PLACES as [Place, Place, Place, Place];

  test("the page is not settled while a motion is prepared and has not started", async () => {
    await inPage(cast.source(WAIT), cast.old, async (page) => {
      const seen = await page.evaluate(async (selector) => {
        const { settled } = (window as any).leavingProbe;
        const motion = document.querySelector(`#game-ui ${selector}`)!.animate({ opacity: [0, 1] }, 100);
        motion.pause();
        let over = false;
        const settling = settled().then(() => {
          over = true;
        });
        for (let i = 0; i < 30; i += 1) {
          await new Promise(requestAnimationFrame);
        }
        const early = over;
        motion.play();
        await settling;
        return { early, motion: motion.playState };
      }, cast.old);
      expect(seen).toEqual({ early: false, motion: "finished" });
    });
  }, 60_000);

  test("words outside the group type while the old one still leaves", async () => {
    await inPage(branch.source(WAIT, { out: "1s" }), branch.old, async (page) => {
      const moments = await call<Moment[]>(page, "press", [branch.old, WORDS], 900);
      const typing = moments.filter(({ seen }) => shown(seen[branch.old]) > 0.3 && seen[WORDS]!.some(({ text }) => text.includes("Two")));
      expect(typing.length).toBeGreaterThan(10);
    });
  }, 60_000);

  test.each([
    ["a motion that never ends", 'animation = "turn 0.3s linear infinite"', '\ndefine animation.turn {\n  keyframes = { { rotate = "0deg" }, { rotate = "360deg" } }\n}\n'],
    ["no motion", "opacity = 1", ""],
  ])("what leaves with %s is gone at once, and the new one arrives in the same frame", async (_, hide, extra) => {
    const source = branch.source(WAIT, { hide, out: "0s" }).replace("scene start", `${extra}\nscene start`);
    await inPage(source, branch.old, async (page) => {
      const frames = drawn(await press(page, branch, 700), branch);
      const told = tell(frames);
      const leaves = frames.findLastIndex(({ old }) => old > 0) + 1;
      const comes = frames.findIndex(({ frame }) => Math.abs(frame - 60) < 0.6);
      expect(frames[leaves]!.at, told).toBeLessThan(200);
      expect(comes - leaves, told).toBe(0);
      expect(frames.at(-1), told).toMatchObject({ old: 0, next: 1 });
    });
  }, 60_000);

  test("a save made while the old one leaves, a step back and the preview each show one settled page", async () => {
    const source = slot.source(WAIT, { out: "3s", into: "3s" });
    const only = async (page: Page, here: string, gone: string) => {
      const { seen } = (await call<Moment[]>(page, "watch", [here, gone], 1)).at(-1)!;
      expect(seen[here]).toMatchObject([{ shown: 1, leaving: false }]);
      expect(seen[gone]).toEqual([]);
      expect(await page.locator("[data-swap-state]").count()).toBe(0);
    };
    await inPage(source, slot.old, async (page) => {
      await press(page, slot, 400);
      await call(page, "loadSave", source, css, slot.next, await call(page, "save"));
      await only(page, slot.next, slot.old);
    });
    await inPage(source, slot.old, async (page) => {
      await press(page, slot, 400);
      await call(page, "stepBack", slot.old, true);
      await only(page, slot.old, slot.next);
    });
    await inPage(
      source,
      undefined,
      async (page) => {
        await call(page, "preview", source.split("\n").findIndex((text) => text.includes("Two is")), slot.next);
        await only(page, slot.next, slot.old);
      },
    );
  }, 90_000);
});
