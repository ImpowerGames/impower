// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

interface Layout {
  name: string;
  presence: string | null;
  inFlow: boolean;
  height: number;
  letters: number;
  typed: number;
  text: string;
}

interface Sample {
  at: number;
  shown: string;
  frame: number;
  width: number;
  layouts: Layout[];
}

const SOURCE = `replace layout textbox {
  frame {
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

override style.textbox {
  (>> frame) {
    width = "400px"
    padding = "8px"
    font_size = "16px"
    line_height = "20px"
    transition_property = "layout"
    transition_duration = "0.3s"
    transition_easing = "linear"
  }
  (@showing(action)) { (>> frame) { width = "300px" } }
}

override style.dialogue {
  (> content) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> speakername) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

override style.action {
  (> content) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  SAM: Hello there.
  The door opens.
  SAM: Back again.
end
`;

const SHARED = `replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout exchange {
  names {
    speakername #variant=left { text }
    speakername #variant=right { text }
  }
  stream.lines #advance=auto {
    template.line #kind=dialogue #variant=left { text }
    template.line #kind=dialogue #variant=right { text }
  }
}

override style.textbox {
  (>> frame) {
    width = "400px"
    padding = "8px"
    font_size = "16px"
    line_height = "20px"
    transition_property = "layout"
    transition_duration = "0.3s"
    transition_easing = "linear"
  }
}

override style.exchange {
  (>> speakername) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> names) {
    display = "flex"
    justify_content = "space-between"
  }
  (>> lines) {
    display = "flex"
    flex_direction = "column"
  }
  (>> line) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

override style.dialogue {
  (> content) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> speakername) {
    opacity = 1
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  MIA: Hello there.
  MIA [left]: Well, I mean.
  SAM [right]: Seriously?
  SAM: Fine, let us go.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "frame-swap-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/frameSwapPage.ts")],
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
  page.evaluate(
    ({ name, args }) => (window as any).frameSwapProbe[name](...args),
    { name, args },
  ) as Promise<T>;

const open = async (source = SOURCE, fontLoadMs = 0) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "frameSwapProbe" in window);
  const first = await call<Sample>(
    page,
    "start",
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
    fontLoadMs,
  );
  return { page, first };
};

const describeSwap = (frames: Sample[]) => {
  const departed = frames.findIndex((sample, i) => i > 0 && sample.layouts.length === 1 && frames[i - 1]!.layouts.length === 2);
  const swapping = frames.slice(0, departed).filter((sample) => sample.layouts.length === 2);
  return { departed, swapping };
};

const checkSwap = (frames: Sample[], from: number, to: number) => {
  const { departed, swapping } = describeSwap(frames);
  const heights = frames.map((sample) => Math.round(sample.frame * 10) / 10).join(", ");
  expect(departed, `the leaving layout is removed during the recording (${heights})`).toBeGreaterThan(0);
  expect(swapping.length, "both layouts are in the frame for at least one sampled frame").toBeGreaterThan(0);
  for (const sample of swapping) {
    const [leaving, arriving] = sample.layouts;
    expect(leaving!.presence, "the first layout is the one leaving").toBe("hide");
    expect(leaving!.inFlow, "the leaving layout takes no room from the start of its @hide").toBe(false);
    expect(arriving!.inFlow, "the arriving layout stands in the frame while the leaving layout plays its @hide").toBe(true);
  }
  const toward = Math.sign(to - from);
  for (const [i, sample] of frames.entries()) {
    const step = i === 0 ? 0 : (sample.frame - frames[i - 1]!.frame) * toward;
    expect(step, `the frame only moves toward its new size (${heights})`).toBeGreaterThan(-0.6);
  }
  const low = Math.min(from, to) - 0.6;
  const high = Math.max(from, to) + 0.6;
  for (const sample of frames) {
    expect(sample.frame, `no frame height outside ${from} to ${to} (${heights})`).toBeGreaterThan(low);
    expect(sample.frame, `no frame height outside ${from} to ${to} (${heights})`).toBeLessThan(high);
  }
  const between = swapping.filter((sample) => Math.abs(sample.frame - from) > 1 && Math.abs(sample.frame - to) > 1);
  expect(between.length, `the frame eases from ${from} to ${to} while the old layout leaves (${heights})`).toBeGreaterThan(0);
  const arriving = swapping[0]!.layouts[1]!.name;
  const firstTyped = frames.findIndex((sample) =>
    sample.layouts.some((layout) => layout.name === arriving && layout.typed > 0),
  );
  const moved = frames.findIndex((sample) => Math.abs(sample.frame - to) < 0.6);
  expect(moved, `the frame reaches the new layout's size (${heights})`).toBeGreaterThan(0);
  expect(firstTyped, `the new line types once the frame has moved (${heights})`).toBeGreaterThanOrEqual(moved);
  const typing = frames[firstTyped]!.layouts.find((layout) => layout.name === arriving)!;
  expect(typing.typed, "the new line types from its first letter rather than appearing already typed").toBeLessThan(
    typing.letters,
  );
  const last = frames.at(-1)!;
  expect(Math.abs(last.frame - to), `the frame settles at the new layout's size (${heights})`).toBeLessThan(0.6);
};

describe("in Chromium, one layout replacing another in an outer layout's shared frame (I-3511)", () => {
  test("the frame eases once to the new layout's size while the old layout leaves, then the line types, in both directions", async () => {
    const { page, first } = await open();
    try {
      expect(first.shown).toBe("Hello there.");
      expect(first.layouts.map((layout) => layout.name)).toEqual(["dialogue"]);
      const tall = first.frame;
      const shrinking = await call<Sample[]>(page, "across", "The door opens.");
      const short = (await call<Sample>(page, "finish")).frame;
      expect(short).toBeLessThan(tall - 10);
      const narrow = shrinking.at(-1)!.width;
      expect(narrow).toBeLessThan(first.width - 50);
      expect(
        shrinking.some((sample) => sample.width > narrow + 1 && sample.width < first.width - 1),
        "the frame's width eases with its height",
      ).toBe(true);
      checkSwap(shrinking, tall, short);
      const growing = await call<Sample[]>(page, "across", "Back again.");
      checkSwap(growing, short, tall);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("between layouts that share the dialogue target, with the new layout mounting after its fonts load so its line's text is redelivered to it, the frame moves once and the line types after the move, in both directions", async () => {
    const { page, first } = await open(SHARED, 60);
    try {
      expect(first.shown).toBe("Hello there.");
      expect(first.layouts.map((layout) => layout.name)).toEqual(["dialogue"]);
      const short = first.frame;
      const growing = await call<Sample[]>(page, "across", "Seriously?");
      const tall = (await call<Sample>(page, "finish")).frame;
      expect(tall).toBeGreaterThan(short + 10);
      checkSwap(growing, short, tall);
      const shrinking = await call<Sample[]>(page, "across", "Fine, let us go.");
      checkSwap(shrinking, tall, short);
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("the leaving layout keeps the outgoing speaker and line for its whole @hide (I-3526)", async () => {
    const { page, first } = await open(SHARED);
    try {
      const outgoing = first.layouts[0]!.text;
      expect(outgoing).toBe("MIAHello there.");
      const frames = await call<Sample[]>(page, "across", "Well, I mean.");
      const { swapping } = describeSwap(frames);
      expect(swapping.length).toBeGreaterThan(0);
      for (const sample of swapping) {
        expect(sample.layouts[0]!.text, "the leaving layout shows the line it showed at the click").toBe(outgoing);
      }
    } finally {
      await page.context().close();
    }
  }, 120_000);

  test("a click while the old layout leaves shows the new layout and its whole line at once", async () => {
    const { page, first } = await open();
    try {
      const tall = first.frame;
      const { during, after } = await call<{ during: Sample; after: Sample }>(page, "clickDuring", "The door opens.");
      expect(during.layouts.length).toBe(2);
      expect(after.layouts.map((layout) => layout.name)).toEqual(["action"]);
      const [action] = after.layouts;
      expect(action!.inFlow).toBe(true);
      expect(action!.typed).toBe(action!.letters);
      expect(action!.letters).toBe("The door opens.".length);
      expect(after.frame).toBeLessThan(tall - 10);
      const settled = await call<Sample>(page, "finish");
      expect(Math.abs(after.frame - settled.frame)).toBeLessThan(0.6);
    } finally {
      await page.context().close();
    }
  }, 120_000);
});
