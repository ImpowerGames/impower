// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  advance,
  beeps,
  BEFORE,
  boot,
  changed,
  clickedAt,
  css,
  expectShownByClick,
  fadedAt,
  FADES,
  heardAt,
  LAYOUTS,
  lineAt,
  LONG,
  onPage,
  openWordsPage,
  play,
  type Played,
  resizedAt,
  SHORT,
  SOURCE,
  tell,
  typedAt,
  wholeOf,
} from "./harness/wordsWaitBrowser";
import type { Shown } from "./harness/wordsWaitPage";

openWordsPage();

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
    ['letter_pause = 0 start_after = "resize"', 0, 80],
    ['letter_pause = 0 start_after = "resize"', 70, 130],
    ['letter_pause = 0 start_after = "motion"', 0, 80],
    ['letter_pause = 0 start_after = "motion"', 70, 130],
  ])("text with { %s } starts at the right frame where the page is busy for %i ms as it shows the line and %i ms after", async (typewriter, before, after) => {
    const played = await play({ typewriter, line: FADES + LONG }, { fault: { gap: { before, after } }, ms: 1500 });
    const told = tell(played);
    const from = (typewriter.includes("motion") ? fadedAt : resizedAt)(played);
    expect(Math.max(...played.seen.slice(1).map(({ at }, i) => at - played.seen[i]!.at)), told).toBeGreaterThan(after - 17);
    expect(from, told).toBeGreaterThan(changed(played));
    expect(typedAt(played) - from, told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - from, told).toBeLessThanOrEqual(2);
  }, 120_000);

  test("the portraits fade, the box grows and the words start on one schedule where the page starts the line from a timer before it draws again (I-4876)", async () => {
    const typewriter = 'letter_pause = 0 start_after = "motion"';
    const played = await play({ typewriter, line: FADES + LONG }, { fault: { gap: { before: 70, after: 130, timersFirst: true } }, ms: 1500 });
    const told = tell(played);
    expect(typedAt(played) - fadedAt(played), told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - fadedAt(played), told).toBeLessThanOrEqual(2);
    const fadeAfterBox = played.seen[fadedAt(played)]!.at - played.seen[resizedAt(played)]!.at;
    expect(fadeAfterBox, told).toBeGreaterThan(200);
    expect(fadeAfterBox, told).toBeLessThan(317);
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

  const ARRIVES = LAYOUTS.replace("content.said #kind=dialogue #clear { text }", "content.said #kind=dialogue #clear { text }\n    content.told #kind=action #clear { text }");
  const arrival = (style: string, initial: string) => `override style.main {
  (>> told) {
    position = "static"
    font_size = "16px"
    transition = "${style}"
    (@initial) { ${initial} }
  }
}`;

  test.each([
    ["fades in", arrival("opacity 0.6s linear", "opacity = 0.01")],
    ["slides in", arrival("translate 0.6s linear", 'translate = "0 40px"')],
    ["scales in", arrival("scale 0.6s linear", 'scale = "0.5"')],
    ["moves for ever", `define animation.sways {
  keyframes = { { translate = "0 0" }, { translate = "8px 0" }, { translate = "0 0" } }
  timing = { duration = "0.4s", iterations = "infinite" }
}

override style.main {
  (>> told) {
    position = "static"
    font_size = "16px"
    animation = "sways 0.4s linear infinite"
  }
}`],
  ])("text whose element %s without changing size starts with the line", async (_, extra) => {
    const played = await play({ layouts: ARRIVES, extra, line: SHORT, box: 'height = "80px" transition = "layout 0.3s linear"' }, { ms: 1000 });
    const told = tell(played);
    expect(typedAt(played) - changed(played), told).toBeLessThanOrEqual(2);
    expect(typedAt(played), told).toBeGreaterThanOrEqual(changed(played));
  }, 120_000);

  const STANDS = 'height = "80px"';

  const grows = (rules: string, before = "") => `${before}
override style.main {
  (>> told) {
    display = "block"
    position = "static"
    width = "300px"
    height = "60px"
    font_size = "16px"
    ${rules}
  }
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

  const ROWS = (content: string) => LAYOUTS.replace("content.said #kind=dialogue #clear { text }", `content.said #kind=dialogue #clear { text }
    ${content}`);
  const HELP = `override style.main {
  (>> help) {
    position = "static"
    font_size = "16px"
    white_space = "pre-line"
  }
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
    const layouts = LAYOUTS.replace("content.said #kind=dialogue #clear { text }", "content.said #kind=dialogue #clear { text }\n    ribbon { image }");
    const extra = `override style.main {
  (>> ribbon) {
    position = "static"
    width = "40px"
  }
  (>> ribbon.instance) {
    height = "60px"
  }
}`;
    const played = await play({ layouts, extra, line: `SAM: [[show ribbon mia]] ${SHORT}` }, { ms: 1200, latency: 60 });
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
    expectShownByClick(played);
    expect(played.seen[typedAt(played)]!.words, told).toBe(wholeOf(LONG));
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
    const clicked = clickedAt(played);
    expect(clicked, told).toBeGreaterThan(0);
    const due = played.seen.findIndex((seen, i) => i >= clicked && seen.at >= played.seen[clicked]!.at + latency);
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
    const played = await play({ line: FADES + text }, { ms: 5000, latency: 40, whole: wholeOf(text), ...options });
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

  test.each([
    ["a box that resizes", LONG],
    ["a box that keeps its size", SHORT],
  ])("beside %s the line shows, types and sounds together where the page was busy just before the line came", async (_, text) => {
    const { played, told } = await settles(text, { fault: { stall: 1200 } });
    const pictured = played.seen.findIndex(({ portraits }) => portraits.some(({ picture, shown }) => picture === "mia" && shown > 0));
    const typed = typedAt(played);
    const heard = heardAt(played, 40);
    expect(played.seen[changed(played)]!.at, told).toBeGreaterThan(lineAt(played, 40) - 17);
    expect(played.seen[changed(played)]!.at, told).toBeLessThan(lineAt(played, 40) + 600);
    expect(pictured - changed(played), told).toBeLessThanOrEqual(2);
    expect(played.seen[pictured]!.portraits.find(({ picture }) => picture === "mia")!.shown, told).toBeLessThan(0.3);
    expect(played.seen.findIndex(({ name }) => name === "MIA") - changed(played), told).toBeLessThanOrEqual(2);
    expect(typed - (text === LONG ? resizedAt(played) : changed(played)), told).toBeLessThanOrEqual(2);
    expect(played.seen[typed]!.at, told).toBeGreaterThan(heard - 28);
    expect(played.seen[typed - 1]!.at, told).toBeLessThan(heard + 28);
  }, 120_000);

  test("a line that comes more than a second after the last painted frame, while the page is hidden, is applied at once and gets its answer", async () => {
    await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      expect(await page.evaluate(() => (window as any).wordsProbe.answersWhileHidden(1200))).toBe(true);
    });
  }, 120_000);

  test("a refused answer starts the words with the line", async () => {
    await settles(SHORT, { fault: { refuse: true } });
  }, 120_000);
});

describe("in Chromium, a game that leaves or comes back while its words wait (I-3801)", () => {
  test("a line left while its words wait still types in the log, and not over the next line", async () => {
    const log = `layout log {
  stream.history {
    template.said #kind=dialogue { text }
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
