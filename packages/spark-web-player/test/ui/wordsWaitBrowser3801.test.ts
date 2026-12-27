// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";
import type { Fault, Followed, Place, Shown, Told } from "./harness/wordsWaitPage";

const BEFORE = "Hello there.";

const LONG = "The harbour is empty now and the boats have all gone out with the tide.";

const SHORT = "Look at that.";

interface Look {
  typewriter?: string;
  box?: string;
  portrait?: string;
  extra?: string;
  line?: string;
  layouts?: string;
}

const LAYOUTS = `screen page {
  margin { slot }
}

layout main in page {
  portrait #clear { image }
  box {
    speakername #clear { text }
    dialogue #clear { text }
  }
}
`;

const SOURCE = ({ typewriter = "", box = 'transition = "layout 0.3s linear"', portrait = "0.6s", extra = "", line = `MIA: [[mia]] ${LONG}`, layouts = LAYOUTS }: Look) => `define config.ui {
  layouts_initial = { }
}

define character.sam {
  name = "SAM"
}

define character.mia {
  name = "MIA"
}

define image.sam {
  src = "https://example.com/sam.png"
}

define image.mia {
  src = "https://example.com/mia.png"
}

${typewriter ? `override typewriter.dialogue {\n  ${typewriter}\n}\n` : ""}
${layouts}

define style.margin {
  position = "static"
}

define style.box {
  display = "block"
  position = "static"
  width = "300px"
  padding = "10px"
  background = "rgb(0, 0, 90)"
  ${box}
}

define style.speakername {
  position = "static"
  height = "20px"
}

define style.dialogue {
  position = "static"
  font_size = "16px"
}

define style.portrait {
  width = "120px"
  height = "160px"
  opacity = 1
  transition = "opacity ${portrait} linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

${extra}

scene start
  SAM: [[sam]] ${BEFORE}
  ${line}
  SAM: The last line.
end
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "words-wait-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/wordsWaitPage.ts")],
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

interface Played {
  seen: Shown[];
  told: Told[];
  start: number;
}

async function onPage<T>(work: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "wordsProbe" in window);
    return await work(page);
  } finally {
    await context.close();
  }
}

const boot = (page: Page, source: string, latency = 0) =>
  page.evaluate(([source, css, latency]) => (window as any).wordsProbe.boot(source, css, latency), [source, css, latency] as const);

const advance = (page: Page, ms: number, clicks: number[] = [], before = BEFORE) =>
  page.evaluate(([before, ms, clicks]) => (window as any).wordsProbe.advance(before, ms, clicks), [before, ms, clicks] as const) as Promise<Played>;

const play = (look: Look, { ms = 1500, latency = 0, fault = {}, clicks = [] }: { ms?: number; latency?: number; fault?: Fault; clicks?: number[] } = {}) =>
  onPage(async (page) => {
    await boot(page, SOURCE(look), latency);
    await page.evaluate((fault) => (window as any).wordsProbe.breakWith(fault), fault);
    return advance(page, ms, clicks);
  });

const tell = ({ seen }: Pick<Played, "seen">) =>
  seen
    .map(
      (s, i) =>
        `${i}: ${Math.round(s.at)} words=${s.words}${s.old ? " old" : ""} name=${s.name}@${s.nameOpacity.toFixed(2)} box=${s.width.toFixed(1)}x${s.height.toFixed(1)}@${s.boxOpacity.toFixed(2)} ${s.portraits.map(({ picture, shown }) => `${picture}@${shown.toFixed(2)}`).join(" ")}`,
    )
    .join("\n");

const FADES = `MIA: [[show portrait mia over 0.6s]] `;

const changed = ({ seen }: Played) => seen.findIndex((s) => !s.old);

const typedAt = ({ seen }: Played) => seen.findIndex((s) => s.words > 0);

const resizedAt = ({ seen }: Played) => seen.findLastIndex((s, i) => i > 0 && Math.abs(s.height - seen[i - 1]!.height) > 0.05);

const fadedAt = ({ seen }: Played) => {
  const last = seen.findLastIndex(({ portraits }) => portraits.some(({ picture, shown }) => picture === "sam" && shown > 0) || portraits.some(({ picture, shown }) => picture === "mia" && shown < 1));
  return last + 1;
};

const beeps = ({ told }: Played) => told.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));

const heardAt = (played: Played, latency: number) => beeps(played)[0]!.params.time + latency - played.start;

const wholeOf = (text: string) => text.replace(/ /g, "").length;

describe("in Chromium, when a line's words start (I-3801)", () => {
  test.each([
    ["typed text", "", LONG, "resized"],
    ["typed text", 'start_after = "resize"', LONG, "resized"],
    ["typed text", 'start_after = "motion"', LONG, "faded"],
    ["typed text", 'start_after = "nothing"', LONG, "changed"],
    ["text that shows all at once", "letter_pause = 0", LONG, "changed"],
    ["text that shows all at once", 'letter_pause = 0 start_after = "resize"', LONG, "resized"],
    ["text that shows all at once", 'letter_pause = 0 start_after = "motion"', LONG, "faded"],
    ["text that shows all at once", 'letter_pause = 0 start_after = "nothing"', LONG, "changed"],
    ["typed text in a box that keeps its size", "", SHORT, "changed"],
    ["typed text in a box that keeps its size", 'start_after = "motion"', SHORT, "faded"],
  ])("%s with { %s } starts at the right frame", async (_, typewriter, text, when) => {
    const played = await play({ typewriter, line: FADES + text });
    const told = tell(played);
    const from = { resized: resizedAt, faded: fadedAt, changed }[when as "resized" | "faded" | "changed"](played);
    const typed = typedAt(played);
    expect(changed(played), told).toBeGreaterThan(0);
    if (text === LONG) {
      expect(played.seen[resizedAt(played)]!.at - played.seen[changed(played)]!.at, told).toBeGreaterThan(200);
    } else {
      expect(resizedAt(played), told).toBe(-1);
    }
    expect(played.seen[fadedAt(played)]!.at - played.seen[changed(played)]!.at, told).toBeGreaterThan(500);
    expect(typed, told).toBeGreaterThanOrEqual(from);
    expect(typed - from, told).toBeLessThanOrEqual(2);
    if (typewriter.includes("letter_pause = 0")) {
      expect(played.seen[typed]!.words, told).toBe(wholeOf(text));
    }
  }, 120_000);

  test.each([
    ["a box that resizes", LONG, 60],
    ["a box that keeps its size", SHORT, 60],
    ["a box that keeps its size", SHORT, 250],
  ])("beside %s its letters and its beeps share one start (%s, %i ms of sound delay)", async (_, text, latency) => {
    const played = await play({ line: FADES + text }, { latency });
    const told = tell(played);
    const sounds = beeps(played);
    expect(sounds).toHaveLength(1);
    const heard = sounds[0]!.params.time + latency - played.start;
    const typed = typedAt(played);
    expect(played.told.filter(({ method }) => method === "answer").map(({ params }) => params)).toEqual([expect.objectContaining({ line: expect.any(Number), resize: expect.any(Number) })]);
    expect(typed, told).toBeGreaterThan(0);
    expect(played.seen[typed]!.at, told).toBeGreaterThan(heard - 17);
    expect(played.seen[typed - 1]!.at, told).toBeLessThan(heard + 17);
    expect(played.seen[changed(played)]!.at, told).toBeGreaterThan(latency);
    const from = text === LONG ? resizedAt(played) : changed(played);
    expect(typed - from, told).toBeGreaterThanOrEqual(0);
    expect(typed - from, told).toBeLessThanOrEqual(2);
  }, 120_000);

  test("text that shows all at once is in its box in every frame, and a new name shows in the frame the old portrait starts to go", async () => {
    const played = await play({ typewriter: "letter_pause = 0", line: FADES + LONG });
    const told = tell(played);
    expect(played.seen.filter(({ words, old }) => !old && words !== wholeOf(LONG)), told).toEqual([]);
    const named = played.seen.findIndex(({ name }) => name === "MIA");
    const fades = played.seen.findIndex(({ portraits }) => portraits.some(({ picture }) => picture === "mia"));
    expect(fades, told).toBeGreaterThan(0);
    expect(named, told).toBe(fades);
    expect(named, told).toBe(changed(played));
  }, 120_000);

  const ARRIVES = LAYOUTS.replace("dialogue #clear { text }", "dialogue #clear { text }\n    action #clear { text }");
  const arrival = (style: string, initial: string) => `define style.action {
  position = "static"
  font_size = "16px"
  transition = "${style}"
  (@initial) { ${initial} }
}`;

  test.each([
    ["fades in", arrival("opacity 0.6s linear", "opacity = 0.01")],
    ["slides in", arrival("translate 0.6s linear", 'translate = "0 40px"')],
    ["scales in", arrival("scale 0.6s linear", 'scale = "0.5"')],
    ["moves for ever", `define animation.sways {
  keyframes = { { translate = "0 0" }, { translate = "8px 0" }, { translate = "0 0" } }
  timing = { duration = "0.4s", iterations = "infinite" }
}

define style.action {
  position = "static"
  font_size = "16px"
  animation = "sways 0.4s linear infinite"
}`],
  ])("text whose element %s without changing size starts with the line", async (_, extra) => {
    const played = await play({ layouts: ARRIVES, extra, line: SHORT, box: 'height = "80px" transition = "layout 0.3s linear"' }, { ms: 1000 });
    const told = tell(played);
    expect(typedAt(played) - changed(played), told).toBeLessThanOrEqual(2);
    expect(typedAt(played), told).toBeGreaterThanOrEqual(changed(played));
  }, 120_000);

  const STANDS = 'height = "80px"';

  const grows = (rules: string, before = "") => `${before}
define style.action {
  display = "block"
  position = "static"
  width = "300px"
  height = "60px"
  font_size = "16px"
  ${rules}
}`;

  const GROW = `define animation.grow {
  keyframes = { { width = "100px" }, { width = "300px" } }
  timing = { duration = "0.4s", easing = "linear" }
}
`;

  test.each([
    ["grows by an animation as it arrives", grows('(@show) { animation = "grow" }', GROW)],
    ["grows by a transition from its first size", grows('transition = "width 0.4s linear"\n  (@initial) { width = "80px" }')],
  ])("text whose element %s starts when it has its size", async (_, extra) => {
    const played = await play({ layouts: ARRIVES, extra, line: SHORT, box: STANDS }, { ms: 1200, latency: 60 });
    const told = tell(played);
    const typed = played.seen[typedAt(played)]!.at;
    expect(typed - played.seen[changed(played) - 1]!.at, told).toBeGreaterThan(380);
    expect(typed - played.seen[changed(played)]!.at, told).toBeLessThan(470);
  }, 120_000);

  const ROWS = (content: string) => LAYOUTS.replace("dialogue #clear { text }", `dialogue #clear { text }
    ${content}`);
  const HELP = `define style.help {
  position = "static"
  font_size = "16px"
  white_space = "pre-line"
}`;

  test.each([
    ["a text that names a variable", 'help { text "{detail}" }', 'store detail = ""', '& detail = "Row 1\\nRow 2\\nRow 3\\nRow 4"'],
    ["a part that comes with a condition", 'if helping then\n      help { text "Row 1\\nRow 2\\nRow 3\\nRow 4" }\n    end', "store helping = false", "& helping = true"],
  ])("text beside %s that makes its box grow starts when the box has its size", async (_, content, stored, sets) => {
    const played = await play({ layouts: ROWS(content), extra: `${stored}\n\n${HELP}`, line: `${sets}\n  SAM: ${SHORT}` }, { latency: 60 });
    const told = tell(played);
    expect(played.seen[resizedAt(played)]!.at - played.seen[changed(played)]!.at, told).toBeGreaterThan(200);
    expect(typedAt(played) - resizedAt(played), told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - resizedAt(played), told).toBeLessThanOrEqual(2);
  }, 120_000);

  test("text beside a picture in its own box that makes the box grow starts when the box has its size", async () => {
    const layouts = LAYOUTS.replace("dialogue #clear { text }", "dialogue #clear { text }\n    badge { image }");
    const extra = `define style.badge {
  position = "static"
  width = "40px"
}

define style.badge.instance {
  height = "60px"
}`;
    const played = await play({ layouts, extra, line: `SAM: [[show badge mia]] ${SHORT}` }, { ms: 1200, latency: 60 });
    const told = tell(played);
    expect(resizedAt(played), told).toBeGreaterThan(changed(played));
    expect(typedAt(played), told).toBeGreaterThanOrEqual(resizedAt(played));
    expect(typedAt(played) - Math.max(resizedAt(played), changed(played)), told).toBeLessThanOrEqual(2);
  }, 120_000);

  test.each(["resize", "motion"])("a layout opened with a looping animation holds no words with start_after = \"%s\" (I-3086)", async (waits) => {
    const extra = `define animation.shake {
  keyframes { { transform = "translateX(0)" }, { transform = "translateX(8px)" }, { transform = "translateX(0)" } }
  timing { duration = "0.4s" }
}

layout ticker {
  text "Ticker"
}`;
    const played = await play({ typewriter: `start_after = "${waits}"`, portrait: "0s", extra, line: `SAM: ${SHORT} [[open ticker with shake loop]]` }, { ms: 1500 });
    const told = tell(played);
    expect(typedAt(played), told).toBeGreaterThan(0);
    expect(typedAt(played) - changed(played), told).toBeLessThanOrEqual(2);
    expect(played.seen.at(-1)!.words, told).toBe(wholeOf(SHORT));
  }, 120_000);

  test("one click while the words wait shows the whole line, and the next one moves on", async () => {
    const played = await play({ line: FADES + LONG }, { clicks: [200, 500], ms: 1600 });
    const told = tell(played);
    const typed = typedAt(played);
    const clicked = played.seen.findIndex(({ at }) => at >= 200);
    expect(typed, told).toBeGreaterThanOrEqual(clicked);
    expect(typed - clicked, told).toBeLessThanOrEqual(4);
    expect(played.seen[typed]!.words, told).toBe(wholeOf(LONG));
    expect(played.seen.at(-1)!.words, told).toBe(wholeOf("The last line."));
  }, 120_000);
});

describe("in Chromium, clicks around a line whose words wait (I-3801)", () => {
  test.each([
    ["before the line is shown", 250, 100],
    ["in the last frames of the box's change", 0, 350],
    ["in the last frames of the box's change", 0, 366],
    ["in the last frames of the box's change", 0, 383],
    ["in the last frames of the box's change", 0, 400],
  ])("one %s (%i ms of sound delay, %i ms after the first) shows the line whole once", async (_, latency, at) => {
    const played = await play({ line: FADES + LONG }, { latency, clicks: [at], ms: 1000 });
    const told = tell(played);
    expect(played.seen.at(-1)!.words, told).toBe(wholeOf(LONG));
    const whole = played.seen.findIndex(({ words }) => words === wholeOf(LONG));
    const due = played.seen.findIndex((seen) => seen.at >= at + latency);
    expect(whole - due, told).toBeLessThanOrEqual(6);
    expect(played.seen.slice(whole).every(({ words }) => words === wholeOf(LONG)), told).toBe(true);
  }, 120_000);

  test("an answer that reaches the game after the click changes nothing", async () => {
    await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      await page.evaluate(() => (window as any).wordsProbe.breakWith({ keep: true }));
      const played = await advance(page, 700, [200]);
      expect(played.seen.at(-1)!.words, tell(played)).toBe(wholeOf(LONG));
      expect(await page.evaluate(() => (window as any).wordsProbe.giveBack())).toBe(1);
      const after = await advance(page, 1200, [], LONG);
      expect(after.seen.at(-1)!.words, tell(after)).toBe(wholeOf("The last line."));
    });
  }, 120_000);
});

describe("in Chromium, a line whose start the page tells late, badly or not at all (I-3801)", () => {
  const settles = async (text: string, options: Parameters<typeof play>[1]) => {
    const played = await play({ line: FADES + text }, { ms: 3000, latency: 40, ...options });
    const told = tell(played);
    expect(beeps(played), told).toHaveLength(1);
    expect(played.seen.at(-1)!.words, told).toBe(wholeOf(text));
    return { played, told };
  };

  test.each([
    ["a box that resizes", LONG],
    ["a box that keeps its size", SHORT],
  ])("beside %s its letters keep their start when the answer reaches the game late", async (_, text) => {
    const { played, told } = await settles(text, { fault: { delay: 120 } });
    const from = text === LONG ? resizedAt(played) : changed(played);
    expect(typedAt(played) - from, told).toBeLessThanOrEqual(2);
  }, 120_000);

  test.each([
    ["a box that resizes", LONG],
    ["a box that keeps its size", SHORT],
  ])("beside %s its letters keep up with its beeps while the page is busy", async (_, text) => {
    const calm = await settles(text, {});
    const { played, told } = await settles(text, { fault: { busy: 90 } });
    const since = (each: Played, words: number) => each.seen.find((s) => s.words >= words)!.at - heardAt(each, 40);
    expect(since(played, 1), told).toBeGreaterThan(-17);
    for (const words of [Math.ceil(wholeOf(text) / 2), wholeOf(text)]) {
      expect(Math.abs(since(played, words) - since(calm.played, words)), told).toBeLessThanOrEqual(34);
    }
  }, 120_000);

  test.each([
    ["a box that resizes", LONG],
    ["a box that keeps its size", SHORT],
  ])("beside %s its letters and beeps start together where the game was paused before the line showed", async (_, text) => {
    const { played, told } = await settles(text, { fault: { pause: 400 } });
    const typed = typedAt(played);
    const heard = heardAt(played, 40);
    expect(played.seen[changed(played)]!.at, told).toBeGreaterThan(400);
    expect(typed - (text === LONG ? resizedAt(played) : changed(played)), told).toBeLessThanOrEqual(2);
    expect(played.seen[typed]!.at, told).toBeGreaterThan(heard - 17);
    expect(played.seen[typed - 1]!.at, told).toBeLessThan(heard + 17);
  }, 120_000);

  test("beside a box that resizes its letters start right when the page reaches the frame that starts the line 12 ms late", async () => {
    await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      await page.evaluate(() => (window as any).wordsProbe.breakWith({ late: 12 }));
      const played = await advance(page, 1500);
      const told = tell(played);
      expect(await page.evaluate(() => (window as any).wordsProbe.lateStarts())).toBeGreaterThan(0);
      const settled = resizedAt(played);
      expect(settled, told).toBeGreaterThan(changed(played));
      expect(typedAt(played) - settled, told).toBeGreaterThanOrEqual(0);
      expect(typedAt(played) - settled, told).toBeLessThanOrEqual(2);
      expect(beeps(played), told).toHaveLength(1);
    });
  }, 120_000);

  test("a refused answer starts the words with the line", async () => {
    await settles(SHORT, { fault: { refuse: true } });
  }, 120_000);
});

describe("in Chromium, whose box a line's words wait for (I-3801)", () => {
  const BESIDE = `screen page {
  margin { slot }
}

layout main in page {
  portrait #clear { image }
  box {
    speakername #clear { text }
    dialogue #clear { text }
  }
}

layout notes {
  sheet {
    if lines > 1 then
      extra { text "More" }
    end
  }
}`;

  const SHEET = `store lines = 1

define style.sheet {
  position = "absolute"
  top = "300px"
  left = "0"
  padding = "4px"
  transition = "layout 0.6s linear"
}

define style.extra {
  position = "static"
  height = "60px"
}`;

  test("another layout that resizes for longer holds nothing", async () => {
    const played = await onPage(async (page) => {
      const source = SOURCE({ layouts: BESIDE, extra: SHEET, line: `& lines = 2\n  ${FADES}${LONG}` }).replace("SAM: [[sam]]", "SAM: [[open notes]] [[sam]]");
      await boot(page, source);
      return advance(page, 1500);
    });
    const told = tell(played);
    expect(resizedAt(played), told).toBeGreaterThan(changed(played));
    expect(typedAt(played) - resizedAt(played), told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - resizedAt(played), told).toBeLessThanOrEqual(2);
  }, 120_000);

  test("a layout shown in two places types in both at once, after the last of its two boxes has settled", async () => {
    const twice = `define config.ui {
  layouts_initial = { }
}

define character.sam {
  name = "SAM"
}

layout phone {
  handset { slot { talk } }
}

layout tablet {
  sheet { slot { talk } }
}

layout talk {
  box { dialogue #clear { text } }
}

define style.handset {
  position = "absolute"
  left = "0"
  width = "600px"
  transition = "layout 0.2s linear"
}

define style.sheet {
  position = "absolute"
  left = "700px"
  width = "300px"
  transition = "layout 0.5s linear"
}

define style.box {
  position = "static"
  display = "block"
}

define style.dialogue {
  position = "static"
}

scene start
  [[open phone to talk]] [[open tablet to talk]] SAM: ${BEFORE}
  SAM: ${LONG} ${LONG}
end
`;
    const seen = await onPage(async (page) => {
      await boot(page, twice);
      return page.evaluate(() => (window as any).wordsProbe.compare(".handset, .sheet", 1500)) as Promise<Place[][]>;
    });
    const told = seen.map((places, i) => `${i}: ${places.map(({ words, height }) => `${words}@${height.toFixed(1)}`).join(" ")}`).join("\n");
    expect(seen[0], told).toHaveLength(2);
    const cleared = seen.findIndex((places) => places.every(({ words }) => words === 0));
    const settled = [0, 1].map((place) => seen.findLastIndex((places, i) => i > 0 && Math.abs(places[place]!.height - seen[i - 1]![place]!.height) > 0.05));
    const typed = [0, 1].map((place) => seen.findIndex((places, i) => i > cleared && places[place]!.words > 0));
    expect(cleared, told).toBeGreaterThan(0);
    expect(settled[1]! - settled[0]!, told).toBeGreaterThan(8);
    expect(typed[0], told).toBe(typed[1]);
    expect(typed[0]! - settled[1]!, told).toBeGreaterThanOrEqual(0);
    expect(typed[0]! - settled[1]!, told).toBeLessThanOrEqual(2);
  }, 120_000);

  test.each([
    ["it has stopped sliding", 'start_after = "motion"', 'translate = "-40px 0"', "left"],
    ["it has its size", "", 'width = "60px"', "width"],
    ["it starts to slide", "", 'translate = "-40px 0"', undefined],
  ] as const)("an entry that joins a stream after the others have moved types once %s", async (_, typewriter, initial, changes) => {
    const thread = `define config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  ${typewriter}
}

layout phone {
  stream.thread {
    template.dialogue.bubble { text }
  }
}

define style.thread {
  position = "absolute"
  left = "100px"
  top = "0"
  width = "300px"
  transition = "layout 0.2s linear"
}

define style.bubble {
  position = "static"
  width = "300px"
  height = "40px"
  transition = "translate 0.5s linear, width 0.5s linear"
  (@initial) { ${initial} }
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT}
end
`;
    const seen = await onPage(async (page) => {
      await boot(page, thread);
      return page.evaluate(() => (window as any).wordsProbe.compare(".bubble", 1500)) as Promise<Place[][]>;
    });
    const told = seen.map((places, i) => `${i}: ${places.map(({ words, left, width }) => `${words}@${left.toFixed(1)}+${width.toFixed(1)}`).join(" ")}`).join(" | ");
    const last = (places: Place[]) => places[1];
    const came = seen.findIndex((places) => last(places) !== undefined);
    const typed = seen.findIndex((places) => (last(places)?.words ?? 0) > 0);
    expect(came, told).toBeGreaterThan(0);
    expect(typed, told).toBeGreaterThan(0);
    const settled = seen.findLastIndex((places, i) => i > came && (["left", "width"] as const).some((side) => Math.abs(last(places)![side] - last(seen[i - 1]!)![side]) > 0.05));
    expect(settled - came, told).toBeGreaterThan(20);
    if (changes) {
      expect(typed - settled, told).toBeGreaterThanOrEqual(0);
      expect(typed - settled, told).toBeLessThanOrEqual(2);
    } else {
      expect(settled - typed, told).toBeGreaterThan(20);
    }
  }, 120_000);

  const PHONE = ({ thread = "", bubble = "", line = `SAM: ${SHORT}` }) => `define config.ui {
  layouts_initial = { "phone" }
}

define image.mia {
  src = "https://example.com/mia.png"
}

layout phone {
  backdrop { image }
  stream.thread {
    template.dialogue.bubble { text }
  }
}

define style.backdrop {
  position = "absolute"
  left = "0"
  top = "200px"
  width = "100px"
  height = "100px"
}

define style.thread {
  position = "absolute"
  left = "100px"
  top = "0"
  width = "300px"
  ${thread}
}

define style.bubble {
  position = "static"
  width = "300px"
  height = "40px"
  opacity = 1
  ${bubble}
}

scene start
  SAM: ${BEFORE}
  ${line}
end
`;

  interface Pause {
    at: number;
    ms: number;
  }

  const follow = (source: string, latency: number, pause?: Pause, fault: Fault = {}, places = ".bubble") =>
    onPage(async (page) => {
      await boot(page, source, latency);
      await page.evaluate((fault) => (window as any).wordsProbe.breakWith(fault), fault);
      return page.evaluate(([places, pause]) => (window as any).wordsProbe.follow(places, 2500, pause), [places, pause] as const) as Promise<Followed>;
    });

  const read = (followed: Followed, latency: number) => {
    const { seen } = followed;
    const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, left, width, shown }) => `${words}@${left.toFixed(1)}+${width.toFixed(1)}*${shown.toFixed(2)}`).join(" ")}`).join(" | ");
    const last = (i: number) => seen[i]?.places.at(-1);
    const old = wholeOf(BEFORE);
    const typed = seen.findIndex((_, i) => i > 0 && (last(i)?.words ?? old) < old && last(i)!.words > 0);
    const moves = seen.flatMap(({ places }, i) => (i > 0 && last(i) && places.length === seen[i - 1]!.places.length && last(i)!.words < old && (["left", "width"] as const).some((side) => Math.abs(last(i)![side] - last(i - 1)![side]) > 0.05) ? [i] : []));
    const sounds = followed.told.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));
    expect(sounds, told).toHaveLength(1);
    const appears = seen.findIndex(({ places }) => places.length === 1 && places[0]!.words < old && places[0]!.shown > 0);
    return { told, typed, moves, appears, heard: followed.heard[0]! + latency, at: (i: number) => seen[i]!.at };
  };

  test.each([
    ["slides in", 'transition = "translate 0.5s linear"\n  (@initial) { translate = "-40px 0" }'],
    ["grows for less than the sound takes to come out", 'transition = "width 0.15s linear"\n  (@initial) { width = "60px" }'],
  ])("an entry that comes in turn and %s waits for the sound's delay once", async (_, bubble) => {
    const { told, typed, moves, heard, at } = read(await follow(PHONE({ thread: 'transition = "layout 0.2s linear"', bubble }), 250), 250);
    expect(moves.length, told).toBeGreaterThan(5);
    expect(typed, told).toBeGreaterThan(moves[0]!);
    expect(at(typed) - at(moves[0]!), told).toBeLessThan(250 + 70);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test.each([
    ["fades in", 'transition = "opacity 0.3s linear"\n  (@initial) { opacity = 0 }\n  (@hide) { opacity = 0 }'],
    ["grows for less than the sound takes to come out", 'transition = "opacity 0.3s linear, width 0.15s linear"\n  (@initial) { width = "60px" }\n  (@hide) { opacity = 0 }'],
  ])("an entry that %s once the line has cleared the last ones waits for the sound's delay once", async (_, bubble) => {
    const source = PHONE({ thread: 'transition = "layout 0.2s linear"', bubble, line: `[[clear phone]] SAM: ${SHORT}` });
    const { told, typed, moves, appears, heard, at } = read(await follow(source, 250), 250);
    expect(appears, told).toBeGreaterThan(0);
    expect(typed, told).toBeGreaterThan(Math.max(appears, ...moves));
    expect(at(typed) - at(appears), told).toBeLessThan(250 + 70);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test.each([0, 250])("a pause while a line's cleared stream leaves keeps the letters with their sounds (%i ms of sound delay)", async (latency) => {
    const bubble = 'transition = "opacity 0.5s linear, width 0.2s linear"\n  (@hide) { opacity = 0 }';
    const line = `[[clear phone]] [[show backdrop mia over 0.9s wait]] SAM: ${SHORT}`;
    const pause = { at: 120, ms: 500 };
    const { told, typed, heard, at } = read(await follow(PHONE({ bubble, line }), latency, pause), latency);
    expect(typed, told).toBeGreaterThan(0);
    expect(at(typed), told).toBeGreaterThan(latency + 900 + 500 - 34);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test.each([
    ["the others move", 400],
    ["the entry grows", 650],
  ])("a pause while %s keeps the letters of an entry that comes in turn with their sounds", async (_, from) => {
    const bubble = 'transition = "width 0.5s linear"\n  (@initial) { width = "60px" }';
    const pause = { at: from, ms: 500 };
    const source = PHONE({ thread: 'transition = "layout 0.2s linear"', bubble });
    const { told, typed, moves, heard, at } = read(await follow(source, 250, pause), 250);
    expect(moves.length, told).toBeGreaterThan(20);
    expect(typed, told).toBeGreaterThan(0);
    expect(Math.abs(at(typed) - at(moves.filter((move) => move < typed).at(-1)!)), told).toBeLessThan(51);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test("an entry that comes in turn keeps its letters while the game is paused, and types once it has its size", async () => {
    const bubble = 'transition = "width 0.5s linear"\n  (@initial) { width = "60px" }';
    const source = PHONE({ thread: 'transition = "layout 0.2s linear"', bubble });
    const { told, typed, moves, heard, at } = read(await follow(source, 0, undefined, { pause: 500 }), 0);
    expect(moves.length, told).toBeGreaterThan(20);
    expect(at(moves[0]!), told).toBeGreaterThan(500);
    expect(at(moves.at(-1)!) - at(moves[0]!), told).toBeGreaterThan(400);
    expect(typed - moves.at(-1)!, told).toBeGreaterThanOrEqual(0);
    expect(typed - moves.at(-1)!, told).toBeLessThanOrEqual(2);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test.each([
    ["with no pause", undefined],
    ["after a pause before the line shows", { at: 100, ms: 500 }],
  ])("a picture a line shows after its words comes after them, where the page told their start ahead, %s", async (_, pause) => {
    const source = `define image.mia {
  src = "https://example.com/mia.png"
}

override typewriter.dialogue {
  letter_pause = 0.05
}

define config.ui {
  layouts_initial = { "desk" }
}

layout desk {
  box { dialogue #clear { text } }
  backdrop { image }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "100px"
  transition = "layout 0.2s linear"
}

define style.dialogue {
  position = "static"
  width = "280px"
  height = "40px"
}

define style.backdrop {
  position = "absolute"
  left = "0"
  top = "300px"
  width = "100px"
  height = "100px"
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT} [[show backdrop mia]]
end
`;
    const { seen, told: messages } = await follow(source, 250, pause, {}, ".dialogue, .backdrop .instance");
    const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, shown }) => `${words}*${shown.toFixed(1)}`).join(" ")}`).join(" | ");
    expect(messages.filter(({ method }) => method === "answer").map(({ params }) => params.own), told).toEqual([undefined]);
    const words = seen.map(({ places }) => Math.max(...places.filter(({ shown }) => shown > 0).map(({ words }) => words)));
    const typed = words.findIndex((count) => count > 0 && count < wholeOf(SHORT));
    const whole = words.findIndex((count, i) => i > typed && count === wholeOf(SHORT));
    const pictured = seen.findIndex(({ places }) => places.at(-1)!.shown > 0 && places.length > 1);
    expect(typed, told).toBeGreaterThan(0);
    expect(seen[typed]!.at, told).toBeGreaterThan(250 + (pause?.ms ?? 0));
    expect(pictured, told).toBeGreaterThanOrEqual(whole);
    expect(seen[pictured]!.at - seen[whole]!.at, told).toBeLessThan(200);
  }, 120_000);

  const BOX = ({ box = "", shape = "", words = "", main = "" }) => `define config.ui {
  layouts_initial = { }
}

define image.sam {
  src = "https://example.com/sam.png"
}

define image.mia {
  src = "https://example.com/mia.png"
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
  }
}

replace layout main {
  ${main}
}

replace layout textbox {
  box {
    shape { image }
    slot { dialogue | action }
  }
}

replace layout dialogue {
  dialogue #clear { text }
}

replace layout action {
  action #clear { text }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "80px"
  opacity = 1
  ${box}
}

define style.shape {
  position = "absolute"
  left = "0"
  top = "0"
  width = "100px"
  height = "80px"
  ${shape}
}

define style.dialogue {
  position = "static"
  width = "280px"
  height = "40px"
  opacity = 1
  ${words}
}

scene start
  ${BEFORE}
  SAM: ${SHORT}
end
`;

  const FADES_IN = 'transition = "opacity 0.5s linear"\n  (@initial) { opacity = 0 }';

  const GROWS_IN = 'transition = "width 0.5s linear"\n  (@initial) { width = "60px" }';

  const OPENED = "action { text }";

  const MOVES_LATER = 'transition = "layout 0.2s linear"';

  const BENDS_LATER = `image = "sam"
  (@showing(dialogue)) { image = "mia" }`;

  describe.each([
    ["with no pause", 0, undefined],
    ["with 250 ms of sound delay", 250, undefined],
    ["with a pause", 0, { at: 200, ms: 500 }],
    ["with a pause and 250 ms of sound delay", 250, { at: 400, ms: 500 }],
  ])("%s", (_, latency, pause) => {
    test.each([
      ["opens its own box", { main: OPENED }, ".box"],
      ["opens its own box, which fades in,", { main: OPENED, box: FADES_IN }, ".box"],
      ["opens its own box, which moves on later lines,", { main: OPENED, box: MOVES_LATER }, ".box"],
      ["opens its own box, whose picture bends on later lines,", { main: OPENED, box: MOVES_LATER, shape: BENDS_LATER }, ".box"],
      ["turns the text box's slot", {}, ".dialogue"],
      ["turns the text box's slot to a layout that moves on later lines", { words: MOVES_LATER }, ".dialogue"],
      ["turns the text box's slot to a layout that fades in", { words: FADES_IN }, ".dialogue"],
    ])("a line that %s types from its first frame", async (_, look, places) => {
      const { told, typed, appears, moves, heard, at } = read(await follow(BOX(look), latency, pause, {}, places), latency);
      expect(moves, told).toEqual([]);
      expect(appears, told).toBeGreaterThan(0);
      expect(typed, told).toBeGreaterThanOrEqual(appears);
      expect(typed - appears, told).toBeLessThanOrEqual(2);
      expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
    }, 120_000);

    test.each([
      ["opens its own box, which grows as it arrives,", { main: OPENED, box: GROWS_IN }, ".box"],
      ["turns the text box's slot to a layout that grows as it arrives", { words: GROWS_IN }, ".dialogue"],
    ])("a line that %s types once that has its size", async (_, look, places) => {
      const { told, typed, moves, heard, at } = read(await follow(BOX(look), latency, pause, {}, places), latency);
      expect(moves.length, told).toBeGreaterThan(20);
      expect(typed - moves.at(-1)!, told).toBeGreaterThanOrEqual(0);
      expect(typed - moves.at(-1)!, told).toBeLessThanOrEqual(2);
      expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
    }, 120_000);
  });

  test.each([0, 250])("an entry that travels from another element and keeps its size types from its first frame (%i ms of sound delay)", async (latency) => {
    const source = `define config.ui {
  layouts_initial = { "phone" }
}

layout phone {
  stream.thread {
    template.dialogue.bubble #from=draft { text }
  }
  draft
}

define style.thread {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  display = "flex"
  flex_direction = "row"
}

define style.draft {
  position = "absolute"
  left = "400px"
  top = "0"
  width = "60px"
  height = "40px"
}

define style.bubble {
  position = "static"
  width = "100px"
  flex_shrink = "0"
  height = "40px"
  transition = "layout 0.5s linear"
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT}
end
`;
    const followed = await follow(source, latency, undefined, {}, ".bubble:last-child");
    const { told, typed, appears, heard, at } = read(followed, latency);
    const left = (i: number) => followed.seen[i]!.places[0]!.left;
    expect(appears, told).toBeGreaterThan(0);
    expect(left(appears) - left(followed.seen.length - 1), told).toBeGreaterThan(50);
    expect(typed, told).toBeGreaterThan(0);
    expect(at(typed) - at(appears), told).toBeLessThan(latency + 45);
    expect(Math.abs(at(typed) - heard), told).toBeLessThan(34);
  }, 120_000);

  test.each([
    ["before it starts", 1, 0.2, 0.3, 1.3],
    ["over the time it was to start", 0.5, 0.2, 0.5, 1],
    ["once it plays", 0.2, 0.25, 0.5, 0.2],
  ])("a sound the game pauses %s starts with the letters", async (_, when, at, ms, starts) => {
    const heard = await onPage((page) => page.evaluate(([when, at, ms]) => (window as any).wordsProbe.soundsFrom(when, { at, ms }), [when, at, ms] as const));
    expect(heard).toBeCloseTo(starts, 2);
  }, 120_000);

  test("a question about words on its own leaves a box that is still growing to finish", async () => {
    const played = await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      await page.evaluate(() => (window as any).wordsProbe.breakWith({}));
      const playing = advance(page, 1000);
      await page.evaluate((before) => (window as any).wordsProbe.askAloneWhileGrowing(before), BEFORE);
      return playing;
    });
    const told = tell(played);
    expect(played.told.some(({ method, params }) => method === "answer" && params.own && Object.keys(params.own).length === 0), told).toBe(true);
    expect(played.seen[resizedAt(played)]!.at - played.seen[changed(played)]!.at, told).toBeGreaterThan(200);
  }, 120_000);

  test("a text outside a stream types once, and what the line writes there after its words comes once they have typed", async () => {
    const opening = "Opening words.";
    const thread = `define config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  letter_pause = 0.02
}

define typewriter.note {
  letter_pause = 0.02
}

layout phone {
  panel { note { text } }
  stream.thread {
    template.dialogue.bubble { text }
  }
}

define style.panel {
  position = "absolute"
  left = "0"
  top = "300px"
  width = "300px"
  padding = "4px"
  transition = "layout 0.1s linear"
}

define style.note {
  position = "static"
}

define style.thread {
  position = "absolute"
  left = "100px"
  top = "0"
  width = "300px"
  transition = "layout 0.5s linear"
}

define style.bubble {
  position = "static"
  width = "300px"
  height = "40px"
  transition = "width 0.3s linear"
  (@initial) { width = "60px" }
}

scene start
  SAM: ${BEFORE}
  (write note ${opening}) SAM: ${SHORT} (write note End.)
end
`;
    const seen = await onPage(async (page) => {
      await boot(page, thread);
      return page.evaluate(() => (window as any).wordsProbe.compare(".note, .bubble", 2000)) as Promise<Place[][]>;
    });
    const told = seen.map((places, i) => `${i}: ${places.map(({ words }) => words).join(" ")}`).join(" | ");
    const note = seen.map(([place]) => place!.words);
    const entry = seen.map((places) => places[2]?.words ?? 0);
    const drops = note.flatMap((words, i) => (i > 0 && words < note[i - 1]! ? [i] : []));
    const whole = note.indexOf(wholeOf(opening));
    const spoken = entry.indexOf(wholeOf(SHORT));
    expect(whole, told).toBeGreaterThan(0);
    expect(entry.findIndex((words) => words > 0), told).toBeGreaterThan(whole);
    expect(drops, told).toHaveLength(1);
    expect(spoken, told).toBeGreaterThan(0);
    expect(drops[0]! - spoken, told).toBeGreaterThanOrEqual(-1);
    expect(note.at(-1), told).toBe(wholeOf("End."));
  }, 120_000);

  test("a picture before the words that says `wait` and lasts longer than the box holds them", async () => {
    const played = await play({ line: `MIA: [[show portrait mia over 0.6s wait]] ${LONG}` });
    const told = tell(played);
    const faded = fadedAt(played);
    expect(played.seen[faded]!.at, told).toBeGreaterThan(played.seen[resizedAt(played)]!.at + 200);
    expect(typedAt(played) - faded, told).toBeGreaterThanOrEqual(-2);
    expect(typedAt(played) - faded, told).toBeLessThanOrEqual(4);
  }, 120_000);

  test("a picture before the words that says `wait` and ends before the box holds them no longer than the box", async () => {
    const played = await play({ line: `MIA: [[show portrait mia over 0.1s wait]] ${LONG}` });
    const told = tell(played);
    const settled = resizedAt(played);
    expect(played.seen[fadedAt(played)]!.at, told).toBeLessThan(played.seen[settled]!.at - 100);
    expect(typedAt(played) - settled, told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - settled, told).toBeLessThanOrEqual(2);
  }, 120_000);
});

describe("in Chromium, a game that leaves or comes back while its words wait (I-3801)", () => {
  test("a line left while its words wait still types in the log, and not over the next line", async () => {
    const log = `layout log {
  stream.history {
    template.dialogue.said { text }
  }
}`;
    await onPage(async (page) => {
      await boot(page, SOURCE({ extra: log, line: FADES + LONG }).replace("SAM: [[sam]]", "SAM: [[open log]] [[sam]]"));
      const waits = await advance(page, 150);
      expect(waits.seen.at(-1)!.words, tell(waits)).toBe(0);
      await page.evaluate(() => (window as any).wordsProbe.leave());
      const after = (await page.evaluate(() => (window as any).wordsProbe.watch("", 4500))) as Shown[];
      expect(after.at(-1)!.words, tell({ seen: after })).toBe(wholeOf("The last line."));
      expect(await page.evaluate(() => (window as any).wordsProbe.textIn(".history"))).toContain(LONG);
    });
  }, 120_000);

  test("a step back shows its line whole at once", async () => {
    await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      await advance(page, 900);
      const back = await page.evaluate(async () => {
        await (window as any).wordsProbe.stepBack(".portrait");
        return (window as any).wordsProbe.text();
      });
      expect(back).toBe(BEFORE);
    });
  }, 120_000);

  test("a game saved while its words wait loads with the line whole, and moves on", async () => {
    const loaded: { text: string; next: Pick<Played, "seen"> } = await onPage(async (page) => {
      const source = SOURCE({ line: FADES + LONG });
      await boot(page, source);
      await advance(page, 150);
      return page.evaluate(
        async ([source, css, text]) => {
          const probe = (window as any).wordsProbe;
          await probe.loadSave(source, css, ".portrait", probe.save());
          return { text: probe.text(), next: await probe.advance(text, 900) };
        },
        [source, css, LONG] as const,
      );
    });
    expect(loaded.text).toBe(LONG);
    expect(loaded.next.seen.at(-1)!.words, tell(loaded.next)).toBe(wholeOf("The last line."));
  }, 120_000);
});
