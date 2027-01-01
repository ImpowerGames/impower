// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Box {
  top: number;
  bottom: number;
  height: number;
}

interface Sample {
  shown: string;
  handset: Box;
  compose: Box;
  draft: Box & {
    visibility: string;
    opacity: number;
    presence: string | null;
    marker: string | null;
    text: string;
    lines: number;
    letters: number;
    typed: number;
  };
  rule: { visibility: string };
  before: { visibility: string };
  messages: (Box & { text: string; letters: number; typed: number })[];
  entries: { text: string; visibility: string; letters: number; typed: number }[];
}

const REPLY = "Anything you can do about it? Because I would rather not wait out here all night.";

const EXAMPLE = `layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

define style.phone {
  (>> handset) { width = "220px" }
  (>> rule) { height = "2px", background_color = "#888888", visibility = "visible" }
  (>> draft) {
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
    (@before) {
      content = "Draft"
      visibility = "visible"
    }
  }
}

scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: ${REPLY} >
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "held-room-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/heldRoomPage.ts")],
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

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).heldRoomProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

describe("in Chromium, the reply strip beside a gathered thread (I-3168)", () => {
  let page: Page;
  let first: Sample;
  let locked: Sample;
  let lockedShown: Sample;
  let started: Sample;
  let starting: Sample;
  let settled: Sample;

  beforeAll(async () => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
    page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "heldRoomProbe" in window);
    first = await call<Sample>(page, "start", EXAMPLE, css, "position: relative; width: 640px; height: 480px;");
    locked = await call<Sample>(page, "untilStarts", "doors locked");
    lockedShown = await call<Sample>(page, "untilMessageShows", "doors locked");
    started = await call<Sample>(page, "untilStarts", REPLY);
    starting = await call<Sample>(page, "untilDraftShows");
    settled = await call<Sample>(page, "finish");
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the draft holds a reply that takes more than one line, from the run's first line", () => {
    expect(first.shown).toBe("slight problem");
    expect(first.draft.text).toBe(REPLY);
    expect(first.draft.lines).toBeGreaterThan(1);
    expect(first.draft.visibility).toBe("hidden");
    expect(settled.draft.lines).toBe(first.draft.lines);
  });

  test("the draft's box and the strip's box are the same size before and after the reply starts", () => {
    for (const sample of [locked, lockedShown, started, starting, settled]) {
      near(sample.draft.height, first.draft.height, `draft height while "${sample.shown}" shows`);
      near(sample.draft.top, first.draft.top, `draft top while "${sample.shown}" shows`);
      near(sample.compose.height, first.compose.height, `strip height while "${sample.shown}" shows`);
      near(sample.compose.top, first.compose.top, `strip top while "${sample.shown}" shows`);
    }
  });

  test("the messages keep their place when the reply starts", () => {
    expect(lockedShown.messages.map((m) => m.text)).toEqual(["slight problem", "doors locked"]);
    for (const message of lockedShown.messages) {
      const later = starting.messages.find((m) => m.text === message.text);
      expect(later, `"${message.text}" still shown`).toBeDefined();
      near(later!.top, message.top, `"${message.text}" top`);
    }
  });

  test("the draft's @initial look applies when the reply starts and not before, and the rule and the `@before` decoration are unseen while the room is held", () => {
    for (const sample of [first, locked, lockedShown]) {
      expect(sample.draft.presence, `while "${sample.shown}" shows`).toBeNull();
      expect(sample.draft.opacity, `while "${sample.shown}" shows`).toBe(1);
      expect(sample.rule.visibility, `while "${sample.shown}" shows`).toBe("hidden");
      expect(sample.before.visibility, `while "${sample.shown}" shows`).toBe("hidden");
    }
    expect(starting.draft.visibility).toBe("visible");
    expect(starting.draft.opacity).toBeLessThan(1);
    expect(starting.rule.visibility).toBe("visible");
    expect(starting.before.visibility).toBe("visible");
    expect(settled.draft.opacity).toBe(1);
  });

  test("a reserved message is laid out with no letter revealed until its line types it (I-3210)", () => {
    const reserved = first.entries.find((e) => e.text === "doors locked")!;
    expect(reserved.visibility).toBe("hidden");
    expect(reserved.letters).toBe("doors locked".length);
    expect(reserved.typed).toBe(0);
    const typed = settled.entries.find((e) => e.text === "doors locked")!;
    expect(typed.visibility).toBe("visible");
    expect(typed.typed).toBe(typed.letters);
  });

  test("the reply types out in the room held for it", () => {
    expect(starting.draft.letters).toBe(REPLY.length);
    expect(starting.draft.typed).toBeLessThan(REPLY.length);
    expect(settled.draft.typed).toBe(REPLY.length);
  });
});

const NESTED = EXAMPLE.replace(
  `layout phone {
  handset {`,
  `layout handset_screen {
  slot { phone }
  compose {
    content.draft #kind=dialogue #variant=send #clear {
      rule
      text
    }
  }
}

layout phone {
  handset {`,
).replace(
  `    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
`,
  "",
).replace("[[open phone]]", "[[open handset_screen to phone]]");

const openPage = async (source: string) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "heldRoomProbe" in window);
  const first = await call<Sample>(
    page,
    "start",
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
  );
  return { page, first };
};

describe("in Chromium, on the browser's clock, a reserved message of a gathered run (I-3210)", () => {
  test("is laid out with no letter revealed while reserved, and types out letter by letter once its line starts", async () => {
    const { page, first } = await openPage(EXAMPLE);
    try {
      const doors = (sample: Sample) => sample.entries.find((e) => e.text === "doors locked")!;
      const reserved = doors(first);
      expect(reserved.visibility).toBe("hidden");
      expect(reserved.letters).toBe("doors locked".length);
      expect(reserved.typed).toBe(0);
      const counts = [doors(await call<Sample>(page, "untilMessageShows", "doors locked")).typed];
      for (let i = 0; i < 40 && counts.at(-1)! < reserved.letters; i += 1) {
        await call(page, "tick", 20);
        const now = doors(await call<Sample>(page, "sample"));
        if (now.visibility === "visible") {
          counts.push(now.typed);
        }
      }
      expect(counts.some((count) => count > 0 && count < reserved.letters)).toBe(true);
      expect(counts.at(-1)).toBe(reserved.letters);
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

describe("in Chromium, a held reply strip across saves and layouts (I-3168)", () => {
  test("restoring a save where the room is held, twice, and then one where the reply was typed shows the reply", async () => {
    const { page, first } = await openPage(EXAMPLE);
    try {
      expect(first.draft.marker).toBe("");
      const early = await call<string>(page, "saveHere");
      const typed = await call<Sample>(page, "untilTyped", REPLY);
      expect(typed.draft.visibility).toBe("visible");
      const later = await call<string>(page, "saveHere");
      for (let i = 0; i < 2; i += 1) {
        const held = await call<Sample>(page, "load", early);
        expect(held.shown).toBe("slight problem");
        expect(held.draft.marker).toBe("");
        expect(held.draft.visibility).toBe("hidden");
      }
      const resumed = await call<Sample>(page, "load", later);
      expect(resumed.shown).toBe(REPLY);
      expect(resumed.draft.marker).toBeNull();
      expect(resumed.draft.visibility).toBe("visible");
      expect(resumed.draft.text).toBe(REPLY);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("a draft in the stream layout's outer layout holds the reply's room from the first line", async () => {
    const { page, first } = await openPage(NESTED);
    try {
      expect(first.shown).toBe("slight problem");
      expect(first.draft.marker).toBe("");
      expect(first.draft.visibility).toBe("hidden");
      expect(first.draft.text).toBe(REPLY);
      const typed = await call<Sample>(page, "untilTyped", REPLY);
      expect(typed.draft.visibility).toBe("visible");
      near(typed.draft.height, first.draft.height, "the draft's height");
      near(typed.compose.height, first.compose.height, "the strip's height");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
