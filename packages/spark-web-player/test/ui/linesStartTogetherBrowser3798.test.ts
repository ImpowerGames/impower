// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Moment } from "./harness/leavingPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const PEOPLE = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

define image.mia {
  src = "https://example.com/mia.png"
}

define image.sam {
  src = "https://example.com/sam.png"
}
`;

const fades = (name: string, leave: string, arrive = leave, extra = "", layout = "main") => `override style.${layout} {
  (>> ${name}) {
    opacity = 1
    transition = "opacity ${arrive} linear"
    ${extra}
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 transition_duration = "${leave}" }
  }
}
`;

const CAST = `${PEOPLE}
replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
}

replace layout textbox {
  frame { slot { dialogue | action | title | heading | transitional | exchange } }
}

replace layout dialogue {
  content.said #clear { text }
}

override style.cast {
  display = "flex"
  position = "absolute"
  inset = "0"
  align_items = "flex-start"
  padding = "20px"
  (> *) {
    margin_left = "0"
    position = "static"
    top = "auto"
    left = "auto"
    width = "120px"
    height = "160px"
    flex_shrink = 0
  }
}

${fades("actor", "0.6s", "0.3s", 'background = "rgb(0, 128, 0)"', "stage")}

scene start
  MIA:
    [[mia]]
    Follow me.
  SAM:
    [[sam]]
    Where to?
end
`;

const SHARED = (rest: string) => `${PEOPLE}
replace layout main {
  frame {
    speakername #clear { text }
    content.said #kind=dialogue #clear { text }
    content.told #kind=action #clear { text }
  }
}

${rest}
`;

const COLOURS = SHARED(`${fades("said", "0.25s", "0.1s")}
${fades("speakername", "0.5s", "0.1s")}

override style.main {
  (>> frame) {
    color = "rgb(0, 0, 0)"
  }
  (@showing(dialogue)) {
    (>> frame) {
      (>> speakername) { color = "rgb(0, 0, 200)" }
      (>> said) { color = "rgb(200, 0, 0)" }
    }
  }
  (@showing(action)) {
    (>> frame) {
      (>> speakername) { color = "rgb(0, 200, 0)" }
      (>> said) { color = "rgb(0, 200, 0)" }
    }
  }
}

scene start
  MIA: Follow me.
  They leave.
end
`);

const HELD_MS = 60;

const INDICATOR = `${PEOPLE}
override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition = "opacity 0.2s linear"
    }
  }
}

scene start
  MIA: Follow me.
  SAM: Where to?
  SAM: This way?
end
`;

const RETURNS = SHARED(`${fades("speakername", "3s", "1.2s")}

scene start
  MIA: Hm.
  They nod. >>
  MIA: So.
end
`);

const OUTLASTS = SHARED(`${fades("speakername", "2s", "0.1s")}

scene start
  MIA: Hm.
  <speed=0>They nod.
  They wait.
end
`);

const TYPED = "This is a longer line, and it goes on typing well after the new portrait has arrived.";

const SLOWLY = `define typewriter.slow {
  letter_pause = 0.08
}

${CAST.replace("Where to?", TYPED).replace("content.said #kind=dialogue #clear { text }", "content.said #kind=dialogue #clear #typewriter=slow { text }")}`;

const MARGINS = SHARED(`override style.main {
  (>> frame) {
    display = "flex"
    flex_direction = "column"
    padding = "20px"
  }
  (>> speakername) {
    margin_left = "40px"
    margin_top = "20px"
    opacity = 1
    transition = "all 0.5s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  MIA: Follow me.
  They leave.
end
`);

const CARDS = `${PEOPLE}
store flipped = false

replace layout main {
  holder {
    if flipped then
      card.second { text "Second" }
    else
      card.first { text "First" }
    end
  }
  content.told #kind=action #clear { text }
}

override style.main {
  (>> holder) {
    display = "block"
    position = "relative"
    padding = "20px"
  }
  (>> first) {
    z_index = 5
    background = "rgb(255, 0, 0)"
  }
  (>> second) {
    background = "rgb(0, 128, 0)"
  }
}

override style.card {
  position = "static"
  width = "160px"
  height = "120px"
  color = "transparent"
  opacity = 1
  transition = "opacity 0.2s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 transition_duration = "0.8s" }
}

scene start
  One.
  & flipped = true
  Two.
end
`;

interface Siblings {
  frame: string;
  words: string;
  back?: string;
  badge?: string;
  order?: string[];
  arriving?: string;
  around?: string;
}

const BEFORE = ({
  frame,
  words,
  back = "z_index = -1",
  badge = 'position = "absolute" top = "0" left = "0"',
  order = ["content.said #kind=dialogue #clear", "content.told #kind=action #clear", "badge"],
  arriving = "",
  around = "",
}: Siblings) => `${PEOPLE}
replace layout main {
  frame {
    backing { text "." }
    ${order.map((name) => `${name} { text ${name === "badge" ? '"."' : ""} }`).join("\n    ")}
  }
  cover { text "." }
}

override style.main {
  (>> cover) {
    position = "absolute"
    top = "0"
    left = "60px"
    width = "40px"
    height = "200px"
    background = "rgb(255, 255, 0)"
  }
  (>> frame) {
    position = "relative"
    width = "300px"
    height = "200px"
    ${frame}
  }
  (>> backing) {
    position = "absolute"
    inset = "0"
    background = "rgb(0, 0, 90)"
    ${back}
  }
  (>> said) {
    ${words}
    inset = "auto"
    margin = "0"
    padding = "0"
    align_self = "flex-start"
    flex_shrink = 0
    width = "200px"
    height = "120px"
    color = "transparent"
    background = "rgb(0, 128, 0)"
    opacity = 1
    transition = "opacity 0.15s linear"
    (@initial) { opacity = 0 }
    ${arriving}
  }
  (>> told) {
    ${words}
    inset = "auto"
    margin = "0"
    padding = "0"
    align_self = "flex-start"
    flex_shrink = 0
    width = "260px"
    height = "120px"
    color = "transparent"
    background = "rgb(255, 0, 0)"
    opacity = 1
    (@hide) { opacity = 0 transition = "opacity 1.5s linear" }
  }
}

override style.badge {
  ${badge}
  width = "40px"
  height = "40px"
  background = "rgb(0, 0, 255)"
}

${around}

scene start
  They wait.
  MIA: Follow me.
end
`;

const RESET = `
  position = "static"
  inset = "auto"
  margin = "0"
  padding = "0"
  height = "80px"
  color = "transparent"
`;

const NEWER = `${PEOPLE}
replace layout main {
  frame {
    third #clear { text }
    second #clear { text }
    first #clear { text }
  }
}

override style.main {
  (>> frame) {
    position = "relative"
    width = "300px"
    height = "200px"
  }
  (>> third) {
    ${RESET}
    width = "100px"
  }
  (>> second) {
    ${RESET}
    width = "200px"
    background = "rgb(0, 128, 0)"
    opacity = 1
    (@hide) { opacity = 0.9 transition = "opacity 2s linear" }
  }
  (>> first) {
    ${RESET}
    width = "260px"
    background = "rgb(255, 0, 0)"
    opacity = 1
    (@hide) { opacity = 0.9 transition = "opacity 3s linear" }
  }
}

scene start
  (write first Red) <speed=0>One.
  (write second Green) <speed=0>Two.
  (write third Blue) <speed=0>Three.
end
`;

const TRACKS = `${PEOPLE}
replace layout main {
  frame {
    column {
      content.said #kind=dialogue #clear { text }
      speakername #clear { text }
    }
    content.told #kind=action #clear { text }
  }
}

override style.main {
  (>> frame) {
    position = "relative"
    display = "grid"
    grid_template_columns = "max-content 140px"
    width = "400px"
  }
  (>> speakername) {
    ${RESET}
    width = "40px"
  }
  (>> said) {
    ${RESET}
    width = "180px"
  }
  (>> told) {
    ${RESET}
    grid_column = "2"
    grid_row = "1"
    width = "140px"
    opacity = 1
    (@hide) { opacity = 0 transition = "opacity 1s linear" }
  }
}

override style.column {
  position = "static"
  grid_column = "1"
  grid_row = "1"
}

scene start
  (write speakername S) They wait.
  MIA: Follow me.
end
`;

const TRAVELS = `${PEOPLE}
store composing = true

replace layout main {
  handset {
    stream.thread #advance=auto #pause=0.2s #replace=run #stack=bottom {
      template.bubble.said #kind=dialogue #from=draft { text }
    }
    if composing then
      composer {
        draft { text "Draft" }
      }
    end
  }
}

override style.main {
  (>> handset) {
    display = "flex"
    flex_direction = "column"
    justify_content = "space-between"
    height = "400px"
    width = "300px"
  }
  (>> bubble) {
    height = "40px"
    transition_property = "opacity, layout"
    transition_duration = "0.5s"
    transition_timing_function = "linear"
  }
  (>> composer) {
    position = "static"
    opacity = 1
    (@hide) { opacity = 0 transition = "opacity 0.8s linear" }
  }
  (>> draft) {
    position = "static"
    height = "40px"
  }
}

scene start
  One.
  & composing = false
  MIA: Hello from the draft!
end
`;

const STATIC: Siblings = { frame: 'display = "block" z_index = 0', words: 'position = "static"' };

const SHIFTS = `${PEOPLE}
replace layout stage {
  banner #clear { text }
  frame {
    speakername #clear { text }
    content.told #kind=action #clear { text }
  }
}

override style.stage {
  display = "flex"
  flex_direction = "column"
  align_items = "flex-start"
  position = "relative"
  width = "100%"
  height = "100%"
  (>> banner) { display = "block" height = "120px" width = "300px" }
  (>> frame) {
    display = "flex"
    flex_direction = "column"
    position = "static"
    overflow = "hidden"
    width = "300px"
    padding = "20px"
    background = "rgb(0, 0, 200)"
    transition = "layout 0.4s linear"
  }
  (>> speakername) {
    display = "block"
    height = "80px"
    width = "200px"
    background = "rgb(255, 0, 0)"
    color = "transparent"
    opacity = 1
    transition = "opacity 1s linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> told) { display = "block" height = "160px" width = "200px" }
}

scene start
  (write banner Top) MIA: Follow me.
  They leave.
end
`;

const LATER_UNDERLAY = `${PEOPLE}
store lit = false

replace layout main {
  frame {
    if lit then
      underlay { text "." }
    end
    third #clear { text }
    second #clear { text }
    first #clear { text }
  }
}

override style.main {
  (>> frame) {
    position = "relative"
    display = "block"
    width = "300px"
    height = "200px"
    background = "rgb(120, 130, 140)"
  }
  (>> underlay) {
    position = "absolute"
    inset = "0"
    z_index = -1
    background = "rgb(0, 0, 90)"
  }
  (>> first) {
    ${RESET}
    width = "100px"
    background = "rgb(255, 0, 0)"
    opacity = 1
    (@hide) { opacity = 0 transition = "opacity 3s linear" }
  }
  (>> second) {
    ${RESET}
    width = "100px"
  }
  (>> third) {
    ${RESET}
    width = "100px"
  }
}

scene start
  (write first One) <speed=0>One.
  (write second Two) <speed=0>Two.
  & lit = true
  (write third Three) <speed=0>Three.
end
`;

const SCROLLED = (position: string) => `${PEOPLE}
replace layout main {
  scroller {
    top_pad { text "Top" }
    speakername #clear { text }
    content.told #kind=action #clear { text }
    bottom_pad { text "Bottom" }
  }
}

override style.scroller {
  display = "block"
  position = "${position}"
  overflow_y = "auto"
  height = "120px"
  width = "300px"
}

override style.main {
  (>> top_pad) { display = "block" height = "100px" }
  (>> bottom_pad) { display = "block" height = "400px" }
}

${fades("speakername", "3s", "0.1s", 'display = "block" height = "40px"')}

scene start
  MIA: Follow me.
  They leave.
end
`;

const CLOSES = `${PEOPLE}
override config.ui {
  layouts_initial = { "main", "panel" }
}

replace layout main {
  content.told #kind=action #clear { text }
}

layout panel {
  speakername #clear { text }
  footer { text "Footer" }
}

define style.panel {
  display = "flex"
  flex_direction = "column"
  opacity = 1
  transition = "opacity 0.6s linear"
  (@hide) { opacity = 0 }
}

${fades("speakername", "0.4s", "0.1s", 'height = "60px"', "panel")}

scene start
  MIA: One.
  [[close panel]] Two.
end
`;

const HIDES = (hide: string) => `${PEOPLE}
replace layout stage {
  portrait { image }
}

override style.stage {
  (>> portrait) {
    opacity = 1
    transition = "opacity 2s linear"
    (@initial) { opacity = 0 }
  }
}

scene start
  They wait.
  [[show portrait mia after 0.1s]] They wait a while. >>
  [[hide portrait ${hide}]] They look away for a long while, saying nothing.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "start-together-"));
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

const seenOf = (moments: Moment[], selector: string) => moments.map(({ seen }) => seen[selector]!);

const only = (moments: Moment[], selector: string, id: string) =>
  seenOf(moments, selector).flatMap((all) => all.filter((seen) => seen.id === id));

const lettersShown = (page: Page) =>
  page.evaluate(() => {
    const letters = [...document.querySelectorAll<HTMLElement>("#game-ui .dialogue > .content span")].filter(
      (span) => span.childElementCount === 0 && span.textContent,
    );
    return { shown: letters.filter((span) => Number(getComputedStyle(span).opacity) > 0.5).length, all: letters.length };
  });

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

const inFrame = (page: Page, left: number, top: number) =>
  page.evaluate(
    ({ left, top }) => {
      const box = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
      return { x: box.left + (left * box.width) / 300, y: box.top + (top * box.width) / 300 };
    },
    { left, top },
  );

const steps = (values: number[]) => values.map((value) => value.toFixed(3)).join(", ");

const near = (a: number, b: number, within = 0.6) => Math.abs(a - b) <= within;

describe("in Chromium, a line starts what it removes and what it adds together (I-3798)", () => {
  test("a new cast entry stands at its final place from its first frame, over the old one, which keeps its box and takes no clicks", async () => {
    await inPage(CAST, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".actor"], 1500);
      const entries = seenOf(moments, ".actor");
      const old = entries[0]!;
      expect(old).toHaveLength(1);
      const id = old[0]!.id;
      const final = entries.at(-1)!;
      expect(final).toHaveLength(1);
      expect(final[0]!.id).not.toBe(id);
      const arriving = only(moments, ".actor", final[0]!.id);
      for (const seen of arriving) {
        expect(near(seen.x, final[0]!.x) && near(seen.y, final[0]!.y), `the new entry is at ${seen.x}, ${seen.y}`).toBe(true);
      }
      const both = entries.filter((all) => all.length === 2);
      expect(both.length).toBeGreaterThan(3);
      for (const [first, second] of both) {
        expect(first!.id, "the old entry comes first in the document").toBe(id);
        expect(second!.position).toBe("static");
        expect(first!.leaving && first!.inert).toBe(true);
        expect(first!.position).toBe("absolute");
        for (const side of ["x", "y", "width", "height"] as const) {
          expect(near(first![side], old[0]![side], 0.1), `the old entry's ${side} is ${first![side]}, not ${old[0]![side]}`).toBe(true);
        }
      }
      expect(both.some(([first, second]) => [first!, second!].every(({ opacity }) => opacity > 0.05 && opacity < 0.95))).toBe(true);
    });
  }, 120_000);

  test("the old entry is drawn under the new one, and a click where they meet does not reach it", async () => {
    await inPage(CAST, async (page) => {
      await call(page, "paint", ".actor", "rgb(255, 0, 0)");
      const pressed = call(page, "press", [], 1);
      await pressed;
      const { x, y, old } = await call<{ x: number; y: number; old: number }>(page, "freezeWhenOver", ".actor");
      expect(old).toBeGreaterThan(0.1);
      expect(await pixelAt(page, x, y)).toEqual([0, 128, 0]);
      const hit = await call<string>(page, "under", x, y);
      const [first] = (await call<Moment[]>(page, "watch", [".actor"], 1))[0]!.seen[".actor"]!;
      expect(hit).not.toBe(first!.id);
    });
  }, 120_000);

  test("old words keep the colours that `@showing` gives them and their box's inner blocks until they are gone", async () => {
    await inPage(COLOURS, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".said", ".speakername", ".told"], 1000);
      const stays = (selector: string) => seenOf(moments, selector).filter(([seen]) => seen!.leaving).length;
      expect(stays(".said")).toBeGreaterThan(3);
      expect(stays(".speakername") - stays(".said")).toBeGreaterThan(5);
      const lit = (selector: string) => seenOf(moments, selector).flatMap((all) => all.filter((seen) => seen.shown > 0.001 && seen.text));
      const words = lit(".said");
      const names = lit(".speakername");
      expect(words.some(({ shown }) => shown < 0.5)).toBe(true);
      expect(names.some(({ shown }) => shown < 0.5)).toBe(true);
      expect(new Set(words.map(({ color }) => color))).toEqual(new Set(["rgb(200, 0, 0)"]));
      expect(new Set(names.map(({ color }) => color))).toEqual(new Set(["rgb(0, 0, 200)"]));
      expect(moments.some(({ seen }) => seen[".told"]!.some(({ shown, text }) => shown > 0 && text) && seen[".said"]!.some(({ shown }) => shown > 0.1))).toBe(true);
      const last = moments.at(-1)!.seen;
      expect([...last[".said"]!, ...last[".speakername"]!].every(({ shown, leaving }) => shown === 0 && !leaving)).toBe(true);
    });
  }, 120_000);

  test.each([
    ["a change of speaker", 0],
    ["a line that changes only the words", 1],
  ])("the continue indicator is as it was in every frame until the line's first, and leaves from that frame, for %s", async (_name, skipped) => {
    await inPage(INDICATOR, async (page) => {
      await call(page, "holdLines", HELD_MS);
      for (let i = 0; i < skipped; i += 1) {
        await call(page, "press", [], 1);
        await call(page, "settled");
      }
      const moments = await call<Moment[]>(page, "press", [".continuemark", ".dialogue > .content"], 900);
      const marks = seenOf(moments, ".continuemark").map(([mark]) => mark!);
      const words = seenOf(moments, ".dialogue > .content").map((all) => all.map(({ text }) => text).join(""));
      const first = words.findIndex((text) => text !== words[0]);
      expect(first).toBeGreaterThan(1);
      expect(moments[first]!.at, "the line shows with its sound").toBeGreaterThan(HELD_MS);
      const [was, now] = [["Follow me.", "Where to?"], ["Where to?", "This way?"]][skipped]!;
      expect([words[0], words.at(-1)]).toEqual([was!.repeat(words[0]!.length / was!.length), now!.repeat(words[0]!.length / was!.length)]);
      expect(marks[0]!.shown).toBeGreaterThan(0);
      for (const mark of marks.slice(0, first)) {
        expect(mark.presence).toBe(marks[0]!.presence);
      }
      expect(marks[first]!.presence).toBe("hide");
      const fading = marks.slice(first).filter(({ presence }) => presence === "hide");
      expect(fading.length).toBeGreaterThan(3);
      expect(fading.at(-1)!.opacity, steps(fading.map(({ opacity }) => opacity))).toBeLessThan(0.3);
    });
  }, 120_000);

  test("something that leaves with a margin and `transition: all` keeps its place", async () => {
    await inPage(MARGINS, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".speakername"], 400);
      const [was, ...rest] = seenOf(moments, ".speakername").map(([seen]) => seen!);
      const leaving = rest.filter((seen) => seen.leaving);
      expect(leaving.length).toBeGreaterThan(3);
      for (const seen of leaving) {
        expect(near(seen.x, was!.x) && near(seen.y, was!.y), `it was at ${was!.x}, ${was!.y} and leaves at ${seen.x}, ${seen.y}`).toBe(true);
      }
    });
  }, 120_000);

  test("a `z_index` that did nothing before does not draw what leaves over what takes its place, and its name finds the new one", async () => {
    await inPage(CARDS, async (page) => {
      await call(page, "press", [], 1);
      const { x, y, old } = await call<{ x: number; y: number; old: number }>(page, "freezeWhenOver", ".card");
      expect(old).toBeGreaterThan(0.1);
      expect(await pixelAt(page, x, y)).toEqual([0, 128, 0]);
      expect(await call(page, "named", "card")).toEqual(["Second"]);
      expect(await call(page, "named", "card#0")).toEqual(["Second"]);
    });
  }, 120_000);

  test.each<[string, Siblings]>([
    ["placed siblings", { frame: 'display = "block"', words: 'position = "relative"', back: "" }],
    ["static siblings", STATIC],
    ["static siblings, the old one first", { ...STATIC, order: ["content.told #kind=action #clear", "content.said #kind=dialogue #clear", "badge"] }],
    ["items of a flex box", { ...STATIC, frame: 'display = "flex" z_index = 0' }],
    [
      "items of a grid with an `order`",
      {
        ...STATIC,
        frame: 'display = "grid" z_index = 0',
        words: 'position = "static" grid_area = "1 / 1"',
        badge: 'position = "static" grid_area = "1 / 1" order = 3',
        order: ["badge", "content.said #kind=dialogue #clear", "content.told #kind=action #clear"],
      },
    ],
    ["static siblings with a backdrop, in a box with no `z_index`", { ...STATIC, frame: 'display = "block"' }],
    [
      "static siblings with a badge above them, in a box with no `z_index`",
      { ...STATIC, frame: 'display = "block"', badge: 'position = "absolute" top = "0" left = "0" z_index = 1' },
    ],
    ...['transform = "rotate(4deg)"', "opacity = 0.999"].map((over): [string, Siblings] => [
      `static siblings after one with ${over}`,
      { ...STATIC, badge: `position = "static" margin_bottom = "-40px" ${over}`, order: ["badge", "content.said #kind=dialogue #clear", "content.told #kind=action #clear"] },
    ]),
  ])("what takes the place of something in its box is drawn over it, and the rest keeps its order, for %s", async (_name, siblings) => {
    await inPage(BEFORE(siblings), async (page) => {
      await call(page, "press", [], 1);
      const { x, y, old } = await call<{ x: number; y: number; old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      const box = await page.evaluate(() => {
        const { left, top, width } = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
        return { left, top, scale: width / 300 };
      });
      const at = (left: number, top: number) => pixelAt(page, box.left + left * box.scale, box.top + top * box.scale);
      expect(await pixelAt(page, x, y)).toEqual([0, 128, 0]);
      expect(await at(20, 20)).toEqual([0, 0, 255]);
      expect(await at(80, 60)).toEqual([255, 255, 0]);
      const [red, green] = await at(230, 60);
      expect(red).toBeGreaterThan(100);
      expect(green).toBe(0);
      const kept = await call<Moment[]>(page, "watch", [".said", ".told"], 1);
      expect(near(kept[0]!.seen[".said"]![0]!.x, kept[0]!.seen[".told"]![0]!.x)).toBe(true);
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.play()));
      await call(page, "settled");
      const styles = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("#game-ui .frame, #game-ui .frame > *")].map(({ style }) => style.zIndex + style.isolation + style.position),
      );
      expect(styles.join("")).toBe("");
    });
  }, 120_000);

  test.each<[string, Siblings, number[]]>([
    ["the box's own background", { ...STATIC, frame: 'display = "block" background = "rgb(120, 130, 140)"' }, [120, 130, 140]],
    [
      "the background of a box further out",
      { ...STATIC, frame: 'display = "block"', around: 'override style.main { background = "rgb(120, 130, 140)" }' },
      [120, 130, 140],
    ],
    [
      "the box's own background, drawn with `(@before)`",
      {
        ...STATIC,
        back: 'display = "none"',
        frame: `display = "block" background = "rgb(120, 130, 140)"
  (@before) { content = "''" position = "absolute" inset = "0" z_index = -1 background = "rgb(0, 0, 90)" }`,
      },
      [120, 130, 140],
    ],
  ])("an underlay with a negative `z_index` stays behind %s while something leaves", async (_name, siblings, colour) => {
    await inPage(BEFORE(siblings), async (page) => {
      const beside = await page.evaluate(() => {
        const { right, top, width } = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
        return { x: right - (20 * width) / 300, y: top + (60 * width) / 300 };
      });
      expect(await pixelAt(page, beside.x, beside.y)).toEqual(colour);
      await call(page, "press", [], 1);
      const { x, y, old } = await call<{ x: number; y: number; old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      expect(await pixelAt(page, x, y)).toEqual([0, 128, 0]);
      expect(await pixelAt(page, beside.x, beside.y)).toEqual(colour);
    });
  }, 120_000);

  test("the shadow of a box that arrives stays behind the box while something leaves", async () => {
    const arriving = `(@before) { content = "''" position = "absolute" inset = "0" z_index = -1 background = "rgb(0, 0, 90)" }`;
    await inPage(BEFORE({ ...STATIC, words: 'position = "relative"', arriving }), async (page) => {
      await call(page, "press", [], 1);
      const { x, y, old } = await call<{ x: number; y: number; old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      const [, , blue] = await pixelAt(page, x, y);
      expect(blue).toBe(0);
    });
  }, 120_000);

  test.each<[string, Siblings]>([
    ["relative, the new one first", { frame: "", words: 'position = "relative"' }],
    ["static, the old one first", { frame: "", words: 'position = "static"', order: ["content.told #kind=action #clear", "content.said #kind=dialogue #clear", "badge"] }],
  ])("the underlay of a box with no background stays behind the background around it while something leaves, for %s", async (_name, siblings) => {
    const arriving = `(@before) { content = "''" position = "absolute" top = "0" left = "0" width = "300px" height = "200px" z_index = -1 background = "rgb(0, 0, 90)" }`;
    const frame = 'display = "block" background = "rgb(120, 130, 140)"';
    const source = BEFORE({ ...siblings, frame, back: 'display = "none"', arriving }).replace('  background = "rgb(0, 128, 0)"\n', "");
    await inPage(source, async (page) => {
      const { x, y } = await inFrame(page, 280, 60);
      expect(await pixelAt(page, x, y)).toEqual([120, 130, 140]);
      await call(page, "press", [], 1);
      const { old } = await call<{ old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      expect(await pixelAt(page, x, y)).toEqual([120, 130, 140]);
    });
  }, 120_000);

  test("an underlay that a later line adds stays behind its box while something still leaves", async () => {
    await inPage(LATER_UNDERLAY, async (page) => {
      const { x, y } = await inFrame(page, 280, 60);
      await call(page, "press", [], 100);
      expect(await page.evaluate(() => document.querySelector<HTMLElement>("#game-ui .frame")!.style.isolation)).toBe("isolate");
      await call(page, "press", [], 100);
      expect(await call(page, "marked")).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.querySelectorAll("#game-ui .underlay").length)).toBe(1);
      expect(await pixelAt(page, x, y)).toEqual([120, 130, 140]);
    });
  }, 120_000);

  test.each(["dialogue", "text"])("a decoration that `%s` places against the box around it is in its corner once its slide has ended", async (name) => {
    const decoration = `(@before) { content = "''" position = "absolute" top = "0" right = "0" width = "30px" height = "30px" background = "rgb(255, 0, 255)" }`;
    const arriving = name === "dialogue" ? decoration : `(> text) { position = "static" ${decoration} }`;
    const source = BEFORE({ ...STATIC, arriving }).replace(
      'transition = "opacity 0.15s linear"\n    (@initial) { opacity = 0 }',
      'transition = "opacity 0.15s linear, translate 0.15s linear"\n    (@initial) { opacity = 0 translate = "0 20px" }',
    );
    expect(source).toContain('translate = "0 20px"');
    await inPage(source, async (page) => {
      await call(page, "press", [], 1);
      const { old } = await call<{ old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      expect(await page.evaluate(() => getComputedStyle(document.querySelector("#game-ui .said")!).translate)).toBe("none");
      const { x, y } = await inFrame(page, 285, 15);
      expect(await pixelAt(page, x, y)).toEqual([255, 0, 255]);
    });
  }, 120_000);

  test.each(["dialogue", "text"])("a decoration that `%s` places against the box around it keeps its corner while something leaves", async (name) => {
    const decoration = `(@before) { content = "''" position = "absolute" top = "0" right = "0" width = "30px" height = "30px" background = "rgb(255, 0, 255)" }`;
    const arriving = name === "dialogue" ? decoration : `(> text) { position = "static" ${decoration} }`;
    await inPage(BEFORE({ ...STATIC, arriving }), async (page) => {
      await call(page, "press", [], 1);
      const { old } = await call<{ old: number }>(page, "freezeWhenOver", ".told", ".said");
      expect(old).toBeGreaterThan(0.5);
      const corner = await page.evaluate(() => {
        const { right, top, width } = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
        return { x: right - (15 * width) / 300, y: top + (15 * width) / 300 };
      });
      expect(await pixelAt(page, corner.x, corner.y)).toEqual([255, 0, 255]);
    });
  }, 120_000);

  test("something that leaves inside a box that moves is not cut where the box has room", async () => {
    await inPage(SHIFTS, async (page) => {
      await call(page, "press", [], 120);
      const [top, bottom, middle] = await page.evaluate(() => {
        document.getAnimations().forEach((animation) => animation.pause());
        const box = document.querySelector("#game-ui .speakername")!.getBoundingClientRect();
        const around = document.querySelector("#game-ui .frame")!.getBoundingClientRect();
        if (box.bottom > around.bottom || box.top < around.top) {
          throw new Error("the name is not inside its box");
        }
        return [box.top + box.height * 0.15, box.top + box.height * 0.85, box.left + box.width / 2];
      });
      expect((await pixelAt(page, middle!, top!))[0]).toBeGreaterThan(150);
      expect((await pixelAt(page, middle!, bottom!))[0]).toBeGreaterThan(150);
    });
  }, 120_000);

  test("of two that leave, the one that came later stays over the older one", async () => {
    await inPage(NEWER, async (page) => {
      const place = await page.evaluate(() => {
        const { left, top, width, height } = document.querySelector("#game-ui .first")!.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      });
      await call(page, "press", [], 100);
      expect(await pixelAt(page, place.x, place.y)).toEqual([0, 128, 0]);
      await call(page, "press", [], 100);
      expect(await call(page, "marked")).toBe(2);
      const [red, green] = await pixelAt(page, place.x, place.y);
      expect(green).toBeGreaterThan(100);
      expect(red).toBeLessThan(40);
    });
  }, 120_000);

  test("ordering the page again while something leaves starts no transition of its own", async () => {
    const source = NEWER.replace(`${RESET}\n    width = "100px"`, `${RESET.replace("static", "relative")}\n    width = "100px" z_index = 0 transition = "all 0.5s linear"`);
    expect(source).not.toBe(NEWER);
    await inPage(source, async (page) => {
      await call(page, "press", [], 100);
      await call(page, "press", [], 700);
      expect(await call(page, "marked")).toBe(2);
      const raised = () => page.evaluate(() => document.querySelector<HTMLElement>("#game-ui .third")!.style.zIndex);
      expect(await raised()).not.toBe("");
      await page.evaluate(() => {
        const started: string[] = [];
        document.addEventListener("transitionrun", ({ propertyName }) => started.push(propertyName));
        (window as unknown as { started: string[] }).started = started;
      });
      await call(page, "watch", [], 1700);
      expect(await call(page, "marked")).toBe(1);
      expect(await raised()).not.toBe("");
      expect(await page.evaluate(() => (window as unknown as { started: string[] }).started)).toEqual([]);
    });
  }, 120_000);

  test("something that leaves a grid keeps its place when the columns change", async () => {
    await inPage(TRACKS, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".told", ".column"], 400);
      const [was, ...rest] = seenOf(moments, ".told").map(([seen]) => seen!);
      const columns = seenOf(moments, ".column").map(([seen]) => seen!.width);
      expect(columns.at(-1)! - columns[0]!).toBeGreaterThan(100);
      const leaving = rest.filter((seen) => seen.leaving);
      expect(leaving.length).toBeGreaterThan(3);
      expect(leaving.map(({ x, y }) => near(x, was!.x) && near(y, was!.y))).not.toContain(false);
    });
  }, 120_000);

  test("a stream's entry travels from an origin inside something that leaves on the same line", async () => {
    await inPage(TRAVELS, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".bubble", ".draft"], 900);
      const draft = moments[0]!.seen[".draft"]![0]!;
      const bubbles = seenOf(moments, ".bubble").flatMap(([seen]) => (seen && seen.shown > 0 ? [seen] : []));
      expect(near(bubbles[0]!.y, draft.y, 40), `the draft is at ${draft.y} and the entry starts at ${bubbles[0]!.y}`).toBe(true);
      expect(bubbles[0]!.y - bubbles.at(-1)!.y).toBeGreaterThan(100);
    });
  }, 120_000);

  test.each(["relative", "static"])("something that leaves inside a `%s` scroller scrolls with it and stays cut at its edge", async (position) => {
    await inPage(SCROLLED(position), async (page) => {
      const look = async () => (await call<Moment[]>(page, "watch", [".speakername", ".scroller", ".bottom_pad"], 1))[0]!.seen;
      await call(page, "scrollBy", ".scroller", 80);
      const before = await look();
      await call(page, "press", [], 150);
      const leaving = await look();
      expect(leaving[".speakername"]![0]!.leaving).toBe(true);
      expect(near(leaving[".speakername"]![0]!.y, before[".speakername"]![0]!.y)).toBe(true);
      await call(page, "scrollBy", ".scroller", 40);
      const scrolled = await look();
      const moved = (selector: string) => scrolled[selector]![0]!.y - leaving[selector]![0]!.y;
      expect(moved(".bottom_pad")).toBeLessThan(-20);
      expect(near(moved(".speakername"), moved(".bottom_pad")), `it moved ${moved(".speakername")}, not ${moved(".bottom_pad")}`).toBe(true);
      const name = scrolled[".speakername"]![0]!;
      const above = scrolled[".scroller"]![0]!.y - name.y;
      expect(above).toBeGreaterThan(5);
      if (position === "static") {
        const cut = Number(/^inset\(([\d.]+)px/.exec(name.clip)?.[1]);
        expect(near(cut, above, 1), `${name.clip} for ${above}`).toBe(true);
      }
    });
  }, 120_000);

  test("content that a closing layout holds leaves with it, and what stands beside it does not move", async () => {
    await inPage(CLOSES, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".footer", ".panel"], 500);
      const footers = seenOf(moments, ".footer").flat();
      expect(seenOf(moments, ".panel").flat().some(({ shown }) => shown > 0.1 && shown < 0.9)).toBe(true);
      expect(new Set(footers.map(({ y }) => Math.round(y))).size).toBe(1);
      expect(footers[0]!.y).toBeGreaterThan(50);
    });
  }, 120_000);

  test("one click during the typing finishes the departure", async () => {
    await inPage(SLOWLY, async (page) => {
      const before = await call<Moment[]>(page, "press", [".actor", ".said"], 450);
      const typing = before.at(-1)!.seen;
      expect(typing[".actor"]!.map(({ leaving }) => leaving)).toEqual([true, false]);
      expect(typing[".actor"]![1]!.opacity).toBe(1);
      const typed = await lettersShown(page);
      expect(typed.shown).toBeGreaterThan(0);
      expect(typed.shown).toBeLessThan(typed.all);
      const after = await call<Moment[]>(page, "press", [".actor", ".said"], 60);
      const last = after.at(-1)!.seen;
      expect(last[".actor"]!.map(({ opacity, leaving }) => ({ opacity, leaving }))).toEqual([{ opacity: 1, leaving: false }]);
      expect(last[".said"]!.map(({ text }) => text).join("")).toBe(TYPED);
      const ended = await lettersShown(page);
      expect(ended).toEqual({ shown: ended.all, all: typed.all });
    });
  }, 120_000);

  test("one click before the typing finishes the departure and the arrival", async () => {
    await inPage(CAST, async (page) => {
      const before = await call<Moment[]>(page, "press", [".actor", ".said"], 200);
      expect(before.at(-1)!.seen[".actor"]).toHaveLength(2);
      const after = await call<Moment[]>(page, "press", [".actor", ".said"], 100);
      const last = after.at(-1)!.seen;
      expect(last[".actor"]!.map(({ opacity, leaving }) => ({ opacity, leaving }))).toEqual([{ opacity: 1, leaving: false }]);
      expect(last[".said"]!.map(({ text }) => text).join("")).toBe("Where to?");
    });
  }, 120_000);

  test("a departure still running when the next line starts runs on and ends by itself", async () => {
    await inPage(OUTLASTS, async (page) => {
      await call(page, "press", [], 700);
      const moments = await call<Moment[]>(page, "press", [".speakername", ".told"], 2200);
      const name = seenOf(moments, ".speakername").map(([seen]) => seen!);
      const next = moments.findIndex(({ seen }) => seen[".told"]!.some(({ text }) => text.startsWith("They w")));
      expect(next).toBeGreaterThan(0);
      expect(name[next]!.shown).toBeGreaterThan(0.05);
      const opacity = name.slice(0, name.findIndex(({ shown }) => shown === 0)).map(({ shown }) => shown);
      opacity.forEach((value, i) => {
        const step = i === 0 ? 0 : opacity[i - 1]! - value;
        expect(step >= 0 && step < 0.12, steps(opacity)).toBe(true);
      });
      expect(name.at(-1)).toMatchObject({ shown: 0, leaving: false });
    });
  }, 120_000);

  test("a name written again before its fade has ended is back in its place and fades up from the opacity it had", async () => {
    await inPage(RETURNS, async (page) => {
      const moments = await call<Moment[]>(page, "press", [".speakername", ".told", ".said"], 3000);
      const name = seenOf(moments, ".speakername").map(([seen]) => seen!);
      const back = name.findIndex((seen, i) => i > 0 && !seen.leaving && name[i - 1]!.leaving);
      expect(back).toBeGreaterThan(0);
      const low = name[back]!.shown;
      expect(low, steps(name.map(({ shown }) => shown))).toBeGreaterThan(0.05);
      expect(low).toBeLessThan(0.95);
      name.forEach((seen, i) => {
        if (i > 0) {
          expect(Math.abs(seen.shown - name[i - 1]!.shown), steps(name.map(({ shown }) => shown))).toBeLessThan(0.15);
        }
      });
      expect(name.slice(back).every((seen, i, all) => i === 0 || seen.shown >= all[i - 1]!.shown - 0.001)).toBe(true);
      expect(moments.at(-1)!.seen[".said"]!.map(({ text }) => text)).toEqual(["So."]);
      const last = name.at(-1)!;
      expect(last).toMatchObject({ shown: 1, leaving: false, position: name[0]!.position, text: "MIA" });
      expect(near(last.x, name[0]!.x, 0.1) && near(last.y, name[0]!.y, 0.1)).toBe(true);
    });
  }, 120_000);

  test.each(["over 0.4s", "after 0.1s over 0.4s"])(
    "a portrait still fading in when the next line opens with `[[hide portrait %s]]` fades out from the opacity it has",
    async (hide) => {
      await inPage(HIDES(hide), async (page) => {
        const moments = await call<Moment[]>(page, "press", [".portrait .image"], 2500);
        const shown = seenOf(moments, ".portrait .image").map(([seen]) => seen?.shown ?? 0);
        const top = shown.indexOf(Math.max(...shown));
        expect(shown[top]!, steps(shown)).toBeGreaterThan(0.05);
        expect(shown[top]!, steps(shown)).toBeLessThan(0.7);
        shown.forEach((value, i) => {
          if (i > 0) {
            expect(Math.abs(value - shown[i - 1]!), steps(shown)).toBeLessThan(0.12);
          }
        });
        expect(shown.at(-1)).toBe(0);
      });
    },
    120_000,
  );

  test("the preview on a line, a step back to a checkpoint and a loaded save show nothing that is leaving", async () => {
    await inPage(
      OUTLASTS,
      async (page) => {
        const line = OUTLASTS.split("\n").findIndex((text) => text.includes("They nod."));
        const shown = await call<{ presence: string | null }[]>(page, "preview", line, ".speakername");
        expect(shown.length).toBeGreaterThan(0);
        expect(await call(page, "marked")).toBe(0);
      },
      false,
    );
    await inPage(OUTLASTS, async (page) => {
      await call(page, "press", [], 700);
      expect(await call(page, "marked")).toBeGreaterThan(0);
      await call(page, "stepBack", ".speakername");
      expect(await call(page, "marked")).toBe(0);
    });
    await inPage(OUTLASTS, async (page) => {
      await call(page, "press", [], 700);
      expect(await call(page, "marked")).toBeGreaterThan(0);
      await call(page, "loadSave", OUTLASTS, css, ".speakername");
      expect(await call(page, "marked")).toBe(0);
    });
  }, 180_000);
});
