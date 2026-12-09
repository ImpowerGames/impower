import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import ts from "typescript";
import { afterAll, beforeAll, expect, test } from "vitest";

interface Landing {
  measured: number;
  measuredEntries: number;
  movingLast: number;
  boxReads: number;
  animations: number;
  inThread: number;
  moved: { index: number; start: number; before: number; after: number; seen: boolean }[];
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

const land = async (count: number, css = "", change = "", beat = ""): Promise<Landing> => {
  const page = await open();
  try {
    return await page.evaluate(({ count, css, change, beat }) => {
      const w = window as any;
      const extra = document.createElement("style");
      extra.textContent = css;
      document.head.append(extra);
      const thread = document.querySelector<HTMLElement>(".thread")!;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      for (let n = 1; n < count; n += 1) {
        stream.append(w.bubble(n));
      }
      const scroller = getComputedStyle(stream).overflowY === "auto" ? stream : thread;
      scroller.scrollTop = scroller.scrollHeight;
      const bubbles = Array.from(stream.children) as HTMLElement[];
      const watched = [bubbles.length - 1, bubbles.length - 4, Math.floor(bubbles.length / 2), 0];
      const before = watched.map((index) => bubbles[index]!.getBoundingClientRect().top);
      const motion = new w.LayoutMotion();
      const boxOf = motion.boxOf.bind(motion);
      let boxReads = 0;
      motion.boxOf = (...args: unknown[]) => {
        boxReads += 1;
        return boxOf(...args);
      };
      const changed = new Set<Element>(change ? [bubbles[Number(change)]!] : []);
      const boxes: Map<HTMLElement, unknown> = motion.measure(document.getElementById("root"), () => true, undefined, { changed });
      if (change) {
        bubbles[Number(change)]!.style.minHeight = "90px";
      }
      if (beat) {
        new Function("thread", "stream", "bubble", beat)(thread, stream, w.bubble(count));
      } else {
        stream.append(w.bubble(count));
        scroller.scrollTop = scroller.scrollHeight;
      }
      const after = watched.map((index) => bubbles[index]!.getBoundingClientRect().top);
      motion.play(boxes);
      const animations = document.getAnimations().filter((animation) => !(animation instanceof CSSTransition)).length;
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
      for (const callback of w.frames.splice(0)) {
        callback(performance.now());
      }
      const moved = watched.map((index, i) => ({
        index,
        start: bubbles[index]!.getBoundingClientRect().top,
        seen: (() => {
          const view = scroller.getBoundingClientRect();
          const top = Math.min(before[i]!, after[i]!);
          const bottom = Math.max(before[i]!, after[i]!) + bubbles[index]!.getBoundingClientRect().height;
          return bottom >= view.top && top <= view.bottom;
        })(),
        before: before[i]!,
        after: after[i]!,
      }));
      return { measured: boxes.size, measuredEntries: bubbles.filter((bubble) => boxes.has(bubble)).length, movingLast: motion.moving(bubbles[bubbles.length - 1]).length, boxReads, animations, inThread: thread.querySelectorAll("*").length, moved };
    }, { count, css, change, beat });
  } finally {
    await page.close();
  }
};

test("one landing measures the same number of elements at 100 and at 300 settled messages, whose order is unchanged", async () => {
  const hundred = await land(100);
  const threeHundred = await land(300);
  expect(threeHundred.inThread, "the longer thread holds more elements").toBeGreaterThan(hundred.inThread * 2);
  expect(
    threeHundred.measured,
    `measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
  ).toBeLessThanOrEqual(hundred.measured + 2);
  expect(hundred.measured, "a landing measures one reference entry of the thread, not the whole thread").toBeLessThan(10);
}, 60_000);

test("bubbles that clip more content than their box still measure the same number of elements at 100 and at 300", async () => {
  const css = ".bubble { height: 50px; min-height: 0; overflow: hidden; } .text { height: 56px; }";
  const hundred = await land(100, css);
  const threeHundred = await land(300, css);
  expect(
    threeHundred.measured,
    `measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
  ).toBeLessThanOrEqual(hundred.measured + 2);
  expect(hundred.measured, "unchanged clipped bubbles are skipped").toBeLessThan(10);
}, 60_000);

test("bubbles that overflow sideways still measure the same number of elements at 100 and at 300", async () => {
  for (const css of [".text { width: 800px; }"]) {
    const hundred = await land(100, css);
    const threeHundred = await land(300, css);
    expect(
      threeHundred.measured,
      `${css}: measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
    ).toBeLessThanOrEqual(hundred.measured + 2);
    expect(hundred.measured, `${css}: unchanged bubbles are skipped`).toBeLessThan(10);
  }
}, 120_000);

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

const expectStartWhereTheyWere = (moved: Landing["moved"]) => {
  for (const entry of moved) {
    expect(entry.after, `entry ${entry.index} moves up`).toBeLessThan(entry.before - 1);
    expect(Math.abs(entry.start - entry.before), `entry ${entry.index} starts at ${entry.start} against ${entry.before}`).toBeLessThan(0.6);
  }
};

test("every entry that slides up when a message lands starts from where it was, the first one thousands of pixels above the view included", async () => {
  expectStartWhereTheyWere((await land(300)).moved);
}, 60_000);

test("a beat that changes an entry in the middle of the thread measures every entry, and every entry starts from where it was", async () => {
  const landing = await land(300, "", "150");
  expect(landing.measuredEntries, "every entry is measured").toBe(299);
  expectStartWhereTheyWere(landing.moved);
}, 60_000);

const expectSeenStartWhereTheyWere = (landing: Landing) => {
  const seen = landing.moved.filter((entry) => entry.seen);
  expect(seen.map((entry) => entry.index), "the last entries can be seen during the slide").toEqual(
    landing.moved.slice(0, 2).map((entry) => entry.index),
  );
  expectStartWhereTheyWere(seen);
};

for (const [name, css] of [
  ["a list that hides its overflow", ".stream { overflow: hidden; }"],
  ["a list that is its own scroller", ".thread { height: auto; overflow: visible; } .stream { height: 240px; overflow-y: auto; }"],
]) {
  test(`${name} measures the same number of elements at 100 and at 300, and every entry that can be seen during the slide starts from where it was`, async () => {
    const hundred = await land(100, css);
    const threeHundred = await land(300, css);
    expect(
      threeHundred.measured,
      `measured ${threeHundred.measured} elements at 300 against ${hundred.measured} at 100`,
    ).toBeLessThanOrEqual(hundred.measured + 2);
    expect(hundred.measured, "unchanged bubbles are skipped").toBeLessThan(10);
    expect(threeHundred.boxReads, `box reads: ${threeHundred.boxReads} at 300 against ${hundred.boxReads} at 100`).toBeLessThanOrEqual(hundred.boxReads + 2);
    expect(threeHundred.boxReads, "only the entries that can be seen are read").toBeLessThan(40);
    expect(threeHundred.animations, "only the entries that can be seen slide").toBeLessThan(15);
    expectSeenStartWhereTheyWere(threeHundred);
  }, 120_000);
}

const expectSeenWhereTheyWere = (landing: Landing) => {
  const seen = landing.moved.filter((entry) => entry.seen);
  expect(seen.length, "some watched entry can be seen during the beat").toBeGreaterThan(0);
  expect(
    seen.some((entry) => Math.abs(entry.after - entry.before) > 1),
    "some watched entry that can be seen moves",
  ).toBe(true);
  for (const entry of seen) {
    expect(Math.abs(entry.start - entry.before), `entry ${entry.index} starts at ${entry.start} against ${entry.before}`).toBeLessThan(0.6);
  }
};

test("an unchanged entry carried by the list's group motion reports itself moving", async () => {
  expect((await land(300)).movingLast).toBeGreaterThan(0);
}, 60_000);

test("a list that wraps its entries onto rows measures every entry, and every entry that can be seen starts from where it was", async () => {
  const landing = await land(300, ".stream { flex-direction: row; flex-wrap: wrap; } .bubble { width: 150px; }");
  expect(landing.measuredEntries, "every entry is measured").toBe(299);
  for (const entry of landing.moved.filter((moved) => moved.seen)) {
    expect(Math.abs(entry.start - entry.before), `entry ${entry.index} starts at ${entry.start} against ${entry.before}`).toBeLessThan(0.6);
  }
}, 60_000);

test("a scroller laid out in reverse slides the entries that can be seen from where they were", async () => {
  const landing = await land(
    300,
    ".thread { height: auto; overflow: visible; } .stream { flex-direction: column-reverse; height: 240px; overflow-y: auto; }",
    "",
    "stream.prepend(bubble); stream.scrollTop = 0;",
  );
  expect(landing.measured, "unchanged bubbles are skipped").toBeLessThan(10);
  expect(landing.boxReads, "only the entries that can be seen are read").toBeLessThan(40);
  expect(landing.animations, "only the entries that can be seen slide").toBeLessThan(15);
  expectSeenWhereTheyWere(landing);
}, 60_000);

test("a list whose width changes in the beat still slides the entries that can be seen from where they were", async () => {
  const landing = await land(300, "", "", "stream.append(bubble); thread.style.paddingRight = '120px'; thread.scrollTop = thread.scrollHeight;");
  expect(landing.measured, "unchanged bubbles are skipped").toBeLessThan(10);
  expectSeenWhereTheyWere(landing);
}, 60_000);

test("a beat that changes the list drops the layout timings recorded for its entries", async () => {
  const page = await open();
  try {
    const animated = await page.evaluate(() => {
      const w = window as any;
      const extra = document.createElement("style");
      extra.textContent = ".stream.still .bubble { transition-property: opacity; }";
      document.head.append(extra);
      const thread = document.querySelector<HTMLElement>(".thread")!;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      for (let n = 1; n < 40; n += 1) {
        stream.append(w.bubble(n));
      }
      thread.scrollTop = thread.scrollHeight;
      const root = document.getElementById("root")!;
      const motion = new w.LayoutMotion();
      const beat = (changed: Element[], apply: () => void) => {
        const boxes = motion.measure(root, () => true, undefined, { changed: new Set(changed) });
        apply();
        motion.play(boxes);
        const count = document.getAnimations().filter((a) => !(a instanceof CSSTransition)).length;
        motion.settle();
        return count;
      };
      const first = beat([], () => {
        thread.scrollTop -= 60;
      });
      beat([stream], () => stream.classList.add("still"));
      const third = beat([], () => {
        thread.scrollTop -= 60;
      });
      return { first, third };
    });
    expect(animated.first, "the bubbles slide while they name a layout transition").toBeGreaterThan(0);
    expect(animated.third, "no bubble slides once the list's class takes their layout transition away").toBe(0);
  } finally {
    await page.close();
  }
}, 60_000);

test("a row of entries whose length changes in the beat slides an entry into view from where it was", async () => {
  const page = await open();
  try {
    const result = await page.evaluate(() => {
      const w = window as any;
      const extra = document.createElement("style");
      extra.textContent =
        ".rail { width: 240px; overflow-x: auto; } .row { display: inline-flex; } .item { flex: 0 0 60px; height: 40px; transition-property: layout; transition-duration: 0.38s; transition-timing-function: linear; }";
      document.head.append(extra);
      const rail = document.createElement("div");
      rail.className = "rail";
      const row = document.createElement("div");
      row.className = "row";
      for (let n = 0; n < 20; n += 1) {
        const item = document.createElement("div");
        item.className = "item";
        row.append(item);
      }
      rail.append(row);
      document.getElementById("root")!.replaceChildren(rail);
      rail.scrollLeft = rail.scrollWidth;
      const items = Array.from(row.children) as HTMLElement[];
      const entering = items[14]!;
      const before = entering.getBoundingClientRect().left;
      const motion = new w.LayoutMotion();
      const boxes = motion.measure(document.getElementById("root"), () => true, undefined, { changed: new Set([items[18], items[19]]) });
      items[18]!.remove();
      items[19]!.remove();
      rail.scrollLeft = rail.scrollWidth;
      const after = entering.getBoundingClientRect().left;
      motion.play(boxes);
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
      for (const callback of w.frames.splice(0)) {
        callback(performance.now());
      }
      const view = rail.getBoundingClientRect();
      return { before, after, start: entering.getBoundingClientRect().left, viewLeft: view.left };
    });
    expect(result.before + 60, "item 14 starts clear of the view's left edge").toBeLessThan(result.viewLeft);
    expect(result.after, "the beat brings item 14 into view").toBeGreaterThanOrEqual(result.viewLeft);
    expect(Math.abs(result.start - result.before), `item 14 starts at ${result.start} against ${result.before}`).toBeLessThan(0.6);
  } finally {
    await page.close();
  }
}, 60_000);

test("an entry pushed sideways out of a clipping list's view does not stop the entries after it from sliding", async () => {
  const page = await open();
  try {
    const moved = await page.evaluate(() => {
      const w = window as any;
      const extra = document.createElement("style");
      extra.textContent = ".stream { overflow-x: hidden; }";
      document.head.append(extra);
      const thread = document.querySelector<HTMLElement>(".thread")!;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      for (let n = 1; n <= 40; n += 1) {
        stream.append(w.bubble(n));
      }
      const bubbles = Array.from(stream.children) as HTMLElement[];
      Object.assign(bubbles[38]!.style, { alignSelf: "flex-start", width: "200px", marginLeft: "700px", whiteSpace: "nowrap" });
      thread.scrollTop = thread.scrollHeight;
      const watched = [37, 39];
      const before = watched.map((index) => bubbles[index]!.getBoundingClientRect().top);
      const motion = new w.LayoutMotion();
      const boxes = motion.measure(document.getElementById("root"), () => true, undefined, { changed: new Set() });
      stream.append(w.bubble(41));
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
      return watched.map((index, i) => ({ index, before: before[i]!, after: after[i]!, start: bubbles[index]!.getBoundingClientRect().top }));
    });
    for (const entry of moved) {
      expect(entry.after, `entry ${entry.index} moves up`).toBeLessThan(entry.before - 1);
      expect(Math.abs(entry.start - entry.before), `entry ${entry.index} starts at ${entry.start} against ${entry.before}`).toBeLessThan(0.6);
    }
  } finally {
    await page.close();
  }
}, 60_000);

test("a long list measured as the root slides an entry the beat brings into view from where it was", async () => {
  const page = await open();
  try {
    const result = await page.evaluate(() => {
      const w = window as any;
      const thread = document.querySelector<HTMLElement>(".thread")!;
      const stream = document.querySelector<HTMLElement>(".stream")!;
      for (let n = 1; n <= 40; n += 1) {
        stream.append(w.bubble(n));
      }
      const bubbles = Array.from(stream.children) as HTMLElement[];
      thread.scrollTop = thread.scrollHeight;
      const entering = bubbles[34]!;
      const before = entering.getBoundingClientRect().top;
      const motion = new w.LayoutMotion();
      const boxes = motion.measure(stream, () => true, undefined, { changed: new Set([bubbles[38], bubbles[39]]) });
      bubbles[38]!.remove();
      bubbles[39]!.remove();
      thread.scrollTop = thread.scrollHeight;
      const after = entering.getBoundingClientRect().top;
      motion.play(boxes);
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
      for (const callback of w.frames.splice(0)) {
        callback(performance.now());
      }
      return { before, after, start: entering.getBoundingClientRect().top, viewTop: thread.getBoundingClientRect().top };
    });
    expect(result.before + 50, "entry 34 starts above the view").toBeLessThan(result.viewTop);
    expect(result.after, "the beat brings entry 34 into view").toBeGreaterThanOrEqual(result.viewTop);
    expect(Math.abs(result.start - result.before), `entry 34 starts at ${result.start} against ${result.before}`).toBeLessThan(0.6);
  } finally {
    await page.close();
  }
}, 60_000);
