import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import ts from "typescript";
import { afterAll, beforeAll, expect, test } from "vitest";

interface Landing {
  measured: number;
  inThread: number;
  moved: { index: number; animated: boolean; start: number; before: number; after: number }[];
}

const motionScript = () => {
  const source = readFileSync(resolve("../spark-dom/src/classes/LayoutMotion.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return `var exports = {};\n${compiled}\nwindow.LayoutMotion = exports.default;`;
};

const CSS = `body { margin: 0; }
#root { position: relative; width: 640px; height: 480px; overflow: hidden; }
.thread { height: 240px; overflow-y: auto; }
.stream { display: flex; flex-direction: column; gap: 6px; }
.bubble { min-height: 50px; transition-property: opacity, layout; transition-duration: 0.38s; transition-timing-function: linear; }
.text span { display: inline-block; }
.mover { transition-property: layout; transition-duration: 0.38s; transition-timing-function: linear; }`;

interface Slide {
  measured: boolean;
  before: number;
  after: number;
  start: number;
}

const slide = async (setup: string, change: string): Promise<Slide> => {
  const page = await open();
  try {
    return await page.evaluate(
      ({ setup, change }) => {
        const w = window as any;
        const thread = document.querySelector<HTMLElement>(".thread")!;
        const stream = document.querySelector<HTMLElement>(".stream")!;
        for (let n = 1; n <= 40; n += 1) {
          stream.append(w.bubble(n));
        }
        thread.scrollTop = thread.scrollHeight;
        new Function("thread", "stream", setup)(thread, stream);
        const target = document.getElementById("target")!;
        const before = target.getBoundingClientRect().left;
        const motion = new w.LayoutMotion();
        const boxes: Map<HTMLElement, unknown> = motion.measure(document.getElementById("root"), () => true);
        new Function("target", change)(target);
        const after = target.getBoundingClientRect().left;
        motion.play(boxes);
        for (const animation of target.getAnimations()) {
          animation.pause();
          animation.currentTime = 0;
        }
        for (const callback of w.frames.splice(0)) {
          callback(performance.now());
        }
        return { measured: boxes.has(target), before, after, start: target.getBoundingClientRect().left };
      },
      { setup, change },
    );
  } finally {
    await page.close();
  }
};

let browser: Browser;
let script: string;

beforeAll(async () => {
  script = motionScript();
  browser = await chromium.launch();
}, 30_000);

afterAll(async () => {
  await browser?.close();
});

const open = async (): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent(
    `<!doctype html><html><head><style>${CSS}</style></head><body><div id="root"><div class="thread"><div class="stream"></div></div></div></body></html>`,
  );
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    const w = window as any;
    w.frames = [];
    window.requestAnimationFrame = (callback) => w.frames.push(callback);
    window.cancelAnimationFrame = () => {};
    w.bubble = (n: number) => {
      const el = document.createElement("div");
      el.className = "bubble";
      const text = document.createElement("div");
      text.className = "text";
      for (const ch of `message ${n}`.padEnd(16, ".")) {
        const span = document.createElement("span");
        span.textContent = ch;
        text.append(span);
      }
      el.append(text);
      return el;
    };
  });
  return page;
};

const land = async (count: number, css = ""): Promise<Landing> => {
  const page = await open();
  try {
    return await page.evaluate(({ count, css }) => {
      const w = window as any;
      const extra = document.createElement("style");
      extra.textContent = css;
      document.head.append(extra);
      const thread = document.querySelector<HTMLElement>(".thread")!;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      for (let n = 1; n < count; n += 1) {
        stream.append(w.bubble(n));
      }
      thread.scrollTop = thread.scrollHeight;
      const bubbles = Array.from(stream.children) as HTMLElement[];
      const watched = [bubbles.length - 1, bubbles.length - 4, 0];
      const before = watched.map((index) => bubbles[index]!.getBoundingClientRect().top);
      const motion = new w.LayoutMotion();
      const boxes: Map<HTMLElement, unknown> = motion.measure(document.getElementById("root"), () => true);
      stream.append(w.bubble(count));
      thread.scrollTop = thread.scrollHeight;
      const after = watched.map((index) => bubbles[index]!.getBoundingClientRect().top);
      motion.play(boxes);
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
      for (const callback of w.frames.splice(0)) {
        callback(performance.now());
      }
      const moved = watched.map((index, i) => ({
        index,
        animated: bubbles[index]!.getAnimations().length > 0,
        start: bubbles[index]!.getBoundingClientRect().top,
        before: before[i]!,
        after: after[i]!,
      }));
      return { measured: boxes.size, inThread: thread.querySelectorAll("*").length, moved };
    }, { count, css });
  } finally {
    await page.close();
  }
};

test("one landing measures the same number of elements at 100 and at 300 settled messages", async () => {
  const hundred = await land(100);
  const threeHundred = await land(300);
  expect(threeHundred.inThread, "the longer thread holds more elements").toBeGreaterThan(hundred.inThread * 2);
  expect(
    threeHundred.measured,
    `measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
  ).toBeLessThanOrEqual(hundred.measured + 2);
  expect(hundred.measured, "a landing measures the entries around the visible thread, not the whole thread").toBeLessThan(
    hundred.inThread / 2,
  );
}, 60_000);

test("bubbles that clip more content than their box still measure the same number of elements at 100 and at 300", async () => {
  const css = ".bubble { height: 50px; min-height: 0; overflow: hidden; } .text { height: 56px; }";
  const hundred = await land(100, css);
  const threeHundred = await land(300, css);
  expect(
    threeHundred.measured,
    `measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
  ).toBeLessThanOrEqual(hundred.measured + 2);
  expect(hundred.measured, "far clipped bubbles are skipped").toBeLessThan(hundred.inThread / 2);
}, 60_000);

test("bubbles that overflow sideways, or sit in a list that hides its overflow, still measure the same number of elements at 100 and at 300", async () => {
  for (const css of [".text { width: 800px; }", ".stream { overflow: hidden; }"]) {
    const hundred = await land(100, css);
    const threeHundred = await land(300, css);
    expect(
      threeHundred.measured,
      `${css}: measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
    ).toBeLessThanOrEqual(hundred.measured + 2);
    expect(hundred.measured, `${css}: far bubbles are skipped`).toBeLessThan(hundred.inThread / 2);
  }
}, 120_000);

test("elements the caller marks as timed only are passed by unless they name a layout transition", async () => {
  const page = await open();
  try {
    const result = await page.evaluate(() => {
      const w = window as any;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      stream.append(w.bubble(1));
      const spans = Array.from(stream.querySelectorAll("span")) as HTMLElement[];
      spans[0]!.classList.add("mover");
      const motion = new w.LayoutMotion();
      const boxes: Map<HTMLElement, unknown> = motion.measure(
        document.getElementById("root"),
        () => true,
        undefined,
        (el: HTMLElement) => el.tagName === "SPAN",
      );
      return {
        spans: spans.filter((span) => boxes.has(span)).length,
        timed: boxes.has(spans[0]!),
        bubble: boxes.has(stream.children[0] as HTMLElement),
      };
    });
    expect(result, "only the timed span and the bubble are measured").toEqual({ spans: 1, timed: true, bubble: true });
  } finally {
    await page.close();
  }
}, 60_000);

const expectSlides = (result: Slide) => {
  expect(result.measured, "the element is measured").toBe(true);
  expect(Math.abs(result.after - result.before), "the beat moves the element").toBeGreaterThan(50);
  expect(Math.abs(result.start - result.before), `it starts at ${result.start} against ${result.before}`).toBeLessThan(0.6);
};

test("a child that overflows a wrapper far above the visible thread down into view still slides", async () => {
  expectSlides(
    await slide(
      `const wrapper = stream.children[0];
       const child = document.createElement("div");
       child.id = "target";
       child.className = "mover";
       child.style.cssText = "position: relative; width: 80px; height: 20px; left: 0px;";
       wrapper.append(child);
       const view = thread.getBoundingClientRect().top + 20;
       child.style.top = (view - child.getBoundingClientRect().top) + "px";`,
      `target.style.left = "200px";`,
    ),
  );
}, 60_000);

test("a child that overflows a far wrapper clipping only the other axis down into view still slides", async () => {
  expectSlides(
    await slide(
      `const wrapper = stream.children[0];
       wrapper.style.overflowX = "clip";
       const child = document.createElement("div");
       child.id = "target";
       child.className = "mover";
       child.style.cssText = "position: relative; width: 80px; height: 20px; left: 0px;";
       wrapper.append(child);
       const view = thread.getBoundingClientRect().top + 20;
       child.style.top = (view - child.getBoundingClientRect().top) + "px";`,
      `target.style.left = "200px";`,
    ),
  );
}, 60_000);

test("a child already in view below a far wrapper that is scaled still slides", async () => {
  expectSlides(
    await slide(
      `const wrapper = stream.children[0];
       wrapper.style.transform = "scaleY(2)";
       wrapper.style.transformOrigin = "top";
       const child = document.createElement("div");
       child.id = "target";
       child.className = "mover";
       child.style.cssText = "position: relative; width: 80px; height: 20px; left: 0px;";
       wrapper.append(child);
       const view = thread.getBoundingClientRect().top + 20;
       child.style.top = (view - child.getBoundingClientRect().top) / 2 + "px";`,
      `target.style.left = "200px";`,
    ),
  );
}, 60_000);

test("a card parked far outside a stage that hides its overflow inside the visible thread still slides in", async () => {
  expectSlides(
    await slide(
      `const stage = document.createElement("div");
       stage.style.cssText = "position: relative; width: 300px; height: 60px; overflow: hidden;";
       const card = document.createElement("div");
       card.id = "target";
       card.className = "mover";
       card.style.cssText = "position: absolute; top: 5px; left: -2000px; width: 100px; height: 40px;";
       stage.append(card);
       stream.append(stage);
       thread.scrollTop = thread.scrollHeight;`,
      `target.style.left = "20px";`,
    ),
  );
}, 60_000);

test("an element parked far outside a box that hides its overflow still slides in when a beat brings it on stage", async () => {
  const page = await open();
  try {
    const result = await page.evaluate(() => {
      const w = window as any;
      const stage = document.createElement("div");
      stage.style.cssText = "position: relative; width: 300px; height: 200px; overflow: hidden;";
      const card = document.createElement("div");
      card.className = "bubble";
      card.style.cssText = "position: absolute; top: 20px; left: -2000px; width: 100px; height: 50px;";
      stage.append(card);
      document.getElementById("root")!.append(stage);
      const before = card.getBoundingClientRect().left;
      const motion = new w.LayoutMotion();
      const boxes: Map<HTMLElement, unknown> = motion.measure(document.getElementById("root"), () => true);
      card.style.left = "20px";
      const after = card.getBoundingClientRect().left;
      motion.play(boxes);
      for (const animation of card.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
      for (const callback of w.frames.splice(0)) {
        callback(performance.now());
      }
      return { measured: boxes.has(card), before, after, start: card.getBoundingClientRect().left };
    });
    expect(result.measured, "the parked card is measured").toBe(true);
    expect(result.after - result.before).toBeGreaterThan(1000);
    expect(Math.abs(result.start - result.before), `the card starts at ${result.start} against ${result.before}`).toBeLessThan(0.6);
  } finally {
    await page.close();
  }
}, 60_000);

test("visible entries that slide up when a message lands still play their layout motion from where they were", async () => {
  const { moved } = await land(300);
  for (const entry of moved.slice(0, 2)) {
    expect(entry.after, `entry ${entry.index} moves up`).toBeLessThan(entry.before - 1);
    expect(entry.animated, `entry ${entry.index} animates`).toBe(true);
    expect(Math.abs(entry.start - entry.before), `entry ${entry.index} starts at ${entry.start} against ${entry.before}`).toBeLessThan(0.6);
  }
  const far = moved[2]!;
  expect(far.animated, "the first entry, thousands of pixels above the visible thread, is not animated").toBe(false);
}, 60_000);
