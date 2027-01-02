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
import { defineHeader } from "@impower/sparkdown/test/amendedHeaders";
import { compileScript } from "@impower/sparkdown/test/program/programHarness";

interface StyleRanks {
  boot(source: string, css: string, width: number, height: number): Promise<void>;
  run(frames: number): Promise<void>;
  play(frames: number): Promise<void>;
  until(selector: string): Promise<void>;
  click(): Promise<void>;
  look(selector: string): Look | undefined;
  inline(selector: string): string[];
  chosen(): string[];
}

declare const window: { styleRanks: StyleRanks };

const DESKTOP = { width: 1000, height: 700 };
const PHONE = { width: 390, height: 700 };

const AUTHORED = "rgb(12, 34, 56)";
const TINT_ON = "0.13";
const TINT_OFF = "0";
const PIXEL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/%3E";

const FORMS = ["override", "replace"];

const redefinitions = (source: string) =>
  Object.values(compileScript(source).program.diagnostics ?? {})
    .flat()
    .map(({ code }) => String(code))
    .filter((code) => /redefin/.test(code));

const buttons = (style: string) => `${style}
replace layout main {
  column {
    button.plain "Plain"
    button.secondary "Secondary"
    button.contrast "Contrast"
    group {
      input #placeholder="Name"
      button.grouped "Grouped"
    }
  }
}
scene start
  Hello.
end
`;

const BUTTONS = [".plain", ".button.secondary", ".button.contrast", ".grouped"];

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "author-styles-win-"));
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

async function showing<T>(
  source: string,
  size: { width: number; height: number },
  body: (page: Page) => Promise<T>,
  scheme: "light" | "dark" = "light",
): Promise<T> {
  const context = await browser.newContext({ viewport: size, colorScheme: scheme, reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleRanks" in window);
    await page.evaluate(([story, sheet, width, height]) => window.styleRanks.boot(story, sheet, width, height), [
      source,
      css,
      size.width,
      size.height,
    ] as const);
    return await body(page);
  } finally {
    await context.close();
  }
}

async function look(page: Page, selector: string): Promise<Look> {
  const seen = await page.evaluate((wanted) => window.styleRanks.look(wanted), selector);
  expect(seen, selector).toBeDefined();
  return seen!;
}

async function states(page: Page, selector: string) {
  const target = page.locator(`#game-ui ${selector}`).first();
  const box = (await target.boundingBox())!;
  await page.mouse.move(size(page).width - 1, size(page).height - 1);
  const rest = await look(page, selector);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const hovered = await look(page, selector);
  await page.mouse.down();
  const pressed = await look(page, selector);
  await page.mouse.move(size(page).width - 1, size(page).height - 1);
  await page.mouse.up();
  await page.keyboard.press("Tab");
  await target.focus();
  const focused = await look(page, selector);
  await target.blur();
  return { rest, hovered, pressed, focused };
}

const size = (page: Page) => page.viewportSize()!;

const opacityOf = ({ tint }: Look): string => tint.slice(tint.lastIndexOf(" ") + 1);

describe.each(FORMS)("a button colour an author writes with `%s`", (keyword) => {
  const style = `${keyword} style.button {
  background_color = "${AUTHORED}"
}`;

  test.each([
    ["desktop, light", DESKTOP, "light"],
    ["phone, light", PHONE, "light"],
    ["desktop, dark", DESKTOP, "dark"],
    ["phone, dark", PHONE, "dark"],
  ] as const)(
    "shows in every state, in every variant and in a group (%s)",
    async (_, viewport, scheme) => {
      expect(redefinitions(buttons(style))).toEqual([]);
      await showing(
        buttons(style),
        viewport,
        async (page) => {
          for (const selector of BUTTONS) {
            const seen = await states(page, selector);
            for (const [state, { background }] of Object.entries(seen)) {
              expect(background, `${selector} ${state}`).toBe(AUTHORED);
            }
          }
        },
        scheme,
      );
    },
    120_000,
  );
});

test("a button colour written with a plain `define` is an error and every button keeps its built-in look", async () => {
  const redefined = buttons(`define style.button {
  background_color = "${AUTHORED}"
}`);
  expect(redefinitions(redefined)).toEqual(["redefined-builtin"]);
  const looks = (source: string) =>
    showing(source, DESKTOP, async (page) => {
      const seen: Record<string, unknown> = {};
      for (const selector of BUTTONS) seen[selector] = await states(page, selector);
      return seen;
    });
  const builtin = await looks(buttons(""));
  expect(JSON.stringify(builtin)).not.toContain(AUTHORED);
  expect(await looks(redefined)).toEqual(builtin);
}, 120_000);

describe("the tint", () => {
  test("covers a hovered, pressed or focused button in its text colour and is absent at rest", async () => {
    await showing(buttons(""), DESKTOP, async (page) => {
      for (const selector of BUTTONS) {
        const { rest, hovered, pressed, focused } = await states(page, selector);
        expect(opacityOf(rest), selector).toBe(TINT_OFF);
        for (const seen of [hovered, pressed, focused]) {
          expect(seen.background, selector).toBe(rest.background);
          expect(seen.tint, selector).toBe(`${rest.color} ${TINT_ON}`);
          expect(seen.tintSize[0]).toBeCloseTo(seen.box.width, 0);
          expect(seen.tintSize[1]).toBeCloseTo(seen.box.height, 0);
        }
      }
    });
  }, 120_000);

  test("leaves a black button and a button with a picture their own look", async () => {
    const style = `override style.main {
  (>> inky) {
    background_color = "black"
  }
  (>> pictured) {
    background_image = "url(\\"${PIXEL}\\")"
  }
}
`;
    const source = buttons(style).replace("button.plain", "button.inky").replace("button.secondary", "button.pictured");
    await showing(source, DESKTOP, async (page) => {
      const inky = await states(page, ".inky");
      expect(inky.hovered.background).toBe("rgb(0, 0, 0)");
      expect(inky.hovered.tint).toBe(`${inky.rest.color} ${TINT_ON}`);
      const pictured = await states(page, ".pictured");
      expect(pictured.rest.image).toContain("data:image/svg+xml");
      expect(pictured.hovered.image).toBe(pictured.rest.image);
      expect(opacityOf(pictured.hovered)).toBe(TINT_ON);
    });
  }, 120_000);

  test("covers a hovered choice and chat reply and keeps their colours", async () => {
    const pick = `  choose
    * Go left
      One.
    * Go right
      Two.
  end
end
`;
    for (const [selector, opening] of [
      [".choice", ""],
      [".choice", "  [[open chat]]\n"],
    ] as const) {
      await showing(`scene start\n${opening}  Pick one.\n${pick}`, DESKTOP, async (page) => {
        await page.evaluate(() => window.styleRanks.click());
        await page.evaluate((wanted) => window.styleRanks.until(wanted), selector);
        const { rest, hovered } = await states(page, selector);
        expect(opacityOf(rest)).toBe(TINT_OFF);
        expect([hovered.background, hovered.color]).toEqual([rest.background, rest.color]);
        expect(hovered.tint).toBe(`${rest.color} ${TINT_ON}`);
      });
    }
  }, 120_000);

  test("takes the strength and the colour an author writes", async () => {
    const own = `override style.button {
  (@hovered) {
    (@before) {
      opacity = 0.3
    }
  }
}
override style.link {
  (@before) {
    background_color = "transparent"
  }
}
replace layout main {
  button.plain "Plain"
  link.bare "Back"
}
scene start
  Hello.
end
`;
    await showing(own, DESKTOP, async (page) => {
      expect(opacityOf(await look(page, ".plain"))).toBe(TINT_OFF);
      await page.hover("#game-ui .plain");
      expect(opacityOf(await look(page, ".plain"))).toBe("0.3");
      await page.hover("#game-ui .bare");
      expect((await look(page, ".bare")).tint).toBe(`rgba(0, 0, 0, 0) ${TINT_ON}`);
    });
  }, 120_000);

  test("lets an author's mark show after the label, and hides one written in its own place", async () => {
    const marks = `override style.button {
  (@after) {
    content = "★"
  }
}
override style.link {
  (@before) {
    content = "★"
  }
}
replace layout main {
  link.marked "Back"
  button.plain "Plain"
}
scene start
  Hello.
end
`;
    await showing(marks, DESKTOP, async (page) => {
      const button = await look(page, ".plain");
      expect([button.after, button.afterShown]).toEqual(['"★"', "1"]);
      const link = await look(page, ".marked");
      expect([link.before, opacityOf(link)]).toEqual(['"★"', TINT_OFF]);
    });
  }, 120_000);
});

describe("a hovered field, which cannot hold a tint", () => {
  const FIELDS = `replace layout main {
  column #padding=40 #gap=30 {
    input.field #placeholder="Name"
    textarea.area #placeholder="Notes"
    select.pick {
      option "One"
    }
    fileinput
    slider.level
  }
}
scene start
  Hello.
end
`;

  test("shows an outline on a text field, a text area, a select and the button of a file field", async () => {
    await showing(FIELDS, DESKTOP, async (page) => {
      for (const selector of [".field", ".area", ".pick"]) {
        expect((await look(page, selector)).outline, selector).toMatch(/^none /);
        await page.hover(`#game-ui ${selector}`);
        expect((await look(page, selector)).outline, selector).toMatch(/^solid /);
      }
      const button = () =>
        page.evaluate(() => getComputedStyle(document.querySelector("#game-ui .fileinput")!, "::file-selector-button").outlineStyle);
      expect(await button()).toBe("none");
      await page.hover("#game-ui .fileinput");
      expect([(await look(page, ".fileinput")).outline.split(" ")[0], await button()]).toEqual(["none", "solid"]);
    });
  }, 120_000);

  test("changes the look of a slider's thumb", async () => {
    await showing(FIELDS, DESKTOP, async (page) => {
      const slider = page.locator("#game-ui .level");
      const box = (await slider.boundingBox())!;
      const picture = async () => {
        await look(page, ".level");
        return (await page.screenshot({ clip: { x: box.x, y: box.y - 20, width: box.width, height: box.height + 40 } })).toString("base64");
      };
      const rest = await picture();
      expect(await picture()).toBe(rest);
      await slider.hover();
      expect(await picture()).not.toBe(rest);
    });
  }, 120_000);
});

describe("a tooltip", () => {
  test("shows on an idle and on a busy button, beside the busy button's spinner", async () => {
    const source = `replace layout main {
  row #padding=80 #gap=20 {
    button.idle "Save" #tooltip="Saves the game"
    button.busy "Saving" #tooltip="Saving now" #busy=true
  }
}
scene start
  Hello.
end
`;
    await showing(source, DESKTOP, async (page) => {
      const idle = await states(page, ".idle");
      expect([idle.rest.after, idle.rest.afterShown]).toEqual(['"Saves the game"', "0"]);
      expect([idle.hovered.after, idle.hovered.afterShown]).toEqual(['"Saves the game"', "1"]);
      expect(opacityOf(idle.hovered)).toBe(TINT_ON);
      const busy = await states(page, ".busy");
      expect([busy.hovered.after, busy.hovered.afterShown]).toEqual(['"Saving now"', "1"]);
      expect(busy.hovered.spin).not.toBe("none");
      expect(busy.rest.spin).toBe(busy.hovered.spin);
    });
  }, 120_000);
});

describe("a colour an author gives a control", () => {
  test("shows on a checkbox, a radio and a switch, on and off", async () => {
    const kinds = ["checkbox", "radio", "switch"];
    const source = `${kinds.map((kind) => `override style.${kind} {\n  background_color = "${AUTHORED}"\n  border_color = "rgb(7, 8, 9)"\n}\n`).join("")}replace layout main {
  row {
${kinds.map((kind) => `    ${kind}.on #name="${kind}" #checked=true\n    ${kind}.off #name="${kind}"\n`).join("")}  }
}
scene start
  Hello.
end
`;
    await showing(source, DESKTOP, async (page) => {
      for (const kind of kinds) {
        const on = await look(page, `.${kind}.on`);
        const off = await look(page, `.${kind}.off`);
        expect([on.background, on.border], `${kind} on`).toEqual([AUTHORED, "rgb(7, 8, 9)"]);
        expect([off.background, off.border], `${kind} off`).toEqual([AUTHORED, "rgb(7, 8, 9)"]);
        expect(on.before, `${kind} mark`).toBe('""');
      }
    });
  }, 120_000);
});

describe("a size an author sets on a built-in style that has a phone size", () => {
  test.each(FORMS)(
    "shows at phone width (`%s`)",
    async (keyword) => {
      const line = "scene start\n  SAM: Hello there.\nend\n";
      const sized = `${keyword} style.dialogue {\n  (>> speakerinfo) {\n    font_size = "77px"\n  }\n}\n${line}`;
      expect(redefinitions(sized)).toEqual([]);
      const sizeOf = (source: string, viewport: typeof PHONE) =>
        showing(source, viewport, async (page) => {
          await page.evaluate(() => window.styleRanks.until(".speakerinfo"));
          return (await look(page, ".speakerinfo")).size;
        });
      expect(await sizeOf(line, PHONE)).toBe("36px");
      expect(await sizeOf(sized, PHONE)).toBe("77px");
      expect(await sizeOf(sized, DESKTOP)).toBe("77px");
    },
    120_000,
  );
});

describe("a style whose value is a variable", () => {
  test("shows in every state", async () => {
    const style = `store tone = "${AUTHORED}"
override style.button {
  background_color = tone
}`;
    await showing(buttons(style), DESKTOP, async (page) => {
      for (const { background } of Object.values(await states(page, ".plain"))) {
        expect(background).toBe(AUTHORED);
      }
    });
  }, 120_000);
});

describe("the root of a layout", () => {
  const ROOTS = `layout panel {
  slot { page }
}
layout page {
  text "Page"
}
layout notice {
  text "Notice"
}
replace layout main {
  text "Main"
}
`;
  const STORY = `scene start
  [[open notice]]
  [[open panel to page]]
  Hello.
end
`;
  const root = (selector: string) => `${selector}[data-layout-root]`;

  test("covers the stage, or fills its slot, with no style of its own", async () => {
    await showing(ROOTS + STORY, DESKTOP, async (page) => {
      await page.evaluate(() => window.styleRanks.until(".page"));
      const roots = [".main", ".notice", ".panel", ".page", ".textbox", ".action"];
      for (const selector of roots) {
        const written = await page.evaluate((wanted) => window.styleRanks.inline(wanted), root(selector));
        expect(written, selector).toHaveLength(1);
        expect(written[0], selector).not.toMatch(/position|display|inset|flex/);
        expect((await look(page, root(selector))).display, selector).toBe("flex");
      }
      const stage = await look(page, ".main");
      for (const selector of [".notice", ".panel"]) {
        const seen = await look(page, root(selector));
        expect([seen.position, seen.box], selector).toEqual(["absolute", stage.box]);
      }
      expect((await look(page, root(".page"))).position).toBe("relative");
    });
  }, 120_000);

  test("takes the position and display an author writes", async () => {
    const placed = ["main", "notice", "page", "panel", "textbox"]
      .map((name) => `${defineHeader(`style.${name}`)} {\n  position = "relative"\n  display = "grid"\n}\n`)
      .join("");
    await showing(placed + ROOTS + STORY, DESKTOP, async (page) => {
      await page.evaluate(() => window.styleRanks.until(".page"));
      for (const selector of [".main", ".notice", ".page", ".panel", ".textbox"]) {
        const seen = await look(page, selector);
        expect([seen.position, seen.display], selector).toEqual(["relative", "grid"]);
      }
    });
  }, 120_000);

  test("goes to a corner when an author lets go of the opposite edges", async () => {
    const corner = `override style.main {
  top = "auto"
  left = "auto"
  bottom = 0
  right = 0
  width = "50%"
  height = "30%"
}
`;
    await showing(corner + ROOTS + STORY, DESKTOP, async (page) => {
      const box = await page.evaluate(() => {
        const { left, top, right, bottom } = document.querySelector("#game-ui .main")!.getBoundingClientRect();
        return [left, top, right, bottom].map(Math.round);
      });
      expect(box).toEqual([500, 490, 1000, 700]);
    });
  }, 120_000);

  test("keeps an author's display, or the built-in one, when it enters after another layout leaves", async () => {
    const swap = (style: string) => `${style}layout panel {
  slot { first | second }
}
layout first {
  text "First"
}
layout second {
  text "Second"
}
scene start
  [[open panel to first]]
  Hello.
  [[open panel to second using fade over 0.2s]]
  Again.
end
`;
    for (const [style, expected] of [
      [`define style.second {\n  display = "grid"\n}\n`, "grid"],
      ["", "flex"],
    ] as const) {
      await showing(swap(style), DESKTOP, async (page) => {
        await page.evaluate(() => window.styleRanks.until(".first"));
        await page.evaluate(() => window.styleRanks.click());
        await page.evaluate(() => window.styleRanks.until(".second"));
        await page.waitForFunction(async () => {
          await window.styleRanks.run(1);
          return !document.querySelector("#game-ui .first") && window.styleRanks.look(".second")?.display !== "none";
        });
        expect((await look(page, ".second")).display).toBe(expected);
      });
    }
  }, 120_000);

  test("stays where the author put it while it leaves, and goes when it has left", async () => {
    const source = `define style.notice {
  position = "relative"
  left = "40px"
  top = "30px"
  width = "300px"
}
${ROOTS}scene start
  [[open notice]]
  Hello.
  [[close notice using fade over 30s]]
  Again.
end
`;
    const box = () => {
      const { x, y, width, height } = document.querySelector("#game-ui .notice")!.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    await showing(source, DESKTOP, async (page) => {
      await page.evaluate(() => window.styleRanks.until(".notice"));
      const before = await page.evaluate(box);
      await page.evaluate(() => window.styleRanks.click());
      await page.waitForFunction(async () => {
        await window.styleRanks.play(1);
        return document.querySelector("#game-ui .notice")?.hasAttribute("inert");
      });
      await page.evaluate(() => window.styleRanks.play(3));
      expect(await page.evaluate(box)).toEqual(before);
      await page.waitForFunction(async () => {
        await window.styleRanks.run(1);
        return !document.querySelector("#game-ui .notice");
      });
    });
  }, 120_000);
});

describe("a picture an author's style names", () => {
  test("is the one chosen ahead for the line that changes it", async () => {
    const source = `define image.plain_box {
  src = "${PIXEL}"
}
define image.action_box {
  src = "${PIXEL}"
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
define style.box {
  image = "plain_box"
  (@showing(action)) {
    image = "action_box"
  }
}
scene start
  SAM: Hello there.
  The door opens.
end
`;
    await showing(source, DESKTOP, async (page) => {
      const before = (await page.evaluate(() => window.styleRanks.chosen())).length;
      await page.evaluate(() => window.styleRanks.click());
      await page.evaluate(() => window.styleRanks.until(".action > .content"));
      await page.waitForFunction(async (count) => {
        await window.styleRanks.run(1);
        return window.styleRanks.chosen().length > count;
      }, before);
      expect((await page.evaluate(() => window.styleRanks.chosen())).slice(before)).toEqual(["action_box"]);
    });
  }, 120_000);
});

describe("a picture in a layout that enters", () => {
  test.each([
    ["is chosen ahead", "", ["action_box", "action_box"]],
    ["is not when an author's style keeps the layout hidden", `override style.second {\n  display = "none"\n}\n`, ["action_box"]],
  ])("%s", async (_, style, expected) => {
    const picture = `define style.box {
  image = "plain_box"
  (@showing(second)) {
    image = "action_box"
  }
}
`;
    const source = `define image.plain_box {
  src = "${PIXEL}"
}
define image.action_box {
  src = "${PIXEL}"
}
layout panel {
  box { image }
  slot { first | second }
}
layout first {
  text "First"
}
layout second {
  plate { image }
}
${picture}define style.second {
  (>> plate) { image = "plain_box" }
  (@showing(second)) {
    (>> plate) { image = "action_box" }
  }
}
${style}scene start
  [[open panel to first]]
  Hello.
  [[open panel to second using fade over 0.2s]]
  Again.
end
`;
    await showing(source, DESKTOP, async (page) => {
      await page.evaluate(() => window.styleRanks.until(".first"));
      const before = (await page.evaluate(() => window.styleRanks.chosen())).length;
      await page.evaluate(() => window.styleRanks.click());
      await page.waitForFunction(async () => {
        await window.styleRanks.run(1);
        return document.querySelector("#game-ui .second") && !document.querySelector("#game-ui .first");
      });
      expect((await page.evaluate(() => window.styleRanks.chosen())).slice(before)).toEqual(expected);
    });
  }, 120_000);
});

describe("a style named after a layout of one kind of line (I-3605)", () => {
  test("colours that layout and its text, and no `content` in another layout", async () => {
    const source = `define character.mia {
  name = "MIA"
}
override style.dialogue {
  background_color = "${AUTHORED}"
  (> content) { color = "${AUTHORED}" }
}
layout postcard {
  frame { content #kind=dialogue #variant=aside { text } }
}
scene start
  MIA: In the dialogue layout.
  MIA [aside]: On the postcard.
end
`;
    await showing(source, DESKTOP, async (page) => {
      await page.evaluate(() => window.styleRanks.until(".dialogue > .content"));
      expect((await look(page, ".dialogue")).background).toBe(AUTHORED);
      const spoken = await look(page, ".dialogue > .content");
      expect(spoken.color).toBe(AUTHORED);
      expect(spoken.background).not.toBe(AUTHORED);
      await page.evaluate(() => window.styleRanks.click());
      await page.evaluate(() => window.styleRanks.click());
      await page.evaluate(() => window.styleRanks.until(".postcard .content"));
      const written = await look(page, ".postcard .content");
      expect(written.background).not.toBe(AUTHORED);
      expect(written.color).not.toBe(AUTHORED);
    });
  }, 120_000);
});

describe("the selectors of the two style sheets", () => {
  test("name no id in the built-in one, and one id more than it in the author's", async () => {
    const source = `layout mine {
  text "Hi"
}
define style.mine {
  color = "red"
}
scene start
  Hello.
end
`;
    await showing(source, DESKTOP, async (page) => {
      const sheets = await page.evaluate(() => {
        const selectors = (rules: CSSRuleList): string[] =>
          [...rules].flatMap((rule) => [
            ...("selectorText" in rule ? [rule.selectorText as string] : []),
            ...("cssRules" in rule ? selectors(rule.cssRules as CSSRuleList) : []),
          ]);
        return [...document.styleSheets]
          .filter(({ ownerNode }) => (ownerNode as Element).closest("#game-ui"))
          .map(({ cssRules }) => selectors(cssRules).map((selector) => selector.replaceAll("spark-web-player #game", "")));
      });
      const holding = (text: string) => sheets.find((selectors) => selectors.some((selector) => selector.includes(text))) ?? [];
      const named = (selectors: string[]) => selectors.filter((selector) => selector.replace(/\[[^\]]*\]/g, "").includes("#"));
      expect(holding("[data-layout-root]").length).toBeGreaterThan(300);
      expect(named(holding("[data-layout-root]"))).toEqual([]);
      expect(named(holding(".mine"))).toEqual(["#game .mine"]);
    });
  }, 120_000);
});
