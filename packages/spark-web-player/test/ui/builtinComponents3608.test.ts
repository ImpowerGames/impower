// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compileScript } from "@impower/sparkdown/test/program/programHarness";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface StyleRanks {
  boot(source: string, css: string, width: number, height: number): Promise<void>;
  run(frames: number): Promise<void>;
}

declare const window: { styleRanks: StyleRanks };

const VIEWPORT = { width: 1000, height: 700 };

const CARD_GROUND = "slate30";

const story = (body: string, before = "") => `${before}
replace layout main {
  scroller #height="100%" #overflow_y="auto" {
    ${body}
  }
}
scene start
  Hello.
end
`;

const redefinitions = (source: string) =>
  Object.values(compileScript(source).program.diagnostics ?? {})
    .flat()
    .map(({ code }) => String(code))
    .filter((code) => /redefin/.test(code));

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "builtin-components-"));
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

async function showing<T>(source: string, body: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: "dark", reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([text, sheet, width, height]) => window.styleRanks.boot(text, sheet, width, height), [
      source,
      css,
      VIEWPORT.width,
      VIEWPORT.height,
    ] as const);
    return await body(page);
  } finally {
    await context.close();
  }
}

const styleOf = (page: Page, selector: string): Promise<Record<string, string>> =>
  page.locator(`#game-ui ${selector}`).first().evaluate((el) => {
    const style = getComputedStyle(el);
    return Object.fromEntries(Array.from(style, (name) => [name, style.getPropertyValue(name)]));
  });

const pick = (style: Record<string, string>, names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, style[name]]));

const ran = (page: Page) => page.evaluate(() => window.styleRanks.run(5));

const storyGoesOn = async (page: Page): Promise<void> => {
  expect(await page.locator("#game-ui .ending").isVisible()).toBe(false);
  expect(await page.locator("#game-ui .continuemark").first().isVisible()).toBe(true);
};

describe("the built-in `dropdown` (I-3608)", () => {
  const body = (use: string) => story(`${use} { list { item { link "Dark" #href="#" } } }`, `store wanted = "Theme"\n`);

  test.each(['dropdown "Theme"', 'dropdown("Theme")', 'dropdown "{wanted}"', "dropdown(wanted)"])(
    "`%s` shows its label, and opens and closes by mouse and by keyboard",
    async (use) => {
      await showing(body(use), async (page) => {
        const label = page.locator("#game-ui .dropdown > .foldoutlabel");
        const entry = page.locator("#game-ui .dropdown .link");
        expect((await label.innerText()).trim()).toBe("Theme");
        expect(await entry.isVisible()).toBe(false);
        for (const press of [() => label.click(), () => page.keyboard.press("Enter"), () => page.keyboard.press("Space")]) {
          await label.focus();
          await press();
          await expect.poll(() => entry.isVisible()).toBe(true);
          await label.focus();
          await press();
          await expect.poll(() => entry.isVisible()).toBe(false);
        }
        await storyGoesOn(page);
      });
    },
    120_000,
  );
});

describe("a built-in component without its text (I-3608)", () => {
  test("shows its children, and the story goes on", async () => {
    const names = ["card", "badge", "nav", "grid", "group", "container", "prose", "hint"];
    const uses = [...names.map((name) => `${name} { text "In ${name}" }`), 'dropdown { text "In dropdown" }', "search", "fileinput"];
    await showing(story(uses.join("; ")), async (page) => {
      for (const name of names) {
        expect((await page.locator(`#game-ui .${name}`).innerText()).trim(), name).toBe(`In ${name}`);
        expect(await page.locator(`#game-ui .${name} > .span`).count(), name).toBe(0);
      }
      expect(await page.locator("#game-ui .dropdown > .foldoutlabel").count()).toBe(0);
      expect(await page.locator("#game-ui label").count()).toBe(0);
      await storyGoesOn(page);
    });
  }, 120_000);
});

describe("what is written on a built-in component's use (I-3608)", () => {
  test("a card keeps the class and the gap of its use beside its own look", async () => {
    await showing(story('card.wide #child_gap=8 { text "One"; text "Two" }; card { text "Three" }'), async (page) => {
      const wide = await styleOf(page, ".card.wide");
      const plain = await styleOf(page, ".card:not(.wide)");
      expect(pick(wide, ["row-gap", "column-gap"])).toEqual({ "row-gap": "8px", "column-gap": "8px" });
      const look = ["background-color", "border-top-width", "border-top-left-radius", "padding-top", "color"];
      expect(pick(wide, look)).toEqual(pick(plain, look));
      expect(wide["background-color"]).not.toBe("rgba(0, 0, 0, 0)");
    });
  }, 120_000);

  test("`search` and `fileinput` pass their props and events to their input", async () => {
    const source = story(
      `search #placeholder="Find" #value={query} @input={ query = event.value } @change={ kept = event.value }
    search "Labelled" #placeholder="Again" #value={query}
    fileinput "Portrait"
    text.query "{query}"
    text.kept "{kept}"`,
      `store query = "map"\nstore kept = "none"\n`,
    );
    await showing(source, async (page) => {
      const field = page.locator('#game-ui input.search[type="search"]');
      expect(await field.getAttribute("placeholder")).toBe("Find");
      expect(await field.inputValue()).toBe("map");
      const labelled = page.locator('#game-ui label.search input[type="search"]');
      expect(await labelled.getAttribute("placeholder")).toBe("Again");
      expect(await labelled.inputValue()).toBe("map");
      expect(await page.locator("#game-ui label.search").innerText()).toContain("Labelled");
      expect(await page.locator('#game-ui label.fileinput input[type="file"]').count()).toBe(1);
      await field.fill("rope");
      await ran(page);
      expect((await page.locator("#game-ui .query").innerText()).trim()).toBe("rope");
      expect((await page.locator("#game-ui .kept").innerText()).trim()).toBe("none");
      await field.blur();
      await ran(page);
      expect((await page.locator("#game-ui .kept").innerText()).trim()).toBe("rope");
    });
  }, 120_000);
});

describe("an author's own version of a built-in component (I-3608)", () => {
  const BODY = 'card { text "Mine" }; box.plain { text "Plain" }';
  const card = (before: string) => story(BODY, before);
  const OWN = "component card {\n  box {\n    slot\n  }\n}\n";

  test("`replace component card` gets none of the built-in card's look", async () => {
    const source = card(`replace ${OWN}`);
    expect(redefinitions(source)).toEqual([]);
    await showing(source, async (page) => {
      expect(await styleOf(page, ".card")).toEqual(await styleOf(page, ".plain"));
    });
  }, 120_000);

  test("a plain `component card` is an error and the built-in card stays", async () => {
    const builtin = card("");
    const source = card(OWN);
    expect(redefinitions(source)).toEqual(["redefined-builtin-element"]);
    const drawn = (of: string) => showing(of, async (page) => ({ card: await styleOf(page, ".card"), html: await page.locator("#game-ui .card").innerHTML() }));
    const seen = await drawn(source);
    expect(seen).toEqual(await drawn(builtin));
    await showing(source, async (page) => {
      expect(await styleOf(page, ".card")).not.toEqual(await styleOf(page, ".plain"));
    });
  }, 120_000);

  test.each(["override", "replace"])("`%s style.card` beside it is the whole look", async (keyword) => {
    const look = `background_color = "${CARD_GROUND}"`;
    const own = `${keyword} style.card {\n  ${look}\n}\n`;
    const plain = `override style.main {\n  (>> plain) { ${look} }\n}\n`;
    const source = card(`replace ${OWN}${own}${plain}`);
    expect(redefinitions(source)).toEqual([]);
    await showing(source, async (page) => {
      const seen = await styleOf(page, ".card");
      expect(seen).toEqual(await styleOf(page, ".plain"));
      expect(seen["background-color"]).not.toBe("rgba(0, 0, 0, 0)");
    });
  }, 120_000);
});

describe("a class that belongs to one element (I-3608)", () => {
  test.each([
    ["box", "invalid"],
    ["box", "valid"],
    ["button", "invalid"],
    ["box", "bulleted"],
    ["orderedlist", "bulleted"],
    ["box", "striped"],
    ["box", "muted"],
    ["box", "highlight"],
    ["box", "menu"],
  ])("changes nothing on another: `%s.%s`", async (element, name) => {
    await showing(story(`${element}.${name} { text "A" }; ${element}.plain { text "A" }`), async (page) => {
      expect(await styleOf(page, `.${element}.${name}`)).toEqual(await styleOf(page, ".plain"));
    });
  }, 120_000);

  test("does its work on its own element", async () => {
    await showing(
      story(`list.bulleted { item "One" }; list.plain { item "One" }
    input.invalid; input.valid; input.plain
    select.invalid { option "A" }; textarea.valid
    table.striped { tablebody { tablerow { cell "1" }; tablerow { cell "2" } } }`),
      async (page) => {
        expect((await styleOf(page, ".list.bulleted"))["list-style-type"]).toBe("disc");
        expect((await styleOf(page, ".list.plain"))["list-style-type"]).toBe("none");
        const border = async (selector: string) => (await styleOf(page, selector))["border-top-color"];
        const own = await border(".input.plain");
        expect(await border(".input.invalid")).toBe("rgb(150, 74, 80)");
        expect(await border(".input.valid")).toBe("rgb(42, 123, 111)");
        expect(await border(".select.invalid")).toBe("rgb(150, 74, 80)");
        expect(await border(".textarea.valid")).toBe("rgb(42, 123, 111)");
        expect(own).not.toBe("rgb(150, 74, 80)");
        const shades = await page
          .locator("#game-ui .tablerow")
          .evaluateAll((rows) => rows.map((row) => getComputedStyle(row).backgroundColor));
        expect(new Set(shades).size).toBe(2);
      },
    );
  }, 120_000);
});

describe("the parts the engine makes (I-3608)", () => {
  test("a cutscene covers the game above every layout, with its video fitted inside", async () => {
    await showing(story('text "Under"'), async (page) => {
      await page.evaluate(() => {
        const cutscene = document.createElement("div");
        cutscene.className = "cutscene";
        cutscene.innerHTML = '<video class="object cutscenevideo"></video>';
        document.querySelector("#game-ui")!.append(cutscene);
      });
      expect(pick(await styleOf(page, ".cutscene"), ["position", "top", "left", "z-index", "background-color", "pointer-events"])).toEqual({
        position: "absolute",
        top: "0px",
        left: "0px",
        "z-index": "2000",
        "background-color": "rgb(0, 0, 0)",
        "pointer-events": "auto",
      });
      const video = await styleOf(page, ".cutscenevideo");
      expect(pick(video, ["position", "object-fit", "visibility"])).toEqual({ position: "absolute", "object-fit": "contain", visibility: "visible" });
      const { width, height } = (await page.locator("#game-ui .cutscenevideo").boundingBox())!;
      expect({ width: Math.round(width), height: Math.round(height) }).toEqual(VIEWPORT);
    });
  }, 120_000);

  test("the marks look the same in a line, a button's label and a foldout's label", async () => {
    const marked = "<b>a</b> <i>b</i> <u>c</u> <s>d</s>";
    const source = story(`button "${marked}"; foldout "${marked}" { text "x" }`).replace("  Hello.", `  ${marked}`);
    await showing(source, async (page) => {
      for (const holder of [".action", ".button", ".foldoutlabel"]) {
        expect((await styleOf(page, `${holder} .bold`))["font-weight"], holder).toBe("700");
        expect((await styleOf(page, `${holder} .italic`))["font-style"], holder).toBe("italic");
        expect((await styleOf(page, `${holder} .underline`))["text-decoration-line"], holder).toBe("underline");
        expect((await styleOf(page, `${holder} .strikethrough`))["text-decoration-line"], holder).toBe("line-through");
      }
      expect((await styleOf(page, ".action .textline"))["display"]).toBe("block");
      expect((await styleOf(page, ".action .textword"))["display"]).toBe("inline-block");
    });
  }, 120_000);
});

describe("`#child_arrangement` on an element that is not a container (I-3608)", () => {
  test("a label and a button arrange their children as `row` and `column` do", async () => {
    await showing(
      story(`label #child_arrangement=row { checkbox; text "Beside" }; button #child_arrangement=column { text "Top"; text "Below" }`),
      async (page) => {
        const box = async (selector: string) => (await page.locator(`#game-ui ${selector}`).boundingBox())!;
        const checkbox = await box(".label input");
        const beside = await box(".label > .text");
        expect(beside.x).toBeGreaterThanOrEqual(checkbox.x + checkbox.width);
        const top = await box(".button > .text:first-child");
        const below = await box(".button > .text:last-child");
        expect(below.y).toBeGreaterThanOrEqual(top.y + top.height);
      },
    );
  }, 120_000);
});
