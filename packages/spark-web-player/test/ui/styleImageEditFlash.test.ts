import { expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { cascadeStyleImages } from "./styleImageBridge";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#e0a000"/></g>
</svg>`;
const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const source = (text: string, clear = false) => `define character.hero {
  name = "HERO"
}

layout tile {
  box${clear ? " #clear" : ""} {
    image
  }
}

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}

scene start
  [[open tile]]

  HERO:
    ${text}
end
`;

const LINE = source("DIALOGUE")
  .split("\n")
  .findIndex((l) => l.includes("DIALOGUE"));

const box = (h: DOMHarness) => h.overlay.querySelector(".box") as HTMLElement;
const shown = (h: DOMHarness) => {
  const el = box(h);
  return el.style.display === "none" ? 0 : el.querySelectorAll(".image > .instance img.object").length;
};

async function previewed(text: string, clear: boolean, styled: () => string) {
  const h = createDOMHarness(source(text, clear), 0, { files: FILES, autoOpenAll: false, reactive: true });
  await h.ready;
  cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? styled() : ""));
  const frames: FrameRequestCallback[] = [];
  h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
  const tick = async () => {
    for (const f of frames.splice(0)) f(0);
    await flushMicrotasks(25);
  };
  await h.edit(source(text, clear), LINE);
  await flushMicrotasks(40);
  await tick();
  await tick();
  return { h, tick };
}

for (const clear of [false, true]) {
  test(`an edit keeps the style-drawn box picture shown on every step${clear ? " with #clear" : ""}`, async () => {
    const { h, tick } = await previewed("Before.", clear, () => '"ui_box"');
    expect(shown(h)).toBe(1);

    const seen: number[] = [];
    const observer = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => seen.push(shown(h)));
    observer.observe(box(h), { childList: true, subtree: true, attributes: true });
    await h.edit(source("After the edit.", clear), LINE);
    seen.push(shown(h));
    await tick();
    seen.push(shown(h));
    await tick();
    seen.push(shown(h));
    expect(seen).toEqual(seen.map(() => 1));
  });
}

async function playLines(lines: string, files: Record<string, unknown>[], onBeat: (h: DOMHarness, text: string) => void) {
  const h = createDOMHarness(lines, 0, { files, autoOpenAll: true, reactive: true });
  cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
  const frames: FrameRequestCallback[] = [];
  h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
  await h.ready;
  (h.ui as unknown as { watchStyleImages(): void }).watchStyleImages();
  const tick = async () => {
    for (const f of frames.splice(0)) f(0);
    await flushMicrotasks(25);
  };
  h.jumpTo("start");
  for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
    const coordinator = new Coordinator(h.game, beat);
    for (let i = 0; i < 10; i += 1) {
      coordinator.onUpdate({ deltaMS: 0 } as Clock);
      await flushMicrotasks(40);
    }
    await tick();
    await tick();
    onBeat(
      h,
      Object.values(beat.text ?? {})
        .flat()
        .map((event: { text?: string }) => event.text ?? "")
        .join(""),
    );
  }
}

test("in play, a style-drawn #clear box keeps its picture across advanced lines", async () => {
  const lines = source("First line.", true).replace(
    "  [[open tile]]\n\n  HERO:\n    First line.\n",
    "  HERO: First line.\n  HERO: Second line.\n  HERO: Third line.\n",
  );
  const seen: number[] = [];
  const texts: string[] = [];
  let observer: MutationObserver | undefined;
  let picture: Element | null = null;
  await playLines(lines, FILES, (h, text) => {
    if (!observer && box(h)) {
      expect(shown(h)).toBe(1);
      picture = box(h).querySelector(".image img.object");
      observer = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => seen.push(shown(h)));
      observer!.observe(box(h), { childList: true, subtree: true, attributes: true });
    }
    texts.push(text);
    if (observer) {
      seen.push(shown(h));
      expect(box(h).querySelector(".image img.object")).toBe(picture);
    }
  });
  expect(texts.join("|")).toMatch(/Second line\..*Third line\./);
  expect(seen).toEqual(seen.map(() => 1));
});

test("in play, a #clear box's line picture is emptied on the next line and its style picture comes back", async () => {
  const lines = source("First line.", true).replace(
    "  [[open tile]]\n\n  HERO:\n    First line.\n",
    "  HERO: First line.\n  [[show box portrait]]\n  HERO: Second line.\n  HERO: Third line.\n",
  );
  const observed: string[] = [];
  await playLines(lines, [...FILES, PORTRAIT_FILE], (h, text) => {
    const line = /(First|Second|Third) line\./.exec(text)?.[0];
    if (line) {
      observed.push(`${line}=${pictures(h).join(",")}`);
    }
  });
  expect(observed).toEqual(["First line.=ui_box", "Second line.=portrait", "Third line.=ui_box"]);
});

test("an edit clears a box picture the style no longer draws", async () => {
  let styled = '"ui_box"';
  const { h, tick } = await previewed("Before.", false, () => styled);
  expect(shown(h)).toBe(1);

  styled = "";
  await h.edit(source("After the edit."), LINE);
  await tick();
  await tick();
  expect(box(h).querySelectorAll(".image > .instance img.object").length).toBe(0);
});

const PORTRAIT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<circle cx="50" cy="50" r="40" fill="#0066cc"/>
</svg>`;
const PORTRAIT_FILE = { uri: "inmemory:///portrait.svg", type: "image", name: "portrait", ext: "svg", data: PORTRAIT };

const JUMPS = `define character.hero {
  name = "HERO"
}

layout tile {
  box {
    image
  }
}

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}

scene start
  [[open tile]]

  HERO:
    Line one with the style picture.

  [[show box portrait]]

  HERO:
    Line two with the portrait.

  HERO:
    Line three still with the portrait.
end
`;

const lineOf = (needle: string) => JUMPS.split("\n").findIndex((l) => l.includes(needle));

const pictures = (h: DOMHarness): string[] => {
  const el = box(h);
  if (!el || el.style.display === "none") {
    return [];
  }
  return [...el.querySelectorAll(".image > .instance")]
    .filter((instance) => instance.querySelector("img.object") != null)
    .map((instance) => instance.getAttribute("image") ?? "");
};

const AFTER_LINE_PICTURE = (third: string, fourth: string) => `define character.hero {
  name = "HERO"
}

layout tile {
  box #clear {
    image
  }
}

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}

scene start
  [[open tile]]

  HERO:
    Line one.

  [[show box portrait]]

  HERO:
    Line two with the portrait.

  HERO:
    ${third}

  HERO:
    ${fourth}
end
`;

for (const [edited, before, after, needle] of [
  ["the line after the clear", ["Line three.", "Line four before."], ["Line three.", "Line four after."], "Line four before."],
  ["the clearing line", ["Line three before.", "Line four."], ["Line three after.", "Line four."], "Line three before."],
] as const) {
  test(`an edit of ${edited} keeps the #clear box's style picture after a line picture`, async () => {
    const initial = AFTER_LINE_PICTURE(before[0], before[1]);
    const line = initial.split("\n").findIndex((l) => l.includes(needle));
    const h = createDOMHarness(initial, 0, { files: [...FILES, PORTRAIT_FILE], autoOpenAll: false, reactive: true });
    await h.ready;
    cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
    const frames: FrameRequestCallback[] = [];
    h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
    const tick = async () => {
      for (const f of frames.splice(0)) f(0);
      await flushMicrotasks(25);
    };
    await h.edit(initial, line);
    await flushMicrotasks(40);
    await tick();
    await tick();
    expect(pictures(h)).toEqual(["ui_box"]);

    const seen: number[] = [];
    const observer = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => seen.push(shown(h)));
    observer.observe(box(h), { childList: true, subtree: true, attributes: true });
    await h.edit(AFTER_LINE_PICTURE(after[0], after[1]), line);
    seen.push(shown(h));
    await tick();
    seen.push(shown(h));
    await tick();
    seen.push(shown(h));
    expect(seen.map((count) => count > 0)).toEqual(seen.map(() => true));
    expect(pictures(h)).toEqual(["ui_box"]);
  });
}

for (const [from, to, expected] of [
  ["Line one", "Line three", "portrait"],
  ["Line three", "Line one", "ui_box"],
] as const) {
  test(`a preview moved from ${from.toLowerCase()} to ${to.toLowerCase()} shows the ${expected} on the box`, async () => {
    const h = createDOMHarness(JUMPS, 0, {
      files: [...FILES, PORTRAIT_FILE],
      autoOpenAll: false,
      reactive: true,
    });
    await h.ready;
    cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
    const frames: FrameRequestCallback[] = [];
    h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
    const tick = async () => {
      for (const f of frames.splice(0)) f(0);
      await flushMicrotasks(25);
    };
    await h.edit(JUMPS, lineOf(from));
    await flushMicrotasks(40);
    await tick();
    await tick();
    expect(pictures(h)).toEqual([expected === "portrait" ? "ui_box" : "portrait"]);

    await h.edit(JUMPS, lineOf(to));
    await flushMicrotasks(40);
    await tick();
    await tick();
    expect(pictures(h)).toEqual([expected]);
  });
}

const PARTIAL_AFTER_LINE_PICTURE = (fourth: string) =>
  AFTER_LINE_PICTURE("Line three.", fourth).replace("  box #clear {\n    image\n  }\n", "  box #clear {\n    image\n  }\n  box {\n    image\n  }\n");

const picturesOn = (el: HTMLElement): string[] =>
  el.style.display === "none"
    ? []
    : [...el.querySelectorAll(".image > .instance")]
        .filter((instance) => instance.querySelector("img.object") != null)
        .map((instance) => instance.getAttribute("image") ?? "");

for (const visitFirst of [false, true]) {
  test(`a partially marked #clear box shows its style picture after a line picture, on preview and on edit${visitFirst ? " after line one was shown" : ""}`, async () => {
    const initial = PARTIAL_AFTER_LINE_PICTURE("Line four before.");
    expect(initial).toContain("  box {\n    image\n  }\n");
    const lineOf = (needle: string) => initial.split("\n").findIndex((l) => l.includes(needle));
    const h = createDOMHarness(initial, 0, { files: [...FILES, PORTRAIT_FILE], autoOpenAll: false, reactive: true });
    await h.ready;
    cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
    const frames: FrameRequestCallback[] = [];
    h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
    const tick = async () => {
      for (const f of frames.splice(0)) f(0);
      await flushMicrotasks(25);
    };
    const show = async (text: string, line: number) => {
      await h.edit(text, line);
      await flushMicrotasks(40);
      await tick();
      await tick();
    };
    if (visitFirst) {
      await show(initial, lineOf("Line one."));
    }
    await show(initial, lineOf("Line four before."));
    const [cleared, kept] = [...h.overlay.querySelectorAll(".box")] as HTMLElement[];
    expect({ cleared: picturesOn(cleared!), kept: picturesOn(kept!) }).toEqual({ cleared: ["ui_box"], kept: ["portrait"] });

    const seen: number[] = [];
    const count = () => picturesOn(cleared!).length;
    const observer = new (h.overlay.ownerDocument.defaultView as any).MutationObserver(() => seen.push(count()));
    observer.observe(cleared!, { childList: true, subtree: true, attributes: true });
    await h.edit(PARTIAL_AFTER_LINE_PICTURE("Line four after."), lineOf("Line four before."));
    seen.push(count());
    await tick();
    seen.push(count());
    await tick();
    seen.push(count());
    expect(seen.map((n) => n > 0)).toEqual(seen.map(() => true));
    expect(picturesOn(cleared!)).toEqual(["ui_box"]);
  });
}

const HIDDEN = (lines: string) => `define character.hero {
  name = "HERO"
}

layout tile {
  box {
    image
  }
}

define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}

scene start
  [[open tile]]
${lines}end
`;

const HIDE_DIRECT = (third: string) =>
  HIDDEN(`
  HERO:
    Line one.

  [[hide box]]

  HERO:
    Line two.

  HERO:
    ${third}
`);

const HIDE_AFTER_SHOW = HIDDEN(`
  HERO:
    Line one.

  [[show box portrait]]

  HERO:
    Line two.

  [[hide box]]

  HERO:
    Line three.

  HERO:
    Line four.
`);

async function previewing(text: string) {
  const h = createDOMHarness(text, 0, { files: [...FILES, PORTRAIT_FILE], autoOpenAll: false, reactive: true });
  await h.ready;
  cascadeStyleImages(h.overlay, (el) => (el.classList.contains("box") ? '"ui_box"' : ""));
  const frames: FrameRequestCallback[] = [];
  h.overlay.ownerDocument.defaultView!.requestAnimationFrame = (f: FrameRequestCallback) => frames.push(f);
  const tick = async () => {
    for (const f of frames.splice(0)) f(0);
    await flushMicrotasks(25);
  };
  const show = async (source: string, needle: string) => {
    await h.edit(source, source.split("\n").findIndex((l) => l.includes(needle)));
    await flushMicrotasks(40);
    await tick();
    await tick();
  };
  return { h, show, tick };
}

test("a box the script hides stays hidden on a preview of a later line", async () => {
  const text = HIDE_DIRECT("Line three.");
  const { h, show } = await previewing(text);
  await show(text, "Line three.");
  expect(pictures(h)).toEqual([]);
});

test("a box the script hides stays hidden when the preview moves to a later line and that line is edited", async () => {
  const text = HIDE_DIRECT("Line three before.");
  const { h, show } = await previewing(text);
  await show(text, "Line one.");
  expect(pictures(h)).toEqual(["ui_box"]);
  await show(text, "Line three before.");
  expect(pictures(h)).toEqual([]);
  await show(HIDE_DIRECT("Line three after."), "Line three after.");
  expect(pictures(h)).toEqual([]);
});

test("a box the script hides after showing a line picture stays hidden on a preview of a later line", async () => {
  const { h, show } = await previewing(HIDE_AFTER_SHOW);
  await show(HIDE_AFTER_SHOW, "Line four.");
  expect(pictures(h)).toEqual([]);
});

const STYLED_BOX = `define style.box {
  position = "absolute"
  top = 0
  left = 0
  width = "240px"
  height = "240px"
  image = "ui_box"
}
`;

test("boxes of a layout opened after a line picture was shown while it was closed show their style pictures", async () => {
  const text = `define character.hero {
  name = "HERO"
}

layout tile {
  box #clear {
    image
  }
  box {
    image
  }
}

${STYLED_BOX}
scene start
  [[show box portrait]]

  HERO:
    Line one.

  HERO:
    Line two.

  [[open tile]]

  HERO:
    Line three.
end
`;
  const { h, show } = await previewing(text);
  await show(text, "Line three.");
  const [cleared, kept] = [...h.overlay.querySelectorAll(".box")] as HTMLElement[];
  expect({ cleared: picturesOn(cleared!), kept: picturesOn(kept!) }).toEqual({ cleared: ["ui_box"], kept: ["ui_box"] });
});

const PARTIAL_EXTENDED = (tail: string) => `define character.hero {
  name = "HERO"
}

replace layout main {
  box #clear {
    image
  }
  box {
    image
  }
  content #kind=dialogue #clear {
    text
  }
}

${STYLED_BOX}
scene start
  [[show box portrait]]

  HERO:
    Line one.

  HERO: Line two .. >
  .. ${tail}
end
`;

test("an edit of an extended beat keeps a partially marked #clear box's style picture on every frame after its line picture was cleared", async () => {
  const initial = PARTIAL_EXTENDED("and more before.");
  const line = initial.split("\n").findIndex((l) => l.includes("and more before."));
  const { h, show, tick } = await previewing(initial);
  await show(initial, "and more before.");
  const [cleared, kept] = [...h.overlay.querySelectorAll(".box")] as HTMLElement[];
  expect({ cleared: picturesOn(cleared!), kept: picturesOn(kept!) }).toEqual({ cleared: ["ui_box"], kept: ["portrait"] });

  await h.edit(PARTIAL_EXTENDED("and more after."), line);
  const frames = [picturesOn(cleared!)];
  await tick();
  frames.push(picturesOn(cleared!));
  await tick();
  frames.push(picturesOn(cleared!));
  expect(frames).toEqual([["ui_box"], ["ui_box"], ["ui_box"]]);
  expect(picturesOn(kept!)).toEqual(["portrait"]);
});

test("the line after a previewed extended beat still empties a #clear box's line picture", async () => {
  const text = `define character.hero {
  name = "HERO"
}

replace layout main {
  box #clear {
    image
  }
  content #kind=dialogue #clear {
    text
  }
}

${STYLED_BOX}
scene start
  HERO:
    Line one.

  [[show box portrait]]

  HERO: Hold .. >
  .. on tight.

  HERO:
    Line after.
end
`;
  const { h, show, tick } = await previewing(text);
  await show(text, "Line one.");
  expect(pictures(h)).toEqual(["ui_box"]);
  await show(text, ".. on tight.");
  expect(pictures(h)).toEqual(["portrait"]);
  const beat = h.nextBeat();
  expect(beat).toBeDefined();
  const coordinator = new Coordinator(h.game, beat!);
  for (let i = 0; i < 10; i += 1) {
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(40);
  }
  await tick();
  await tick();
  expect(pictures(h)).toEqual(["ui_box"]);
});
