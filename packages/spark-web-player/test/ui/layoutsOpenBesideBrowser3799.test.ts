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

const PEOPLE = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

const words = (name: string, leave: string, arrive: string, colour: string) => `override style.${name} {
  (> content) {
    opacity = 1
    color = "transparent"
    background = "${colour}"
    (>> stroke) { opacity = 0 }
    transition = "opacity ${arrive} linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 transition_duration = "${leave}" }
  }
}
`;

const RED = "rgb(255, 0, 0)";
const GREEN = "rgb(0, 128, 0)";

const LONG = "This one goes on and on, so that its box has to grow well past the height it has for a few words. ".repeat(6).trim();

type Written = Partial<Record<"extra" | "lines" | "leave" | "arrive" | "speech" | "narration", string>>;

const BUILTIN = ({ extra = "", lines = "", leave = "0.6s", arrive = "0.2s", speech = arrive, narration = arrive }: Written = {}) => `${PEOPLE}
${words("dialogue", leave, speech, GREEN)}
${words("action", leave, narration, RED)}
${extra}

scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LONG_SPEECH = `MIA: <speed=0>${LONG}`;

const NARRATION = "<speed=0>They leave the room, and nobody says a word for a while.";

const TO_NARRATION = `${LONG_SPEECH}
${NARRATION}`;

const TO_SPEECH = `${NARRATION}
${LONG_SPEECH}`;

const MENU = (line: string, extra = "") => `${PEOPLE}
override config.ui {
  layouts_initial = { "main", "menu/pause" }
}

layout menu {
  panel { slot { pause | settings } }
}

layout pause {
  paused { text "Paused" }
}

layout settings {
  chosen { text "Settings" }
}

layout save {
  saved { text "Save" }
}

layout bag {
  carried { text "Bag" }
}

define style.menu {
  position = "absolute"
  inset = "0"
  (>> panel) {
    position = "absolute"
    inset = "0"
  }
}

define style.pause {
  (>> paused) {
    background = "${RED}"
    width = "300px"
    height = "200px"
  }
}

define style.settings {
  (>> chosen) {
    background = "${GREEN}"
    width = "300px"
    height = "200px"
  }
}
${extra}

scene start
  [[open menu to pause]]
  <speed=0>One.
  ${line}
  <speed=0>Two.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "layouts-beside-"));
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

const PARTS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

const pressInParts = (page: Page, selectors: string[], old: string, next: string) =>
  call<{ moments: Moment[]; starts: number[] }>(page, "pressInParts", selectors, old, next, PARTS);

const slowDown = (page: Page, ms: number) =>
  page.evaluate((ms) => {
    const work = () => {
      const until = performance.now() + ms;
      while (performance.now() < until) {
        continue;
      }
      requestAnimationFrame(work);
    };
    requestAnimationFrame(work);
  }, ms);

const seenOf = (moments: Moment[], selector: string) => moments.map(({ seen }) => seen[selector]!);

const pixelAt = async (page: Page, x: number, y: number): Promise<number[]> => {
  const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot.toString("base64"));
};

const pixelWhereBothStand = async (page: Page, leaving: string, arriving: string) => {
  const spot = await call<{ x: number; y: number } | undefined>(page, "freezeBoth", leaving, arriving);
  return spot ? pixelAt(page, spot.x, spot.y) : "never on the page together";
};

const SIDES = ["x", "y", "width", "height"] as const;

const short = (seen: Seen | undefined) => (seen ? SIDES.map((side) => seen[side].toFixed(1)).join(" ") : "nothing");

const stands = (seen: readonly Seen[], where: Seen, what: string) => {
  expect(seen.length, what).toBeGreaterThan(0);
  for (const each of seen) {
    expect(
      SIDES.every((side) => Math.abs(each[side] - where[side]) <= 0.6),
      `${what}: ${short(each)}, not ${short(where)}`,
    ).toBe(true);
  }
};

const leaving = (moments: Moment[], selector: string) => seenOf(moments, selector).flatMap((all) => all.filter((seen) => seen.leaving));

const staying = (moments: Moment[], selector: string) =>
  seenOf(moments, selector).flatMap((all) => all.filter((seen) => !seen.leaving && seen.width > 0));

const after = (moments: Moment[], selector: string) => {
  const first = moments.findIndex(({ seen }) => seen[selector]!.some((each) => each.leaving));
  expect(first, `${selector} never left`).toBeGreaterThan(0);
  return moments.slice(first);
};

const heights = (moments: Moment[], selector: string) =>
  seenOf(moments, selector)
    .map(([seen]) => Math.round(seen!.height))
    .filter((height, i, all) => height !== all[i - 1]);

const both = (moments: Moment[], old: string, next: string) =>
  moments.filter(({ seen }) => {
    const [a, b] = [seen[old]!.find((each) => each.leaving), seen[next]!.find((each) => !each.leaving)];
    return a && b && a.shown > 0.05 && a.shown < 0.95 && b.shown > 0.05 && b.shown < 0.95;
  });

const OVER = (lines: string, extra = "") => `${PEOPLE}
replace layout main {
  content #kind=action #clear { text }
}

layout save {
  saved { text "Save" }
}

layout bag {
  carried { text "Bag" }
}

define style.save {
  (>> saved) {
    background = "${RED}"
    width = "300px"
    height = "200px"
  }
}

define style.bag {
  (>> carried) {
    background = "${GREEN}"
    width = "300px"
    height = "200px"
  }
}
${extra}

scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const HANDSET = `${PEOPLE}
replace layout main {
  content #kind=action #clear { text }
}

layout talk {
  talkframe { slot { phone | after } }
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.3s #replace=run #stack=bottom {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear { text }
    }
  }
}

layout after {
  note { text "After" }
}

define style.talk {
  (>> talkframe) {
    position = "absolute"
    inset = "0"
    display = "flex"
    flex_direction = "column"
  }
}

define style.phone {
  (>> handset) {
    display = "flex"
    flex_direction = "column"
    height = "400px"
    width = "300px"
  }
  (>> compose) {
    margin_top = "120px"
  }
  (>> bubble) {
    transition = "layout 60s linear"
  }
}

define style.after {
  (>> note) {
    height = "40px"
    width = "200px"
  }
}

scene start
  [[open talk to phone]]
  MIA [receive]: One.
  SAM [send]: Got it. >
  [[open talk to after]]
  <speed=0>Two.
end
`;

describe("in Chromium, a layout that opens stands beside the one it replaces (I-3799)", () => {
  test("the words of narration are at their place from their first frame while the box around them gets shorter, and the old name and words keep theirs", async () => {
    await inPage(BUILTIN({ lines: TO_NARRATION, leave: "60s", narration: "60s" }), async (page) => {
      const { moments } = await pressInParts(page, [".textbox", ".speakername", ".dialogue > .content", ".action > .content"], ".dialogue > .content", ".action > .content");
      const before = moments[0]!.seen;
      const last = moments.at(-1)!.seen;
      expect(before[".textbox"]![0]!.height - last[".textbox"]![0]!.height).toBeGreaterThan(50);
      expect(heights(moments, ".textbox")).toHaveLength(2);
      stands(leaving(moments, ".speakername"), before[".speakername"]![0]!, "the old name");
      stands(leaving(moments, ".dialogue > .content"), before[".dialogue > .content"]![0]!, "the old words");
      stands(staying(after(moments, ".dialogue > .content"), ".action > .content"), last[".action > .content"]![0]!, "the new words");
      expect(both(moments, ".dialogue > .content", ".action > .content").length).toBeGreaterThanOrEqual(PARTS.length);
      expect(last[".dialogue > .content"]).toEqual([]);
      expect(last[".speakername"]).toEqual([]);
    });
  }, 120_000);

  test.each([
    ["as fast as the page draws", 0],
    ["on a page that needs 100 ms for each frame", 100],
  ])("the name and words of speech are at their place from their first frame while the box grows, and nothing in the old narration moves, %s", async (_, busy) => {
    await inPage(BUILTIN({ lines: TO_SPEECH, leave: "60s", speech: "60s" }), async (page) => {
      await slowDown(page, busy);
      const { moments } = await pressInParts(page, [".textbox", ".speakername", ".dialogue > .content", ".action > .content", ".action > .content .text"], ".action > .content", ".dialogue > .content");
      const before = moments[0]!.seen;
      const last = moments.at(-1)!.seen;
      expect(last[".textbox"]![0]!.height - before[".textbox"]![0]!.height).toBeGreaterThan(50);
      expect(heights(moments, ".textbox")).toHaveLength(2);
      stands(leaving(moments, ".action > .content"), before[".action > .content"]![0]!, "the old narration");
      stands(leaving(moments, ".action > .content .text"), before[".action > .content .text"]![0]!, "its text");
      const line = after(moments, ".action > .content");
      stands(staying(line, ".speakername"), last[".speakername"]![0]!, "the new name");
      stands(staying(line, ".dialogue > .content"), last[".dialogue > .content"]![0]!, "the new words");
      expect(both(moments, ".action > .content", ".dialogue > .content").length).toBeGreaterThanOrEqual(PARTS.length);
      expect(last[".action > .content"]).toEqual([]);
    });
  }, 120_000);

  test("in a box that glides to its new height, the old words go with it and never jump", async () => {
    const extra = 'override style.textbox { transition = "layout 0.4s linear" }';
    await inPage(BUILTIN({ lines: TO_NARRATION, extra }), async (page) => {
      const moments = await call<Moment[]>(page, "press", [".textbox", ".dialogue > .content"], 1000);
      const down = moments.map(({ seen }) => ({ box: seen[".textbox"]![0]!.y, old: seen[".dialogue > .content"]![0]?.y }));
      const kept = down.filter(({ old }) => old !== undefined).map(({ box, old }) => old! - box);
      expect(down.at(-1)!.box - down[0]!.box).toBeGreaterThan(50);
      for (const [i, away] of kept.entries()) {
        expect(Math.abs(away - kept[0]!), `frame ${i}: ${away}, not ${kept[0]}`).toBeLessThan(1);
      }
    });
  }, 120_000);

  test("in a box that glides to its new height, an old layout that covers the box keeps its own size", async () => {
    const extra = `override style.textbox { transition = "layout 60s linear" }
override style.action { position = "absolute" inset = "0" }`;
    await inPage(BUILTIN({ lines: TO_SPEECH, extra, leave: "60s", speech: "60s" }), async (page) => {
      const { moments } = await pressInParts(page, [".textbox", ".action", ".action > .content"], ".action > .content", ".dialogue > .content");
      const box = heights(moments, ".textbox");
      expect(box.at(-1)! - box[0]!).toBeGreaterThan(50);
      expect(box.length).toBeGreaterThan(PARTS.length);
      for (const selector of [".action", ".action > .content"]) {
        const [old] = moments[0]!.seen[selector]!;
        const sizes = leaving(moments, selector).map(({ width, height }) => Math.hypot(width - old!.width, height - old!.height));
        expect(sizes.length).toBeGreaterThanOrEqual(PARTS.length);
        expect(Math.max(...sizes), selector).toBeLessThan(1);
      }
    });
  }, 120_000);

  test.each([
    ["narration over speech", TO_NARRATION, ".dialogue > .content", ".action > .content", [255, 0, 0]],
    ["speech over narration", TO_SPEECH, ".action > .content", ".dialogue > .content", [0, 128, 0]],
  ])("the arriving words are drawn above the leaving ones from their first frame: %s", async (_, lines, old, next, colour) => {
    await inPage(BUILTIN({ lines, arrive: "0s" }), async (page) => {
      await call(page, "press", [], 1);
      expect(await pixelWhereBothStand(page, old, next)).toEqual(colour);
    });
  }, 120_000);

  test.each([
    ["the old layout stands in a frame of its own", 'override style.dialogue { position = "absolute" bottom = "0" left = "0" right = "0" }', TO_NARRATION, ".dialogue > .content"],
    ["the old layout covers its frame", 'override style.action { position = "absolute" inset = "0" }', TO_SPEECH, ".action > .content"],
    ["the old layout stands against the frame", 'override style.dialogue { position = "relative" top = "10px" }', TO_NARRATION, ".dialogue > .content"],
  ])("a root whose position an author changed keeps its place: %s", async (_, extra, lines, old) => {
    await inPage(BUILTIN({ lines, extra }), async (page) => {
      const next = old === ".action > .content" ? ".dialogue > .content" : ".action > .content";
      const moments = await call<Moment[]>(page, "press", [old, next], 1100);
      stands(leaving(moments, old), moments[0]!.seen[old]![0]!, "the old words");
      stands(staying(after(moments, old), next), moments.at(-1)!.seen[next]![0]!, "the new words");
      expect(moments.at(-1)!.seen[old]).toEqual([]);
    });
  }, 120_000);

  test("a layout written with `replace` over a built-in one leaves and arrives as the built-in one does", async () => {
    const extra = `replace layout action {
  content #clear { text }
  ribbon { text "!" }
}

override style.action {
  (>> ribbon) {
    position = "absolute"
    top = "4px"
    right = "4px"
  }
}
`;
    await inPage(BUILTIN({ lines: `${TO_SPEECH}\n${NARRATION}`, extra }), async (page) => {
      const moments = await call<Moment[]>(page, "press", [".action > .content", ".ribbon", ".dialogue > .content"], 1100);
      for (const selector of [".action > .content", ".ribbon"]) {
        stands(leaving(moments, selector), moments[0]!.seen[selector]![0]!, selector);
      }
      const back = await call<Moment[]>(page, "press", [".action > .content", ".ribbon", ".dialogue > .content"], 1100);
      stands(leaving(back, ".dialogue > .content"), back[0]!.seen[".dialogue > .content"]![0]!, "the old words");
      for (const selector of [".action > .content", ".ribbon"]) {
        stands(staying(after(back, ".dialogue > .content"), selector), back.at(-1)!.seen[selector]![0]!, selector);
      }
    });
  }, 120_000);

  test("in a slot of a box that is no row or column, narration written before it does not draw over the speech that replaces it", async () => {
    const source = `${PEOPLE}
replace layout textbox {
  plain { slot { dialogue | action } }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (>> plain) {
    display = "block"
    position = "relative"
    height = "300px"
  }
}

${words("dialogue", "0.6s", "0s", GREEN)}
${words("action", "0.6s", "0s", RED)}

scene start
  ${NARRATION}
  ${LONG_SPEECH}
  ${NARRATION}
end
`;
    await inPage(source, async (page) => {
      await call(page, "press", [], 1);
      expect(await pixelWhereBothStand(page, ".action > .content", ".dialogue > .content")).toEqual([0, 128, 0]);
    });
    await inPage(source, async (page) => {
      await call(page, "press", [], 900);
      await call(page, "press", [], 1);
      expect(await pixelWhereBothStand(page, ".dialogue > .content", ".action > .content")).toEqual([255, 0, 0]);
    });
  }, 120_000);

  test("a page of a menu and the page it was left for cross-fade in the same place", async () => {
    await inPage(MENU("[[open menu to settings using fade over 60s wait]]"), async (page) => {
      const { moments, starts } = await pressInParts(page, [".paused", ".chosen"], ".paused", ".chosen");
      const crossing = both(moments, ".paused", ".chosen");
      expect(crossing.length).toBeGreaterThanOrEqual(PARTS.length);
      expect(starts).toEqual([starts[0], starts[0]]);
      for (const { seen } of crossing) {
        expect(Math.abs(seen[".paused"]![0]!.shown + seen[".chosen"]![0]!.shown - 1)).toBeLessThan(0.05);
        expect(short(seen[".chosen"]![0])).toBe(short(seen[".paused"]![0]));
      }
      expect(moments.at(-1)!.seen[".paused"]).toEqual([]);
      expect(moments.at(-1)!.seen[".chosen"]![0]!.shown).toBe(1);
    });
  }, 120_000);

  test("a layout closed `using fade` over the game and one opened `using fade` beside it cross-fade, the new one on top", async () => {
    await inPage(
      OVER(`[[open save]]
<speed=0>One.
[[close save using fade over 60s]] [[open bag using fade over 60s]] <speed=0>Two.`),
      async (page) => {
        const { moments, starts } = await pressInParts(page, [".saved", ".carried"], ".saved", ".carried");
        const crossing = both(moments, ".saved", ".carried");
        expect(crossing.length).toBeGreaterThanOrEqual(PARTS.length);
        expect(starts).toEqual([starts[0], starts[0]]);
        for (const { seen } of crossing) {
          expect(Math.abs(seen[".saved"]![0]!.shown + seen[".carried"]![0]!.shown - 1)).toBeLessThan(0.05);
        }
        expect(moments.at(-1)!.seen[".saved"]).toEqual([]);
      },
    );
    await inPage(
      OVER(`[[open save]]
<speed=0>One.
[[close save using fade over 0.6s]] [[open bag]] <speed=0>Two.`),
      async (page) => {
        await call(page, "press", [], 1);
        expect(await pixelWhereBothStand(page, ".saved", ".carried")).toEqual([0, 128, 0]);
      },
    );
  }, 120_000);

  test("a layout opened again while it still leaves takes the old one's place, and is on screen when its fade has ended, also after the browser has collected it", async () => {
    await inPage(
      OVER(`[[open save]]
<speed=0>One.
[[close save using fade over 0.8s]] <speed=0>Two. >>
[[open save using fade over 0.3s]] <speed=0>Three.
[[close save using fade over 0.2s]] <speed=0>Four.
[[open save using fade over 0.2s]] <speed=0>Five.`),
      async (page) => {
        const collect = async () => {
          const session = await page.context().newCDPSession(page);
          await session.send("HeapProfiler.collectGarbage");
          await session.send("HeapProfiler.collectGarbage");
          return (await call<Moment[]>(page, "watch", [".saved"], 40)).at(-1)!.seen[".saved"]!;
        };
        const again = await call<Moment[]>(page, "press", [".saved"], 1300);
        expect(Math.max(...seenOf(again, ".saved").map((all) => all.length))).toBe(1);
        expect(new Set(seenOf(again, ".saved").flatMap((all) => all.map(({ id }) => id))).size).toBe(2);
        expect(await collect()).toMatchObject([{ shown: 1, leaving: false }]);
        await call(page, "press", [], 500);
        expect(await collect()).toEqual([]);
        await call(page, "press", [], 500);
        expect(await collect()).toMatchObject([{ shown: 1, leaving: false }]);
      },
    );
  }, 120_000);

  test("what opens beside a thread that finishes its reply before it closes is at its place from its first frame, and the reply still travels", async () => {
    await inPage(HANDSET, async (page) => {
      const { moments } = await pressInParts(page, [".note", ".outgoing", ".handset"], ".outgoing", ".note");
      const last = moments.at(-1)!.seen;
      stands(staying(moments, ".note"), last[".note"]![0]!, "the new layout");
      const travel = leaving(moments, ".outgoing").map(({ y }) => Math.round(y));
      expect(new Set(travel).size, travel.join(", ")).toBeGreaterThanOrEqual(PARTS.length);
      stands(leaving(moments, ".handset"), moments[0]!.seen[".handset"]![0]!, "the thread");
      expect(last[".handset"]).toEqual([]);
    });
  }, 120_000);

  test("a click while both layouts move and the line types leaves the new one alone at its place", async () => {
    await inPage(MENU("[[open menu to settings using fade over 2s]] The settings are open now, and this line is still typing."), async (page) => {
      const moving = await call<Moment[]>(page, "press", [".paused", ".chosen"], 300);
      expect(moving.at(-1)!.seen[".paused"]).toHaveLength(1);
      const cut = await call<Moment[]>(page, "press", [".paused", ".chosen"], 100);
      expect(cut.at(-1)!.seen[".paused"]).toEqual([]);
      expect(cut.at(-1)!.seen[".chosen"]).toMatchObject([{ shown: 1, leaving: false }]);
      expect(await call(page, "marked")).toBe(0);
    });
    await inPage(BUILTIN({ lines: TO_NARRATION.replace(NARRATION, NARRATION.replace("<speed=0>", "")), leave: "3s", arrive: "3s" }), async (page) => {
      await call(page, "press", [], 300);
      const cut = await call<Moment[]>(page, "press", [".dialogue > .content", ".action > .content"], 100);
      expect(cut.at(-1)!.seen[".dialogue > .content"]).toEqual([]);
      expect(cut.at(-1)!.seen[".action > .content"]).toMatchObject([{ shown: 1, leaving: false }]);
    });
  }, 120_000);

  test("a step back and the preview show the settled page, with no layout that leaves", async () => {
    const source = MENU("[[open menu to settings using fade over 3s]] <speed=0>Now.");
    const only = async (page: Page, selector: string) => {
      expect(await call(page, "marked")).toBe(0);
      const { seen } = (await call<Moment[]>(page, "watch", [".paused", ".chosen"], 1)).at(-1)!;
      const other = selector === ".paused" ? ".chosen" : ".paused";
      expect(seen[selector]).toMatchObject([{ shown: 1 }]);
      expect(seen[other]).toEqual([]);
    };
    await inPage(source, async (page) => {
      await call(page, "press", [], 500);
      expect(await call(page, "marked")).toBeGreaterThan(0);
      await call(page, "stepBack", ".paused", true);
      await only(page, ".paused");
    });
    await inPage(
      source,
      async (page) => {
        const line = source.split("\n").findIndex((text) => text.includes("Now."));
        await call(page, "preview", line, ".chosen");
        await only(page, ".chosen");
      },
      false,
    );
  }, 180_000);

  test.each([
    ["pages of a menu trade `using fade`", MENU("[[open menu to settings using fade over 3s]] <speed=0>Now."), ".paused", ".chosen"],
    ["pages of a menu trade `using screenfade`", MENU("[[open menu to settings using screenfade over 3s]]"), ".paused", ".chosen"],
    ["layouts over the game trade `using fade`", OVER(`[[open save]]
<speed=0>One.
[[close save using fade over 3s]] [[open bag using fade over 3s]] <speed=0>Two.`), ".saved", ".carried"],
    ["speech and narration trade by their own styles", BUILTIN({ lines: TO_NARRATION, leave: "3s", arrive: "3s" }), ".dialogue > .content", ".action > .content"],
  ])("a save loaded while %s shows its own page, whole, also when the page is paused", async (_, source, old, next) => {
    const loads = async (from: "before" | "during", paused = false) =>
      inPage(source, async (page) => {
        const earlier = await call(page, "save");
        await call(page, "press", [], 500);
        expect(await call(page, "marked")).toBeGreaterThan(0);
        const saved = from === "before" ? earlier : await call(page, "save");
        if (paused) {
          await call(page, "pause");
        }
        await call(page, "loadSave", source, css, old, saved);
        const [here, gone] = from === "before" ? [old, next] : [next, old];
        const { seen } = (await call<Moment[]>(page, "watch", [old, next], 1)).at(-1)!;
        expect(seen[here], `the save made ${from} the line`).toMatchObject([{ shown: 1, leaving: false }]);
        expect(seen[gone], `the save made ${from} the line`).toEqual([]);
        expect(await call(page, "marked")).toBe(0);
      });
    await loads("before");
    await loads("during");
    await loads("before", true);
  }, 180_000);

  test("what an effect left on a layout that stays does not outlive its game", async () => {
    const source = OVER(`[[open save]]
<speed=0>One.
[[animate saved with fadeout over 0.2s]] <speed=0>Two.`);
    await inPage(source, async (page) => {
      const earlier = await call(page, "save");
      const faded = await call<Moment[]>(page, "press", [".saved"], 500);
      expect(faded.at(-1)!.seen[".saved"]).toMatchObject([{ shown: 0 }]);
      await call(page, "loadSave", source, css, ".saved", earlier);
      expect((await call<Moment[]>(page, "watch", [".saved"], 1)).at(-1)!.seen[".saved"]).toMatchObject([{ shown: 1 }]);
    });
  }, 120_000);

  test.each([
    ["a fade out", "[[animate veiled with fadeout over 0.2s]]", 0],
    ["a fade out that takes no time", "[[animate veiled with fadeout over 0s]]", 0],
    ["a dimming", "[[animate veiled with dim over 0.2s]]", 0.4],
    ["a dimming of what is inside it", "[[animate veiled with dimfold over 0.2s]]", 0.4],
  ])("what %s left on a layout is there after each load of a save made later", async (_, line, shown) => {
    const source = OVER(
      `[[open veil]]
<speed=0>One.
${line} <speed=0>Two.
<speed=0>Three.`,
      `layout veil {
  veiled { fold }
}

define style.veil {
  (>> fold) {
    width = "300px"
    height = "200px"
  }
}

define animation.dim {
  keyframes { { opacity = "0.4" } }
  timing { fill = "both" }
}

define animation.dimfold {
  target = layer.fold
  keyframes { { opacity = "0.4" } }
  timing { fill = "both" }
}`,
    );
    await inPage(source, async (page) => {
      const see = async () => (await call<Moment[]>(page, "watch", [".fold"], 1)).at(-1)!.seen[".fold"]!.map((each) => Number(each.shown.toFixed(2)));
      await call(page, "press", [], 500);
      await call(page, "press", [], 300);
      expect(await see(), "played").toEqual([shown]);
      const saved = await call(page, "save");
      const told: number[][] = [];
      for (let load = 0; load < 3; load += 1) {
        await call(page, "loadSave", source, css, ".fold", saved);
        told.push(await see());
      }
      await call(page, "loadSave", source, css, ".fold");
      told.push(await see());
      expect(told.flat(), "three loads on the same page and one on a new page").toEqual([shown, shown, shown, shown]);
    });
  }, 120_000);

  test("a page its game lets go of while a layout leaves keeps the new layout at its place, without the old one", async () => {
    await inPage(MENU("[[open menu to settings using fade over 3s]] <speed=0>Now."), async (page) => {
      const place = (await call<Moment[]>(page, "press", [".chosen"], 500)).at(-1)!.seen[".chosen"]![0]!;
      await call(page, "letGo");
      const moments = await call<Moment[]>(page, "watch", [".paused", ".chosen"], 200);
      stands(staying(moments, ".chosen"), place, "the new layout");
      expect(seenOf(moments, ".paused").flat()).toEqual([]);
    });
  }, 120_000);

  test("two pages traded `using screenfade` change places only while the screen is black", async () => {
    await inPage(MENU("[[open menu to settings using screenfade over 1s]]"), async (page) => {
      const moments = await call<Moment[]>(page, "press", [".paused", ".chosen", ".screen"], 1300);
      const page_ = (seen: Record<string, Seen[]>) => [".paused", ".chosen"].filter((name) => seen[name]!.some((each) => each.shown > 0));
      const pages = moments.map(({ seen }) => page_(seen).join("+"));
      expect(pages.filter((name, i) => name !== pages[i - 1])).toEqual([".paused", ".chosen"]);
      const traded = pages.indexOf(".chosen");
      const black = seenOf(moments, ".screen").map(([screen]) => screen!.shown);
      const frame = (moments[traded]!.at - moments[traded - 1]!.at) / 1000;
      expect(Math.min(...black.slice(0, traded))).toBeLessThan(0.5);
      expect(Math.min(...black.slice(traded - 1, traded + 1))).toBeGreaterThan(0.9 - 2 * frame);
      expect(black.at(-1)).toBeLessThan(0.05);
    });
  }, 120_000);
});
