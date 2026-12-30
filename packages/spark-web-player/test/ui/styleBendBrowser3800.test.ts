// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BendSample, PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const SHAPES = { speech: 100, action: 40, small: 10 };

type Shape = keyof typeof SHAPES;

const picture = (shape: Shape) => `ui_box:shape.${shape}`;

const drawing = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${inside}</svg>`;

const PICTURES: PictureFile[] = [
  {
    name: "ui_box",
    data: drawing(
      Object.entries(SHAPES)
        .map(([name, wide], i) => {
          const from = (100 - wide) / 2;
          return `<g data-name="shape.${name}${i === 0 ? " default" : ""}"><path data-name="shape" d="M${from},0 L${100 - from},0 L${100 - from},100 L${from},100Z" fill="#204060"/></g>`;
        })
        .join(""),
    ),
  },
  { name: "bunny", data: drawing(`<rect width="100" height="100" fill="#fff"/>`) },
];

const MORPH = (seconds: number) => `define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = ${seconds}
    easing = "linear"
  }
}
`;

const FRAME = (box: string, bend = 0.3, frame = "") => `define config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  top = 0
}

define style.frame {
  position = "absolute"
  left = 0
  top = 0
  height = "100px"
  width = "40em"
  transition = "layout 0.2s"
  ${frame}
  (@showing(action)) { width = "30em" }
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  ${box}
}

${MORPH(bend)}
`;

const CHOICE = `image = "${picture("speech")}"
  (@showing(action)) { image = "${picture("action")}" }`;

const LINES = `scene start
  SAM: Hello there.
  They leave.
  SAM: Back again.
  They go.
end
`;

const lineOf = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

const FADES = `opacity = 1
  transition = "opacity 0.3s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }`;

const FOLDS = `(@initial) { image = "${picture("small")}" }
  (@hide) { image = "${picture("small")}" }`;

const HIDES = `(@hide) { image = "${picture("small")}" }`;

const GUEST = (...lines: string[]) => `define config.ui {
  layouts_initial = { "main", "stage" }
}

layout main {
  content #kind=dialogue #clear { text }
}

replace layout stage {
  guest {
    image
    box { image }
  }
}

define style.guest {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  ${FADES}
}

define style.box {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  image = "${picture("action")}"
  ${FOLDS}
}

${MORPH(0.3)}

scene start
  Hello there.
  ${lines.join("\n  ")}
end
`;

const PAGES = (box: string) => `define config.ui {
  layouts_initial = { "main" }
}

layout main {
  content #kind=dialogue #clear { text }
}

layout menu {
  board {
    slot { pages | settings }
  }
}

layout pages {
  page { box { image } }
}

layout settings {
  page { box { image } }
}

define style.page {
  position = "absolute"
  left = 0
  top = 0
  width = "100px"
  height = "100px"
  ${FADES}
}

define style.box {
  width = "100px"
  height = "100px"
  image = "${picture("speech")}"
  (@showing(settings)) { image = "${picture("action")}" }
  ${box}
}

${MORPH(0.2)}

scene start
  [[open menu to pages]] Hello there.
  [[open menu to settings]] Next.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "style-bends-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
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

type Probe = (name: string, ...args: unknown[]) => Promise<any>;

async function played(source: string, work: (probe: Probe, page: Page) => Promise<void>, play = true) {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "styleBendProbe" in window);
    const probe: Probe = (name, ...args) =>
      page.evaluate(
        ([name, args]) => (window as unknown as { styleBendProbe: Record<string, (...args: unknown[]) => unknown> }).styleBendProbe[name as string]!(...(args as unknown[])),
        [name, args] as const,
      );
    await probe("boot", source, css, PICTURES, undefined, play);
    await work(probe, page);
  } finally {
    await context.close();
  }
}

const told = (frames: BendSample[][]) =>
  frames
    .map((boxes, i) =>
      [
        `${i}:`,
        boxes
          .map((s) => `${s.at} ms w=${s.width} ${s.shown} wide=${s.wide} ${s.presence} o=${s.opacity.toFixed(2)} letters=${s.letters}${s.unfitted ? ` unfitted=${s.unfitted}` : ""}${s.leaving ? " leaving" : ""}`)
          .join(" | "),
      ].join(" "),
    )
    .join("\n");

const firstWhere = (frames: BendSample[][], test: (sample: BendSample) => boolean) =>
  frames.findIndex(([sample]) => sample !== undefined && test(sample));

const reads = (sample: BendSample | undefined, shape: Shape) =>
  sample?.shown === picture(shape) && Math.abs(sample.wide - SHAPES[shape]) < 1;

const bendsNoFurtherThanItsFade = ({ wide, opacity }: BendSample, from: Shape, to: Shape) => {
  const faded = SHAPES[from] + (SHAPES[to] - SHAPES[from]) * opacity;
  return wide > SHAPES[from] - 1 && wide < faded + 1;
};

const widths = (frames: BendSample[][]) => new Set(frames.map(([sample]) => sample!.width)).size;

const copies = (frames: BendSample[][], leaving: boolean) => frames.flatMap((boxes) => boxes.filter((sample) => sample.leaving === leaving));

async function expectEnds(probe: Probe, frames: BendSample[][], shape: Shape) {
  const boxes = frames.at(-1)!;
  expect(boxes, told(frames)).toHaveLength(1);
  expect(reads(boxes[0], shape), told(frames)).toBe(true);
  expect(await probe("recordOf", ".box")).toEqual([picture(shape)]);
}

function expectBendsWithSize(frames: BendSample[][]) {
  const [before] = frames[0]!;
  const sized = firstWhere(frames, (s) => Math.abs(s.width - before!.width) > 0.05);
  const bent = firstWhere(frames, (s) => Math.abs(s.wide - before!.wide) > 0.05);
  expect(sized, told(frames)).toBeGreaterThan(0);
  expect(bent, told(frames)).toBe(sized);
  expect(widths(frames), told(frames)).toBeGreaterThan(5);
}

describe("in Chromium, a box's picture bends with the frame that holds it (I-3800)", () => {
  test("starts to bend in the first frame the frame's width changes, on the first line that changes it and on the next", async () => {
    await played(`${FRAME(CHOICE)}${LINES}`, async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      expect(reads(frames[0]![0], "speech"), told(frames)).toBe(true);
      expectBendsWithSize(frames);
      await expectEnds(probe, frames, "action");
      expect(await probe("sent")).not.toContain("ui/style-images");
      const back: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      expectBendsWithSize(back);
      await expectEnds(probe, back, "speech");
    });
  }, 60_000);

  test("bends with the frame when the editor replays the beat, before the page has reported the picture it bends from", async () => {
    const source = `${FRAME(CHOICE)}${LINES}`;
    await played(
      source,
      async (probe) => {
        const frames: BendSample[][] = await probe("replay", lineOf(source, "Hello there."), lineOf(source, "They leave."), ".box", ".frame", 900);
        expect(reads(frames[0]![0], "speech"), told(frames)).toBe(true);
        expectBendsWithSize(frames);
        await expectEnds(probe, frames, "action");
      },
      false,
    );
  }, 60_000);

  test.each([
    ["on a click", true],
    ["when the editor replays the beat", false],
  ])("bends with the frame %s although the page reaches the frame that starts both 12 ms late (I-4415)", async (_, play) => {
    const source = `${FRAME(CHOICE)}${LINES}`;
    await played(
      source,
      async (probe) => {
        await probe("makeStartsLate", 12);
        const frames: BendSample[][] = play
          ? await probe("advance", ".box", ".frame", 900)
          : await probe("replay", lineOf(source, "Hello there."), lineOf(source, "They leave."), ".box", ".frame", 900);
        expect(await probe("lateStarts")).toBeGreaterThan(0);
        expectBendsWithSize(frames);
        await expectEnds(probe, frames, "action");
      },
      play,
    );
  }, 60_000);

  test.each([
    ["an `override` of the box's style", `${FRAME(`image = "${picture("speech")}"`)}override style.box {\n  (@showing(action)) { image = "${picture("action")}" }\n}\n\n`],
    ["a `replace` of a built-in layout", FRAME(CHOICE)],
  ])("%s chooses the same picture ahead of the page as on it", async (_, source) => {
    await played(`${source}${LINES}`, async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      expectBendsWithSize(frames);
      await expectEnds(probe, frames, "action");
      expect(await probe("written", "box")).toEqual([]);
    });
  }, 60_000);
});

describe("in Chromium, a picture under `@initial` or `@hide` bends from the first frame of the arrival or departure (I-3800)", () => {
  test.each([
    ["at the start of its line", "[[show guest bunny]] Quietly."],
    ["later in its line", "[[show guest bunny after 0.4s]] Quietly."],
    ["after the line's words", "Quietly. [[show guest bunny]]"],
  ])("an element shown %s", async (_, line) => {
    await played(GUEST(line), async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".guest", 1500);
      const seen = firstWhere(frames, (s) => s.presence === "show" && s.opacity > 0);
      expect(seen, told(frames)).toBeGreaterThan(0);
      const [first, second] = [frames[seen]![0]!, frames[seen + 1]![0]!];
      expect(bendsNoFurtherThanItsFade(first, "small", "action"), told(frames)).toBe(true);
      expect(second.wide, told(frames)).toBeGreaterThan(first.wide + 0.5);
      const risen = firstWhere(frames, (s) => s.presence === "show" && s.opacity > 1 / 36);
      const bent = firstWhere(frames, (s) => s.presence === "show" && s.wide - SHAPES.small >= 1);
      expect(bent, told(frames)).toBe(risen);
      await expectEnds(probe, frames, "action");
      expect(await probe("sent")).not.toContain("ui/style-images");
    });
  }, 60_000);

  test("a picture drawn ahead for an element that arrives later in its line is fitted to its box in the frame it arrives", async () => {
    await played(GUEST("[[show guest bunny after 0.4s]] Quietly."), async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".guest", 1500);
      const seen = firstWhere(frames, (s) => s.presence === "show" && s.opacity > 0);
      expect(seen, told(frames)).toBeGreaterThan(0);
      expect(frames.every(([s]) => s!.unfitted === 0), told(frames)).toBe(true);
    });
  }, 60_000);

  const SILENT = ["[[show guest bunny]] Quietly.", "[[hide guest]] >", "[[show guest bunny]] Again."];
  const WORDED = ["[[open textbox]] [[show guest bunny]] Quietly.", "[[hide guest]] <speed=0>Gone.", "[[show guest bunny]] Again."];

  test.each([
    ["with a picture for its arrival and one for its departure", FOLDS, SILENT],
    ["with a picture for its departure alone", HIDES, SILENT],
    ["with a picture for its arrival and one for its departure, and its line's words on screen", FOLDS, WORDED],
    ["with a picture for its departure alone, and its line's words on screen", HIDES, WORDED],
  ])("an element a line hides, and one shown again while it leaves, %s", async (_, pictures, lines) => {
    const source = GUEST(...lines).replace(FOLDS, pictures);
    await played(source, async (probe) => {
      await probe("advance", ".box", ".guest", 900);
      const hidden: BendSample[][] = await probe("advance", ".box", ".guest", 150);
      const [before] = hidden[0]!;
      const faded = firstWhere(hidden, (s) => s.opacity < before!.opacity - 1 / 60);
      expect(faded, told(hidden)).toBeGreaterThan(0);
      expect(firstWhere(hidden, (s) => s.wide < before!.wide - 0.5), told(hidden)).toBe(faded);
      expect(hidden.flat().filter((s) => s.pictured === 0), told(hidden)).toEqual([]);
      await probe("click");
      const again: BendSample[][] = await probe("watch", ".box", ".guest", 900);
      const shown = again.map(([sample]) => sample!).filter((s) => s.presence === "show");
      expect(Math.abs(shown[0]!.wide - SHAPES.small), told(again)).toBeLessThan(1);
      expect(shown.at(-1)!.wide, told(again)).toBeGreaterThan(SHAPES.small + 5);
      await expectEnds(probe, again, "action");
    });
  }, 60_000);
});

describe("in Chromium, two copies of a box choose apart (I-3800)", () => {
  test("the one that leaves keeps its picture", async () => {
    await played(PAGES(""), async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".page", 700);
      const gone = copies(frames, true);
      expect(gone.length, told(frames)).toBeGreaterThan(5);
      expect(gone.every((s) => reads(s, "speech")), told(frames)).toBe(true);
      const come = copies(frames, false).filter((s) => s.presence === "show");
      expect(come.length, told(frames)).toBeGreaterThan(5);
      expect(come.every((s) => reads(s, "action")), told(frames)).toBe(true);
      await expectEnds(probe, frames, "action");
    });
  }, 60_000);

  test("the one that leaves bends to its `@hide` picture while the one that arrives bends from its `@initial` one", async () => {
    await played(PAGES(FOLDS), async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".page", 700);
      const gone = copies(frames, true);
      expect(gone[0]!.wide, told(frames)).toBeGreaterThan(80);
      expect(reads(gone.at(-1), "small"), told(frames)).toBe(true);
      const come = copies(frames, false).filter((s) => s.presence === "show");
      expect(Math.abs(come[0]!.wide - SHAPES.small), told(frames)).toBeLessThan(1);
      await expectEnds(probe, frames, "action");
      expect(await probe("sent")).not.toContain("ui/style-images");
    });
  }, 60_000);
});

describe("in Chromium, whatever cuts a bend short ends on the picture the styles name (I-3800)", () => {
  const SLOW = `${FRAME(CHOICE, 1)}${LINES}`;

  async function midway(probe: Probe) {
    const frames: BendSample[][] = await probe("advance", ".box", ".frame", 300);
    const { wide } = frames.at(-1)![0]!;
    expect(wide > 45 && wide < 98, told(frames)).toBe(true);
  }

  test("a click during it", async () => {
    await played(SLOW, async (probe) => {
      await midway(probe);
      await probe("click");
      const clicked: BendSample[][] = await probe("watch", ".box", ".frame", 200);
      expect(clicked.slice(2).every(([s]) => reads(s, "action")), told(clicked)).toBe(true);
      await expectEnds(probe, clicked, "action");
    });
  }, 60_000);

  test("a line that replaces it", async () => {
    await played(SLOW, async (probe) => {
      await midway(probe);
      await probe("click");
      await probe("watch", ".box", ".frame", 50);
      await probe("click");
      const replaced: BendSample[][] = await probe("watch", ".box", ".frame", 1500);
      await expectEnds(probe, replaced, "speech");
    });
  }, 60_000);

  test("a step back", async () => {
    await played(SLOW, async (probe) => {
      await midway(probe);
      await probe("stepBack");
      const back: BendSample[][] = await probe("watch", ".box", ".frame", 200);
      expect(back.every(([s]) => reads(s, "speech")), told(back)).toBe(true);
      await expectEnds(probe, back, "speech");
    });
  }, 60_000);

  test("a save loaded into a game that takes the page over", async () => {
    await played(SLOW, async (probe) => {
      await midway(probe);
      const save = await probe("save");
      await probe("boot", SLOW, css, PICTURES, save);
      const loaded: BendSample[][] = await probe("watch", ".box", ".frame", 400);
      expect(loaded.slice(3).every(([s]) => reads(s, "action")), told(loaded)).toBe(true);
      await expectEnds(probe, loaded, "action");
    });
  }, 60_000);
});

describe("in Chromium, a style that depends on what only the page knows ends on the picture it names (I-3800)", () => {
  test("a line that reaches a hovered box", async () => {
    const source = FRAME(`image = "${picture("speech")}"
  pointer_events = "auto"
  (@showing(action)) { image = "${picture("action")}" }
  (@showing(action) @hovered) { image = "${picture("small")}" }`);
    await played(`${source}${LINES}`, async (probe, page) => {
      await page.mouse.move(20, 20);
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      expect(frames.every(([s]) => s!.shown !== picture("action")), told(frames)).toBe(true);
      expect(widths(frames), told(frames)).toBeGreaterThan(5);
      await expectEnds(probe, frames, "small");
      await page.mouse.move(600, 400);
      await expectEnds(probe, await probe("watch", ".box", ".frame", 900), "action");
    });
  }, 60_000);

  test("a text whose own element comes back from its `@initial` picture types once the picture has bent (I-3801)", async () => {
    const source = `define config.ui {
  layouts_initial = { "main" }
}

layout main {
  content #kind=dialogue #clear { text }
  content.told #kind=action #clear {
    box { image }
    text
  }
}

define style.told {
  position = "absolute"
  left = 0
  top = 0
  width = "300px"
  height = "100px"
}

define style.box {
  position = "absolute"
  width = "100px"
  height = "100px"
  image = "${picture("speech")}"
  (@initial) { image = "${picture("small")}" }
}

${MORPH(0.4)}
`;
    await played(`${source}${LINES}`, async (probe) => {
      for (const line of ["first", "second"]) {
        const frames: BendSample[][] = await probe("advance", ".box", ".told", 900);
        const seen = `${line} ${told(frames)}`;
        const cleared = frames.findIndex(([s]) => s!.letters === 0);
        const typed = frames.findIndex(([s], i) => i > cleared && s!.letters > 0);
        const bent = frames.findIndex(([s], i) => i > cleared && s!.wide >= SHAPES.speech - 0.5);
        const began = frames.findIndex(([s], i) => i >= cleared && s!.wide > 0);
        expect(cleared, seen).toBeGreaterThan(0);
        expect(frames[bent]![0]!.at - frames[began]![0]!.at, seen).toBeGreaterThan(300);
        expect(typed - bent, seen).toBeGreaterThanOrEqual(-2);
        await probe("advance", ".box", ".told", 900);
      }
    });
  }, 60_000);

  test("a line that resizes the container a style asks about", async () => {
    const source = FRAME(
      `image = "${picture("speech")}"
  (@container (max-width: 800px)) { image = "${picture("action")}" }`,
      0.3,
      `container_type = "inline-size"`,
    );
    await played(`${source}${LINES}`, async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 900);
      expect(reads(frames[0]![0], "speech"), told(frames)).toBe(true);
      expect(widths(frames), told(frames)).toBeGreaterThan(5);
      await expectEnds(probe, frames, "action");
    });
  }, 60_000);
});
