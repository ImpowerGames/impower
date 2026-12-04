// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

interface Entry {
  text: string;
  classes: string[];
  top: number;
  bottom: number;
  height: number;
  visibility: string;
  opacity: number;
  translate: string;
  color: string;
  transitions: string[];
  order: string;
  reserved: boolean;
}

interface Sample {
  shown: string;
  stream: { top: number; bottom: number; height: number };
  entries: Entry[];
}

interface Line {
  moves: Sample[][];
  arrival: Sample[];
  settled: Sample;
}

const PHONE = `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  thread {
    stream.messages {
      dialogue.bubble { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

style messages {
  gap = 6px
}

style bubble {
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
  @nth-child(2) { text-color = #ff0000 }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: any ideas
end
`;

const LOG = (align: string) => `define RAFFLES as character with
  name = "RAFFLES"
end

layout log {
  stream.lines #height=300px {
    dialogue.line { text }
  }
}

stream log {
  stack = bottom
}

style lines {
  ${align}
}

scene start
  [[open log]]
  RAFFLES: slight problem
  RAFFLES: doors locked
end
`;

const LINES = ["slight problem", "doors locked", "any ideas"];
const RED = "rgb(255, 0, 0)";

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "stream-stack-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/streamStackPage.ts")],
    bundle: true,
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

const open = async (source: string, reducedMotion: "reduce" | "no-preference" = "no-preference") => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 }, reducedMotion });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "stackProbe" in window);
  await call(page, "start", source, css, "position: relative; width: 640px; height: 480px;");
  return page;
};

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ({ name, args }) => (window as any).stackProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const near = (actual: number, expected: number, label: string) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThan(0.6);

const entry = (sample: Sample, text: string) => sample.entries.find((e) => e.text === text)!;

const shownEntries = (sample: Sample) => sample.entries.filter((e) => e.visibility === "visible");

describe("in Chromium, a gathered run in a stream with `stack = bottom` (I-3167)", () => {
  let page: Page;
  let first: Sample;
  let runs: Line[];

  beforeAll(async () => {
    page = await open(PHONE);
    first = await call<Sample>(page, "finish");
    runs = [];
    for (const line of LINES.slice(1)) {
      runs.push(await call<Line>(page, "line", line));
    }
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  const samples = () => [
    first,
    ...runs.flatMap((run) => [...run.moves.flat(), ...run.arrival, run.settled]),
  ];

  test("keeps the stream's box at one size from the first line's start to the last line's end", () => {
    for (const sample of samples()) {
      near(sample.stream.height, first.stream.height, `height while "${sample.shown}" shows`);
      near(sample.stream.top, first.stream.top, `top while "${sample.shown}" shows`);
    }
    expect(first.entries.map((e) => e.text)).toEqual(LINES);
  });

  test("lands each new entry below every shown entry, at the bottom of the box", () => {
    for (const [index, run] of runs.entries()) {
      const arrived = entry(run.settled, LINES[index + 1]!);
      for (const other of shownEntries(run.settled).filter((e) => e !== arrived)) {
        expect(arrived.top, `"${arrived.text}" below "${other.text}"`).toBeGreaterThanOrEqual(other.bottom);
      }
      near(arrived.bottom, run.settled.stream.bottom, `"${arrived.text}" at the bottom`);
    }
  });

  test("moves a shown entry up by the arriving entry's height and the gap, by its layout transition", () => {
    for (const [index, run] of runs.entries()) {
      const arriving = LINES[index + 1]!;
      const height = entry(run.settled, arriving).height;
      expect(run.moves.length, `a layout motion for "${arriving}"`).toBeGreaterThan(0);
      const [start, middle, end] = run.moves[0]!;
      const before = index === 0 ? first : runs[index - 1]!.settled;
      for (const moved of shownEntries(before)) {
        near(start ? entry(start, moved.text).top : NaN, moved.top, `"${moved.text}" starts in place`);
        near(entry(end!, moved.text).top, moved.top - height - 6, `"${moved.text}" ends one entry up`);
        near(
          entry(middle!, moved.text).top,
          moved.top - (height + 6) / 2,
          `"${moved.text}" halfway up`,
        );
        near(entry(run.settled, moved.text).top, moved.top - height - 6, `"${moved.text}" settles one entry up`);
      }
    }
  });

  test("starts a new entry at its own place from @initial, with no layout motion from the kept room", () => {
    for (const [index, run] of runs.entries()) {
      const text = LINES[index + 1]!;
      const final = entry(run.settled, text);
      for (const frame of run.moves.flat()) {
        expect(entry(frame, text).visibility, `"${text}" is hidden while the others move`).toBe("hidden");
      }
      const [start, middle, end] = run.arrival;
      expect(entry(start!, text).transitions.sort()).toEqual(["opacity", "translate"]);
      near(entry(start!, text).top, final.top + 12, `"${text}" starts 12px below its place`);
      near(entry(start!, text).opacity, 0, `"${text}" starts transparent`);
      near(entry(middle!, text).top, final.top + 6, `"${text}" halfway`);
      near(entry(end!, text).top, final.top, `"${text}" ends at its place`);
    }
  });

  test("applies a style that targets the second entry by position to the second line's entry throughout", () => {
    for (const sample of samples()) {
      expect(sample.entries.map((e) => e.color === RED), `while "${sample.shown}" shows`).toEqual([
        false,
        true,
        false,
      ]);
    }
  });
});

describe("in Chromium, entries whose style sets their own `order` (I-3167)", () => {
  test("still keep the reserved room above the shown entry", async () => {
    const page = await open(PHONE.replace("  @initial {", "  order = -2\n  @initial {"));
    try {
      const one = await call<Sample>(page, "finish");
      const shown = entry(one, "slight problem");
      near(shown.bottom, one.stream.bottom, "the first line at the bottom");
      for (const reserved of one.entries.filter((e) => e.visibility === "hidden")) {
        expect(reserved.bottom, `"${reserved.text}" above the first line`).toBeLessThanOrEqual(shown.top + 0.5);
      }
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

describe("in Chromium, entries whose template sets an inline `order` (I-3167)", () => {
  test("keep that order after leaving the kept room, so each line still lands under the others", async () => {
    const page = await open(PHONE.replace("dialogue.bubble { text }", "dialogue.bubble #order=2 { text }"));
    try {
      await call(page, "finish");
      for (const line of LINES.slice(1)) {
        const run = await call<Line>(page, "line", line);
        const arrived = entry(run.settled, line);
        for (const other of shownEntries(run.settled).filter((e) => e !== arrived)) {
          expect(arrived.top, `"${line}" below "${other.text}"`).toBeGreaterThanOrEqual(other.bottom);
        }
        near(arrived.bottom, run.settled.stream.bottom, `"${line}" at the bottom`);
        expect(shownEntries(run.settled).map((e) => e.order), `orders once "${line}" shows`).toEqual(
          shownEntries(run.settled).map(() => "2"),
        );
      }
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

describe("in Chromium, a hidden element outside any stream (I-3167)", () => {
  test("still moves from where it was by its layout transition when the player measures a beat that shows and moves it", async () => {
    const page = await open(PHONE);
    const box = "position: absolute; left: 0; top: 0; width: 50px; height: 20px; visibility: hidden; transition: layout 1s linear;";
    try {
      const plain = await call<{ measured: boolean; animations: number; left: number }>(
        page,
        "hiddenMove",
        `<div style="position: relative; width: 400px; height: 200px;"><div id="card" style="${box}"></div></div>`,
      );
      expect(plain.measured).toBe(true);
      expect(plain.animations).toBeGreaterThan(0);
      near(plain.left, 0, "it starts from its old place");
      const reserved = await call<{ measured: boolean; animations: number; left: number }>(
        page,
        "hiddenMove",
        `<div data-stream-stack="bottom" style="position: relative; width: 400px; height: 200px;"><div id="card" data-stream-reserved style="${box}"></div></div>`,
      );
      expect(reserved.measured).toBe(false);
      expect(reserved.animations).toBe(0);
      near(reserved.left, 100, "a reserved stream entry takes its new place at once");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

const SWAPPED = (stack: "top" | "bottom", loop = false) => `define RAFFLES as character with
  name = "RAFFLES"
end

${
  loop
    ? `store cells = {}

function toggle()
  cells = {1}
end

component swap {
  for cell in cells do
    box.second { text "new root" }
  else
    box.first { slot }
  end
}`
    : `store expanded = true

function toggle()
  expanded = not expanded
end

component swap {
  if expanded then
    box.first { slot }
  else
    box.second { slot }
  end
}`
}

layout phone {
  thread {
    stream {
      swap.dialogue { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = ${stack}
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: any ideas
end
`;

const branchOf = (sample: Sample) =>
  sample.entries.map((e) => e.classes.find((name) => name === "first" || name === "second"));

const stateOf = (sample: Sample) => sample.entries.map((e) => [e.visibility, e.reserved]);

describe("in Chromium, a reserved entry whose template root is replaced (I-3167)", () => {
  test.each(["bottom", "top"] as const)(
    "by a condition stays hidden, and reserved with stack %s, until its line starts; a released entry stays released",
    async (stack) => {
      const page = await open(SWAPPED(stack));
      const hidden = ["hidden", stack === "bottom"];
      const shown = ["visible", false];
      try {
        const before = await call<Sample>(page, "finish");
        expect(branchOf(before)).toEqual(["first", "first", "first"]);
        expect(stateOf(before)).toEqual([shown, hidden, hidden]);
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)).toEqual(["second", "second", "second"]);
        expect(stateOf(swapped)).toEqual([shown, hidden, hidden]);
        const released = await call<Sample>(page, "until", "doors locked");
        expect(stateOf(released)).toEqual([shown, shown, hidden]);
        const swappedBack = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swappedBack)).toEqual(["first", "first", "first"]);
        expect(stateOf(swappedBack)).toEqual([shown, shown, hidden]);
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test.each(["bottom", "top"] as const)(
    "by a loop's first iteration stays hidden, and reserved with stack %s",
    async (stack) => {
      const page = await open(SWAPPED(stack, true));
      const hidden = ["hidden", stack === "bottom"];
      const shown = ["visible", false];
      try {
        const before = await call<Sample>(page, "finish");
        expect(branchOf(before)).toEqual(["first", "first", "first"]);
        expect(stateOf(before)).toEqual([shown, hidden, hidden]);
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)).toEqual(["second", "second", "second"]);
        expect(stateOf(swapped)).toEqual([shown, hidden, hidden]);
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test("keeps its place in line order when only the oldest entry's root is replaced", async () => {
    const story = SWAPPED("bottom")
      .replaceAll(/box\.(first|second) \{ slot \}/g, "dialogue.$1 { text }")
      .replace("swap.dialogue { text }", "swap.dialogue #variant=alternate { text }\n      dialogue.steady { text }")
      .replace("RAFFLES: slight problem", "RAFFLES [alternate]: slight problem");
    const page = await open(story);
    try {
      const before = await call<Sample>(page, "until", "any ideas");
      expect(before.entries.map((e) => e.text)).toEqual(LINES);
      expect(branchOf(before)).toEqual(["first", undefined, undefined]);
      const swapped = await call<Sample>(page, "evaluate", "toggle");
      expect(branchOf(swapped)).toEqual(["second", undefined, undefined]);
      expect(swapped.entries.map((e) => e.text)).toEqual(LINES);
      for (let i = 1; i < swapped.entries.length; i += 1) {
        expect(swapped.entries[i]!.top, `"${LINES[i]}" below "${LINES[i - 1]}"`).toBeGreaterThanOrEqual(
          swapped.entries[i - 1]!.bottom - 0.5,
        );
      }
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

const SELECTIVE = (stack: "top" | "bottom", kind: "two" | "steady") => `define RAFFLES as character with
  name = "RAFFLES"
end

${
  kind === "steady"
    ? `store cells = {}
store other = false

function refreshOther()
  other = not other
end

function toggle()
  cells = {1}
end

component swap {
  for cell in cells do
    dialogue.second { text "new root" }
  else
    dialogue.first { text }
  end
}`
    : `store expanded = true

function toggle()
  expanded = not expanded
end

component swap {
  if expanded then
    dialogue.first { text }
  else
    dialogue.second { text }
  end
}

store late = true

function toggleLate()
  late = not late
end

component later {
  if late then
    dialogue.first { text }
  else
    dialogue.second { text }
  end
}`
}

layout phone {
  thread {
    stream.messages {
      swap.dialogue #variant=alternate { text }
      dialogue.steady { text }
      ${kind === "two" ? "later.dialogue #variant=late { text }" : ""}
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = ${stack}
}

scene start
  [[open phone]]
  RAFFLES [alternate]: slight problem
  RAFFLES: doors locked
  RAFFLES${kind === "two" ? " [late]" : ""}: any ideas
end
`;

const inLineOrder = (sample: Sample, texts: readonly string[], label: string) => {
  expect(sample.entries.map((e) => e.text), label).toEqual(texts);
  for (let i = 1; i < sample.entries.length; i += 1) {
    expect(sample.entries[i]!.top, `${label}: "${texts[i]}" below "${texts[i - 1]}"`).toBeGreaterThanOrEqual(
      sample.entries[i - 1]!.bottom - 0.5,
    );
  }
};

describe("in Chromium, later root replacements in a stream (I-3167)", () => {
  test.each(["bottom", "top"] as const)(
    "keep line order when the oldest entry's root and then the newest entry's root are replaced, with stack %s",
    async (stack) => {
      const page = await open(SELECTIVE(stack, "two"));
      try {
        const before = await call<Sample>(page, "until", "any ideas");
        inLineOrder(before, LINES, "before");
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)).toEqual(["second", undefined, "first"]);
        inLineOrder(swapped, LINES, "after the oldest swap");
        const again = await call<Sample>(page, "evaluate", "toggleLate");
        expect(branchOf(again)).toEqual(["second", undefined, "second"]);
        inLineOrder(again, LINES, "after the newest swap");
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test.each(["bottom", "top"] as const)(
    "keep line order when an unrelated refresh runs after a loop replaced the oldest entry's root, with stack %s",
    async (stack) => {
      const page = await open(SELECTIVE(stack, "steady"));
      const texts = ["new root", "doors locked", "any ideas"];
      try {
        await call<Sample>(page, "until", "any ideas");
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)).toEqual(["second", undefined, undefined]);
        inLineOrder(swapped, texts, "after the loop's first iteration");
        const again = await call<Sample>(page, "evaluate", "refreshOther");
        expect(branchOf(again)).toEqual(["second", undefined, undefined]);
        inLineOrder(again, texts, "after an unrelated refresh");
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );
});

const OLDEST_THEN_RUN = (stack: "top" | "bottom") =>
  SWAPPED(stack)
    .replaceAll(/box\.(first|second) \{ slot \}/g, "dialogue.$1 { text }")
    .replace("swap.dialogue { text }", "swap.dialogue #variant=alternate { text }\n      dialogue.steady { text }")
    .replace("RAFFLES: slight problem", "RAFFLES [alternate]: slight problem")
    .replace("RAFFLES: doors locked", "RAFFLES: doors locked >")
    .replace("RAFFLES: any ideas", "RAFFLES: any ideas\n  RAFFLES: maybe");

const CARRIED_SWAP = SWAPPED("bottom")
  .replace("box.first { slot }", "dialogue.first { text }")
  .replace("box.second { slot }", 'box.second { text "placeholder" }')
  .replace("  stack = bottom", "  clear = run\n  carry = 1\n  stack = bottom")
  .replace("RAFFLES: doors locked", "RAFFLES: doors locked >")
  .replace("RAFFLES: any ideas", "RAFFLES: any ideas\n  RAFFLES: maybe\n  RAFFLES: later >");

const marksOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#game-ui .stream > *")].map((el) => [
      el.hasAttribute("data-carried"),
      el.hasAttribute("data-latest"),
      el.getAttribute("data-presence"),
    ]),
  );

describe("in Chromium, a replaced root and the entries around it (I-3167)", () => {
  test.each(["bottom", "top"] as const)(
    "a run that starts after the oldest entry's root was replaced lands under the earlier lines, with stack %s",
    async (stack) => {
      const page = await open(OLDEST_THEN_RUN(stack));
      try {
        await call<Sample>(page, "until", "doors locked");
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)).toEqual(["second", undefined]);
        await call(page, "click");
        const next = await call<Sample>(page, "until", "maybe");
        inLineOrder(next, ["slight problem", "doors locked", "any ideas", "maybe"], "the second run");
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test("a carried entry keeps @carried, and the newest @latest, when their roots are replaced", async () => {
    const page = await open(CARRIED_SWAP);
    try {
      await call(page, "until", "doors locked");
      await call(page, "click");
      await call(page, "until", "maybe");
      const before = await marksOf(page);
      expect(before.map(([carried, latest]) => [carried, latest])).toEqual([
        [true, false],
        [false, false],
        [false, true],
        [false, false],
      ]);
      const swapped = await call<Sample>(page, "evaluate", "toggle");
      expect(branchOf(swapped)).toEqual(["second", "second", "second", "second"]);
      expect((await marksOf(page)).map(([carried, latest]) => [carried, latest])).toEqual([
        [true, false],
        [false, false],
        [false, true],
        [false, false],
      ]);
      expect(stateOf(swapped)[3]).toEqual(["hidden", true]);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("an entry still arriving keeps its arrival when an older entry's root is replaced", async () => {
    const story = `${SWAPPED("bottom")
      .replaceAll(/box\.(first|second) \{ slot \}/g, "dialogue.$1 { text }")
      .replace("swap.dialogue { text }", "swap.dialogue #variant=alternate { text }\n      dialogue.steady { text }")
      .replace("RAFFLES: slight problem", "RAFFLES [alternate]: slight problem")}
style steady {
  transition-property = opacity, translate, layout
  transition-duration = 2s
  @initial { opacity = 0; translate = 0 12px }
}
`;
    const page = await open(story);
    try {
      let arriving: Sample | undefined;
      for (let i = 0; i < 3000 && !arriving; i += 1) {
        await call(page, "tick", 20);
        const sample = await call<Sample>(page, "sample");
        const third = sample.entries[2];
        if (third && third.visibility === "visible" && third.opacity > 0.05 && third.opacity < 0.5) {
          arriving = sample;
        }
      }
      expect(arriving, "the third line was caught mid-arrival").toBeDefined();
      const swapped = await call<Sample>(page, "evaluate", "toggle");
      expect(branchOf(swapped)).toEqual(["second", undefined, undefined]);
      const third = swapped.entries[2]!;
      expect(third.transitions.sort()).toEqual(["opacity", "translate"]);
      expect(third.opacity).toBeLessThan(1);
      expect((await marksOf(page))[2]![2]).toBe("show");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

const ARRIVING_SWAP = (stack: "top" | "bottom") => `${SWAPPED(stack)
  .replaceAll(/box\.(first|second) \{ slot \}/g, "dialogue.$1 { text }")
  .replace("RAFFLES: any ideas", "RAFFLES: any ideas\n  RAFFLES: maybe")}
style first {
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  @initial { opacity = 0; translate = 0 12px }
}

style second {
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  @initial { opacity = 0; translate = 0 12px }
}
`;

describe("in Chromium, a line whose own root is replaced while it arrives (I-3167)", () => {
  test.each(["bottom", "top"] as const)(
    "still fades in from @initial at its place, with stack %s",
    async (stack) => {
      const page = await open(ARRIVING_SWAP(stack));
      try {
        await call(page, "finish");
        for (let i = 0; i < 3000; i += 1) {
          await call(page, "tick", 20);
          if ((await call<Sample>(page, "sample")).shown === "doors locked") {
            break;
          }
        }
        for (let i = 0; i < 3; i += 1) {
          await call(page, "tick", 0);
        }
        const before = await call<Sample>(page, "sample");
        expect(before.shown).toBe("doors locked");
        expect((await marksOf(page))[1]![2]).toBe(stack === "bottom" ? "initial" : "show");
        const swapped = await call<Sample>(page, "evaluate", "toggle");
        expect(branchOf(swapped)[1]).toBe("second");
        const arriving = swapped.entries[1]!;
        expect(arriving.visibility).toBe("visible");
        expect(arriving.opacity).toBeLessThan(1);
        expect(arriving.transitions.sort()).toEqual(["opacity", "translate"]);
        expect((await marksOf(page))[1]![2]).toBe("show");
        const settled = await call<Sample>(page, "finish");
        expect(settled.entries[1]!.opacity).toBe(1);
        expect((await marksOf(page))[1]![2]).toBeNull();
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );
});

const OPACITY_ONLY = (stack: "top" | "bottom") => `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  thread {
    stream {
      dialogue.bubble { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = ${stack}
}

style bubble {
  transition-property = opacity
  transition-duration = 0.38s
  @initial { opacity = 0 }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: any ideas
end
`;

const BADGED = `define RAFFLES as character with
  name = "RAFFLES"
end

store expanded = true

function toggle()
  expanded = not expanded
end

component message {
  dialogue.steady { slot }
  if expanded then
    box.original { text "old badge" }
  else
    box.replacement { text "new badge" }
  end
}

layout phone {
  thread {
    stream {
      message.dialogue { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

style steady {
  transition-property = opacity, translate
  transition-duration = 3s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
}

scene start
  [[open phone]]
  RAFFLES: first line
  RAFFLES: second line
  RAFFLES: third line
end
`;

const ROOTLESS = `define RAFFLES as character with
  name = "RAFFLES"
end

store expanded = true

function toggle()
  expanded = not expanded
end

component swap {
  if expanded then
    dialogue.original { slot }
  else
    dialogue.replacement { slot }
  end
}

component empty {
  if expanded then
    dialogue.unused { slot }
  end
}

layout phone {
  thread {
    stream {
      swap.dialogue #variant=alternate { text }
      empty.dialogue #variant=quiet { text }
      dialogue.steady { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

scene start
  [[open phone]]
  RAFFLES [alternate]: first line
  RAFFLES: second line >
  RAFFLES [quiet]: third line
  RAFFLES: fourth line
  RAFFLES: fifth line
end
`;

describe("in Chromium, stream arrivals that the stream plays itself (I-3167)", () => {
  test.each(["bottom", "top"] as const)(
    "a run whose entries arrive by opacity alone advances through every line, with stack %s",
    async (stack) => {
      const page = await open(OPACITY_ONLY(stack));
      try {
        for (const line of LINES.slice(1)) {
          const reached = await call<Sample>(page, "until", line);
          expect(reached.shown).toBe(line);
        }
      } finally {
        await page.context().close();
      }
    },
    120_000,
  );

  test("replacing one root of an arriving entry leaves its unchanged root's fade running", async () => {
    const page = await open(BADGED);
    try {
      await call(page, "finish");
      let caught = false;
      for (let i = 0; i < 3000 && !caught; i += 1) {
        await call(page, "tick", 20);
        caught = await page.evaluate(() => {
          const root = document.querySelectorAll("#game-ui .stream > .steady")[1];
          const fade = root
            ?.getAnimations()
            .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "opacity");
          if (!root || root.getAttribute("data-presence") !== "show" || !fade) {
            return false;
          }
          const changes: (string | null)[] = [];
          new MutationObserver((records) => {
            for (const record of records) {
              changes.push((record.target as Element).getAttribute("data-presence"));
            }
          }).observe(root, { attributes: true, attributeFilter: ["data-presence"] });
          (window as any).arriving = { root, fade, changes };
          return true;
        });
      }
      expect(caught, "the second line's dialogue was caught mid-fade").toBe(true);
      await call(page, "evaluate", "toggle");
      const result = await page.evaluate(() => {
        const { root, fade, changes } = (window as any).arriving;
        return {
          sameRoot: document.querySelectorAll("#game-ui .stream > .steady")[1] === root,
          newBadge: Boolean(root.nextElementSibling?.classList.contains("replacement")),
          stillFading: root.getAnimations().includes(fade),
          changes,
        };
      });
      expect(result).toEqual({ sameRoot: true, newBadge: true, stillFading: true, changes: [] });
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("a run whose first entry has no root still lands under the earlier lines after a replacement", async () => {
    const page = await open(ROOTLESS);
    try {
      const first = await call<Sample>(page, "until", "second line");
      expect(first.entries.map((e) => e.text)).toEqual(["first line", "second line"]);
      const swapped = await call<Sample>(page, "evaluate", "toggle");
      expect(swapped.entries[0]!.classes).toContain("replacement");
      await call(page, "click");
      const next = await call<Sample>(page, "until", "fifth line");
      inLineOrder(next, ["first line", "second line", "fourth line", "fifth line"], "the second run");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

const SUCCESSIVE_BADGES = `define RAFFLES as character with
  name = "RAFFLES"
end

store badge = 0

function nextBadge()
  badge = badge + 1
end

component message {
  dialogue.steady { slot }
  if badge == 0 then
    box.old { text "original badge" }
  elseif badge == 1 then
    box.fast { text "instant badge" }
  else
    box.slow { text "slow badge" }
  end
}

layout phone {
  thread {
    stream {
      message.dialogue { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

style steady {
  transition-property = opacity, translate
  transition-duration = 20s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
}

style slow {
  transition-property = opacity, translate
  transition-duration = 20s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: any ideas
end
`;

const badgeState = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelectorAll<HTMLElement>("#game-ui .stream > .steady")[1];
    const badge = root?.nextElementSibling as HTMLElement | undefined;
    const properties = (element?: HTMLElement) =>
      element
        ?.getAnimations()
        .flatMap((animation) => (animation instanceof CSSTransition ? [animation.transitionProperty] : [])) ?? [];
    return {
      steady: properties(root),
      badge: properties(badge),
      badgeClasses: badge ? [...badge.classList] : [],
      badgePresence: badge?.getAttribute("data-presence") ?? null,
      latest: [Boolean(root?.hasAttribute("data-latest")), Boolean(badge?.hasAttribute("data-latest"))],
    };
  });

describe("in Chromium, successive replacements beside an arriving root (I-3167)", () => {
  test("a second replacement root arrives while the unchanged root is still fading", async () => {
    const page = await open(SUCCESSIVE_BADGES);
    try {
      await call(page, "finish");
      for (let i = 0; i < 3000; i += 1) {
        if ((await badgeState(page)).steady.includes("opacity")) {
          break;
        }
        await call(page, "tick", 20);
      }
      expect((await badgeState(page)).steady).toContain("opacity");
      await call(page, "evaluate", "nextBadge");
      const fast = await badgeState(page);
      expect(fast.badgeClasses).toContain("fast");
      expect(fast.steady).toContain("opacity");
      await call(page, "evaluate", "nextBadge");
      const slow = await badgeState(page);
      expect(slow.badgeClasses).toContain("slow");
      expect(slow.steady).toContain("opacity");
      expect(slow.badgePresence).toBe("show");
      expect(slow.badge.sort()).toEqual(["opacity", "translate"]);
      expect(slow.latest).toEqual([true, true]);
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

describe("in Chromium, under the reader's reduced-motion setting (I-3167)", () => {
  test("the shown entries jump to their new place and the new entry's fade still plays without its slide", async () => {
    const page = await open(PHONE, "reduce");
    try {
      const before = await call<Sample>(page, "finish");
      const run = await call<Line>(page, "line", "doors locked");
      expect(run.moves).toEqual([]);
      const [start, middle] = run.arrival;
      const moved = entry(before, "slight problem");
      const arriving = entry(run.settled, "doors locked");
      near(entry(start!, "slight problem").top, moved.top - arriving.height - 6, "the shown entry is already up");
      expect(entry(start!, "doors locked").transitions).toEqual(["opacity"]);
      near(entry(start!, "doors locked").top, arriving.top, "the new entry starts at its place");
      near(entry(middle!, "doors locked").opacity, 0.5, "the new entry is fading in");
      expect(entry(middle!, "doors locked").translate).toBe("none");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});

describe("in Chromium, a fixed-height stream that is not gathered (I-3167)", () => {
  test("holds its entries at its bottom edge with `stack = bottom`", async () => {
    const page = await open(LOG(""));
    try {
      const one = await call<Sample>(page, "finish");
      near(entry(one, "slight problem").bottom, one.stream.bottom, "the first line at the bottom edge");
      near(one.stream.height, 300, "the stream keeps its height");
      await call(page, "click");
      const two = await call<Line>(page, "line", "doors locked");
      near(entry(two.settled, "doors locked").bottom, two.settled.stream.bottom, "the second line at the bottom edge");
      near(
        entry(two.settled, "slight problem").bottom,
        entry(two.settled, "doors locked").top,
        "the first line just above it",
      );
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("holds them at its top edge when the stream's own style aligns them there", async () => {
    const page = await open(LOG("justify-content = flex-start"));
    try {
      const one = await call<Sample>(page, "finish");
      near(entry(one, "slight problem").top, one.stream.top, "the first line at the top edge");
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
