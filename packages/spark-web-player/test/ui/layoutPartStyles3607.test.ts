// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Look } from "./harness/styleRanksPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface StyleRanks {
  boot(source: string, css: string, width: number, height: number): Promise<void>;
  until(selector: string): Promise<void>;
  click(): Promise<void>;
  look(selector: string): Look | undefined;
}

declare const window: { styleRanks: StyleRanks };

const SIZE = { width: 1000, height: 700 };

const AUTHORED = "rgb(12, 34, 56)";
const CLEAR = "rgba(0, 0, 0, 0)";

const CHOOSE = `  choose
    * Go left
      One.
    * Go right
      Two.
  end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "layout-part-styles-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleRanksPage.ts")],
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
});

async function showing(source: string, body: (page: Page) => Promise<void>, scheme: "light" | "dark" = "light"): Promise<void> {
  const context = await browser.newContext({ viewport: SIZE, colorScheme: scheme, reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([story, sheet, width, height]) => window.styleRanks.boot(story, sheet, width, height), [
      source,
      css,
      SIZE.width,
      SIZE.height,
    ] as const);
    await body(page);
  } finally {
    await context.close();
  }
}

const until = (page: Page, selector: string) => page.evaluate((wanted) => window.styleRanks.until(wanted), selector);

const click = (page: Page) => page.evaluate(() => window.styleRanks.click());

async function look(page: Page, selector: string): Promise<Look> {
  const seen = await page.evaluate((wanted) => window.styleRanks.look(wanted), selector);
  expect(seen, selector).toBeDefined();
  return seen!;
}

const computed = (page: Page, selector: string, property: string) =>
  page.evaluate(
    ([wanted, name]) => getComputedStyle(document.querySelector(`#game-ui ${wanted}`)!).getPropertyValue(name!),
    [selector, property] as const,
  );

const MIA = `define character.MIA {
  name = "Mia"
}
`;

const chat = (style: string) => `${MIA}${style}
layout note_card {
  bubble { text "Card" }
}
scene start
  [[open note_card]]
  [[open chat]]
  MIA: Hi there.
end
`;

describe("a top-level style that names a part (I-4651)", () => {
  const RED = `background_color = "${AUTHORED}"`;
  const grounds = async (style: string): Promise<string[]> => {
    const seen: string[] = [];
    await showing(chat(style), async (page) => {
      await until(page, ".message .bubble");
      for (const bubble of [".message .bubble", ".note_card > .bubble"]) seen.push((await look(page, bubble)).background);
    });
    return seen;
  };

  test("colours that part in no layout, and does inside each layout's own style", async () => {
    const [builtin] = await grounds("");
    expect(builtin).not.toBe(AUTHORED);
    expect(await grounds(`define style.bubble { ${RED} }`)).toEqual([builtin, CLEAR]);
    expect(await grounds(`override style.chat { (>> bubble) { ${RED} } }`)).toEqual([AUTHORED, CLEAR]);
    expect(await grounds(`define style.note_card { (>> bubble) { ${RED} } }`)).toEqual([builtin, AUTHORED]);
  }, 120_000);

  test("colours one of a component's several outer elements by `&` and its name or class, and not the others", async () => {
    const source = (style: string) => `component rope_card {
  plate { text "Rope" }
  tray.accent { text "Old" }
}
layout wall { rope_card }
${style}
scene start
  [[open wall]]
  Hi there.
end
`;
    const parts = async (style: string): Promise<string[]> => {
      const seen: string[] = [];
      await showing(source(style), async (page) => {
        await until(page, ".wall .accent");
        for (const part of [".wall .plate", ".wall .accent"]) seen.push((await look(page, part)).background);
      });
      return seen;
    };
    expect(await parts(`define style.accent { ${RED} }`)).toEqual([CLEAR, CLEAR]);
    expect(await parts(`define style.rope_card { (&.accent) { ${RED} } }`)).toEqual([CLEAR, AUTHORED]);
    expect(await parts(`define style.rope_card { (&.plate) { ${RED} } }`)).toEqual([AUTHORED, CLEAR]);
  }, 120_000);
});

describe("a part of a built-in layout (#3607)", () => {
  test("is restyled inside its layout's style, and an element of its name elsewhere is not", async () => {
    await showing(chat(""), async (page) => {
      await until(page, ".message .bubble");
      expect((await look(page, ".message .bubble")).background).not.toBe(CLEAR);
      expect((await look(page, ".note_card > .bubble")).background).toBe(CLEAR);
    });
    await showing(chat(`override style.chat {
  (>> bubble) { background_color = "${AUTHORED}" }
}`), async (page) => {
      await until(page, ".message .bubble");
      expect((await look(page, ".message .bubble")).background).toBe(AUTHORED);
      expect(await computed(page, ".message .bubble", "border-top-left-radius")).toBe("24px");
      expect((await look(page, ".note_card > .bubble")).background).toBe(CLEAR);
    });
  }, 120_000);

  test("keeps its look in an author's version of the layout that keeps its name", async () => {
    const source = chat(`replace layout chat {
  stream.thread #advance=auto {
    template.message #kind=dialogue {
      mine { text "Mine" }
      bubble { content { text } }
    }
  }
}`);
    await showing(source, async (page) => {
      await until(page, ".message .bubble");
      expect(await computed(page, ".message .bubble", "border-top-left-radius")).toBe("24px");
      expect((await look(page, ".message .bubble")).background).not.toBe(CLEAR);
      expect((await look(page, ".message .mine")).background).toBe(CLEAR);
    });
  }, 120_000);

  test("gives nothing to an author's layout in the text box's slot with a `background` and a `body` of its own", async () => {
    const source = `replace layout textbox {
  background { image }
  body {
    slot { dialogue | action | status }
  }
}
layout status {
  background { text "Behind" }
  body { content #clear { text } }
}
layout plain {
  behind { text "Behind" }
  around { text "Around" }
}
scene start
  [[open plain]]
  @status: Hello.
end
`;
    await showing(source, async (page) => {
      const slotted = ".textbox > .body > .status";
      await until(page, slotted);
      expect(await computed(page, ".textbox > .background", "position")).toBe("absolute");
      for (const [part, unnamed] of [["background", "behind"], ["body", "around"]] as const) {
        for (const property of ["position", "background-image", "background-color", "min-height", "max-width", "padding-top"]) {
          expect(await computed(page, `${slotted} > .${part}`, property), `${part} ${property}`).toBe(
            await computed(page, `.plain > .${unnamed}`, property),
          );
        }
      }
    });
  }, 120_000);

  test("a choice and a speaker's name have their look in the built-in layouts and none in another", async () => {
    await showing(`${MIA}scene start
  MIA: Which way?
${CHOOSE}end
`, async (page) => {
      await until(page, ".dialogue .speakername");
      expect(await computed(page, ".dialogue .speakername", "font-weight")).toBe("600");
      expect(await computed(page, ".dialogue .speakername", "padding-bottom")).toBe("12px");
      await click(page);
      await until(page, ".choices > .choice");
      expect((await look(page, ".choices > .choice")).background).toBe("rgba(0, 0, 0, 0.65)");
      expect(await computed(page, ".choices > .choice", "border-top-width")).not.toBe("0px");
    });
    await showing(`layout bag {
  choice { text "Use" }
  speakername { text "Bag" }
}
scene start
  [[open bag]]
  Hello.
end
`, async (page) => {
      await until(page, ".bag > .choice");
      expect((await look(page, ".bag > .choice")).background).toBe(CLEAR);
      expect(await computed(page, ".bag > .choice", "border-top-width")).toBe("0px");
      expect(await computed(page, ".bag > .speakername", "font-weight")).toBe("400");
      expect(await computed(page, ".bag > .speakername", "padding-bottom")).toBe("0px");
    });
  }, 120_000);

  test("the stage's picture elements have a look that an author's elements of their names do not", async () => {
    const source = `layout inventory {
  column {
    text.backdrop "Inventory"
    text.portrait "Mia"
  }
}
scene start
  [[open inventory]]
  Hello.
end
`;
    await showing(source, async (page) => {
      await until(page, ".inventory .backdrop");
      for (const name of ["backdrop", "portrait"]) {
        expect((await look(page, `.stage > .${name}`)).position).toBe("absolute");
        expect((await look(page, `.inventory .${name}`)).position).toBe("relative");
      }
    });
  }, 120_000);
});

describe("the text page (#3607)", () => {
  const PAGE = `override config.ui {
  layouts_initial = { "textstream" }
}
`;
  const PAPER = "rgb(200, 210, 220)";
  const story = (style: string) => `${PAGE}${MIA}${style}
scene start
  MIA: Which way?
${CHOOSE}end
`;

  test.each(["light", "dark"] as const)("one style colours the page and its accent (%s)", async (scheme) => {
    const seen = async (style: string) => {
      const looks: Record<string, string> = {};
      await showing(story(style), async (page) => {
        await until(page, ".textstream .line");
        await click(page);
        await until(page, ".textstream .pick");
        looks["page"] = (await look(page, ".textstream")).background;
        looks["ink"] = (await look(page, ".textstream .line")).color;
        looks["accent"] = (await look(page, ".textstream .accent")).color;
      }, scheme);
      return looks;
    };
    const before = await seen("");
    const after = await seen(`override style.textstream {
  background_color = "${PAPER}"
  (>> accent) { text_color = "${AUTHORED}" }
}`);
    expect(before["page"]).not.toBe(PAPER);
    expect(after).toEqual({ page: PAPER, ink: before["ink"], accent: AUTHORED });
  }, 120_000);

  test("its parts are named without the layout's name, and an author's elements of those names are neither it nor styled by it", async () => {
    const source = `${PAGE}layout book {
  column {
    page { text "Mine" }
    line { text "Mine" }
  }
}
scene start
  [[open book]]
  The train rattles on.
end
`;
    await showing(source, async (page) => {
      await until(page, ".textstream > .page > .line");
      expect(await page.evaluate(() => document.querySelector("#game-ui .textstream .line")!.textContent)).toContain("The train rattles on.");
      for (const part of ["page", "line"]) {
        expect(await page.evaluate((name) => document.querySelector(`#game-ui .book .${name}`)!.textContent, part)).toBe("Mine");
        expect(await computed(page, `.book .${part}`, "max-width")).toBe("none");
        expect(await computed(page, `.book .${part}`, "font-style")).toBe("normal");
      }
      expect(await computed(page, ".textstream > .page > .line", "font-style")).toBe("italic");
    });
  }, 120_000);
});
