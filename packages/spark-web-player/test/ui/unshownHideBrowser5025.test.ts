// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Shot } from "./harness/returningPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const LEAVE_MS = 600;

const FADE = `opacity = 1
  transition = "opacity 300ms linear"
  (@hide) { opacity = 0, transition_duration = "${LEAVE_MS}ms" }`;

const INITIAL = `(@initial) { opacity = 0 }`;

const PAINT = `background = "rgb(0, 128, 0)"`;

const styled = (name: string, look: string, owner = "override style.main") => `${owner} {
  (>> ${name}) {
  position = "absolute"
  top = "20px"
  left = "20px"
  width = "120px"
  height = "160px"
  ${look}
  }
}
`;

const story = (inside: string, styles: string, lines: readonly string[]) => `replace layout main {
  ${inside}
  content.told #kind=action #clear { text }
}

${styles}
scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const ONE_TWO = ["<speed=0>One.", "[[hide guest]]", "<speed=0>Two."];

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "unshown-hide-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/returningPage.ts")],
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

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

const inPage = async (source: string, run: (page: Page) => Promise<void>, play = true) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "leavingProbe" in window);
    await call(page, "boot", source, css, play);
    if (play) {
      await call(page, "settled");
    }
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
};

const film = async (page: Page, selector: string, clicks = 1) => {
  const { shots, turns, missed } = await call<{ shots: Shot[]; turns: number[]; missed?: string }>(page, "quickly", selector, { clicks });
  const frames = shots.map(({ at, words, seen }) => ({ at, words, shown: Math.max(0, ...seen.map((each) => each.shown)), hides: seen.some(({ presence }) => presence === "hide") }));
  const told = frames.map(({ at, words, shown, hides }, i) => `${i}${turns.includes(i) ? "*" : ""}: ${Math.round(at)} ${words} @${shown.toFixed(3)}${hides ? " hides" : ""}`).join("\n");
  expect(missed, told).toBeUndefined();
  return { frames, turns, told };
};

type Film = Awaited<ReturnType<typeof film>>;

const expectFades = ({ frames, turns, told }: Film) => {
  const own = frames.slice(turns[0]! - 1);
  expect(own[0]!.shown, told).toBe(1);
  own.slice(1).forEach((frame, i) => {
    const before = own[i]!;
    expect(frame.shown, told).toBeLessThanOrEqual(before.shown + 0.001);
    expect(before.shown - frame.shown, told).toBeLessThan((frame.at - before.at) / LEAVE_MS + 0.05);
  });
  expect(own.at(-1)!.shown, told).toBe(0);
};

const expectNoHide = ({ frames, told }: Film, words: string) => {
  expect(frames.filter(({ hides }) => hides), told).toEqual([]);
  expect(frames.at(-1)!.words, told).toBe(words);
};

const expectAtOnce = ({ frames, turns, told }: Film) => {
  const own = frames.slice(turns[0]! - 1);
  expect(own[0]!.shown, told).toBe(1);
  expect(own.filter(({ shown }) => shown > 0 && shown < 1), told).toEqual([]);
  expect(own.at(-1)!.shown, told).toBe(0);
};

describe("in Chromium, a plain hide of an element that no line has shown (I-5025)", () => {
  test.each([
    ["an element with words of its own", `guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}`), ".guest"],
    ["an element whose style has an `@initial`", `guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}\n  ${INITIAL}`), ".guest"],
    ["an element that only its style paints", "guest { }", styled("guest", `${PAINT}\n  ${FADE}`), ".guest"],
    ["an element that only a `ring` paints", "guest { }", styled("guest", `ring = "2px red"\n  ${FADE}`), ".guest"],
    ["an element that a color asset paints", "guest { }", styled("guest", `background_color = color.red\n  ${FADE}`), ".guest"],
    ["an element inside another one", `hall { guest { text "G" } }`, styled("guest", `${PAINT}\n  ${FADE}`), ".guest"],
    ["an element whose words are in an element inside it", `guest { badge { text "G" } }`, styled("guest", FADE), ".badge"],
    ["a painted element whose picture place is empty", "guest { portrait { image } }", styled("guest", `${PAINT}\n  ${FADE}`), ".guest"],
    ["an element that the style of the element around it paints", "hall { guest { } }", `override style.main {\n  (>> hall) {\n  guest {\n  position = "absolute"\n  width = "120px"\n  height = "160px"\n  ${PAINT}\n  ${FADE}\n  }\n  }\n}\n`, ".guest"],
  ])("plays the `@hide` of the style of %s", async (_, inside, styles, selector) => {
    await inPage(story(inside, styles, ONE_TWO), async (page) => {
      expectFades(await film(page, selector));
    });
  }, 60_000);

  test("plays the `@hide` after a line has animated the element", async () => {
    const source = `define animation.nod {
  keyframes = { { rotate = "5deg" }, { rotate = "0deg" } }
  timing { duration = "50ms" }
}

${story(`guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}`), ["[[animate guest with nod]] <speed=0>One.", ...ONE_TWO.slice(1)])}`;
    await inPage(source, async (page) => {
      expectFades(await film(page, ".guest"));
    });
  }, 60_000);

  test("removes an element whose style has no `@hide` at once", async () => {
    const styles = styled("guest", PAINT) + styled("other", `${PAINT}\n  ${FADE}`);
    await inPage(story(`guest { text "G" }\n  other { text "O" }`, styles, ONE_TWO), async (page) => {
      expectAtOnce(await film(page, ".guest"));
    });
  }, 60_000);

  test("does not bring back an element that an earlier hide has removed", async () => {
    await inPage(story(`guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}`), [...ONE_TWO, "[[hide guest]]", "<speed=0>Three."]), async (page) => {
      expectFades(await film(page, ".guest"));
      const { frames, told } = await film(page, ".guest");
      expect(frames.filter(({ shown }) => shown > 0), told).toEqual([]);
      expect(frames.at(-1)!.words, told).toBe("Three.");
    });
  }, 60_000);

  test("does not bring back an element that an earlier timed hide has removed", async () => {
    await inPage(story(`guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}`), ["<speed=0>One.", "[[hide guest over 0.2s]]", "<speed=0>Two.", "[[hide guest]]", "<speed=0>Three."]), async (page) => {
      await film(page, ".guest");
      const { frames, told } = await film(page, ".guest");
      expect(frames.filter(({ shown }) => shown > 0), told).toEqual([]);
      expect(frames.at(-1)!.words, told).toBe("Three.");
    });
  }, 60_000);

  test("plays the `@hide` of an element inside another one that lines have hidden and shown again", async () => {
    const lines = ["<speed=0>One.", "[[hide hall]]", "<speed=0>Two.", "[[show hall]]", "<speed=0>Three.", "[[hide guest]]", "<speed=0>Four."];
    await inPage(story(`hall { guest { text "G" } }`, styled("guest", `${PAINT}\n  ${FADE}`), lines), async (page) => {
      await film(page, ".guest");
      await film(page, ".guest");
      expectFades(await film(page, ".guest"));
    });
  }, 60_000);

  test("plays no `@hide` for an element when a line has hidden all that it draws", async () => {
    const lines = ["<speed=0>One.", "[[hide guest]]", "<speed=0>Two.", "[[hide hall]]", "<speed=0>Three."];
    await inPage(story(`hall { guest { text "G" } }`, styled("hall", FADE), lines), async (page) => {
      await film(page, ".guest");
      expectNoHide(await film(page, ".hall"), "Three.");
    });
  }, 60_000);

  test.each([
    ["the element around it", ["[[hide guest]]", "[[hide hall]]"], styled("hall", FADE) + styled("guest", `${PAINT}\n  ${FADE}`)],
    ["the element inside it", ["[[hide hall]]", "[[hide guest]]"], styled("hall", `${PAINT}\n  ${FADE}`) + styled("guest", `${PAINT}\n  ${FADE}`)],
  ])("does not cut a running `@hide` short when the next line hides %s", async (_, [first, second], styles) => {
    await inPage(story(`hall { guest { text "G" } }`, styles, ["<speed=0>One.", first!, "<speed=0>Two.", second!, "<speed=0>Three."]), async (page) => {
      const { frames, told } = await film(page, ".guest", 2);
      frames.slice(1).forEach((frame, i) => {
        const before = frames[i]!;
        expect(before.shown - frame.shown, told).toBeLessThan(2 * ((frame.at - before.at) / LEAVE_MS + 0.05));
      });
      expect(frames.at(-1)!.shown, told).toBe(0);
    });
  }, 60_000);

  test("never shows an element that is hidden on the line that opens its layout", async () => {
    const source = `layout menu {
  guest { text "G" }
}

${story("", styled("guest", `${PAINT}\n  ${FADE}`, "define style.menu"), ["<speed=0>One.", "[[open menu]] [[hide guest]]", "<speed=0>Two."])}`;
    await inPage(source, async (page) => {
      const { frames, told } = await film(page, ".guest");
      expect(frames.filter(({ shown }) => shown > 0), told).toEqual([]);
      expect(frames.at(-1)!.words, told).toBe("Two.");
    });
  }, 60_000);

  test("does not show an element that its style keeps off the screen", async () => {
    await inPage(story(`guest { text "G" }`, styled("guest", `displayed = false\n  ${PAINT}\n  ${FADE}`), ONE_TWO), async (page) => {
      const { frames, told } = await film(page, ".guest");
      expect(frames.filter(({ shown }) => shown > 0), told).toEqual([]);
      expect(frames.at(-1)!.words, told).toBe("Two.");
      expect((await call<Shot["seen"]>(page, "look", ".guest")).map(({ presence }) => presence), told).toEqual([null]);
    });
  }, 60_000);

  test("plays no `@hide` for an element that draws nothing", async () => {
    await inPage(story("guest { portrait { image } }", styled("guest", `background_fit = "contain"\n  ${FADE}`), ONE_TWO), async (page) => {
      expectNoHide(await film(page, ".guest"), "Two.");
    });
  }, 60_000);

  test("turns round from the look it has when a line shows the element during the `@hide`", async () => {
    await inPage(story(`guest { text "G" }`, styled("guest", `${PAINT}\n  ${FADE}`), [...ONE_TWO, "[[show guest]]", "<speed=0>Three."]), async (page) => {
      const { frames, turns, told } = await film(page, ".guest", 2);
      const back = frames.slice(turns[1]! - 1).map(({ shown }) => shown);
      expect(Math.min(...back), told).toBeGreaterThan(0.3);
      expect(back.at(-1), told).toBe(1);
    });
  }, 60_000);
});
