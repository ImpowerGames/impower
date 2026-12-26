import { afterEach, describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

const OPEN_TEXTSTREAM = `define config.ui {
  layouts_initial = { "textstream" }
}
`;

const STORY = `${OPEN_TEXTSTREAM}
define character.MARA {
  name = "MARA"
}

scene start
  The train rattles on.
  MARA: Did you hear that?
  MARA: Something is /wrong/.
  The lights flicker.
end
`;

async function showBeats(h: DOMHarness, count: number) {
  h.jumpTo("start");
  for (let i = 0; i < count; i += 1) {
    const beat = h.nextBeat();
    expect(beat).toBeDefined();
    const coordinator = new Coordinator(h.game, beat!);
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
  }
}

function scroller(h: DOMHarness): HTMLElement {
  const el = h.overlay.querySelector<HTMLElement>(".layouttextstream .textstream");
  expect(el, h.overlay.innerHTML).not.toBeNull();
  return el!;
}

const domEvent = (el: HTMLElement, type: string) =>
  new (el.ownerDocument.defaultView as any).Event(type) as Event;

function fakeScroll(el: HTMLElement, clientHeight = 100) {
  let top = 0;
  const content = () => el.querySelector(".textstreamcolumn")?.children.length ?? 0;
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => clientHeight });
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 60 * content() });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, 60 * content() - clientHeight));
    },
  });
  const calls: ScrollToOptions[] = [];
  (el as any).scrollTo = (options: ScrollToOptions) => {
    calls.push(options);
    el.scrollTop = options.top ?? 0;
    el.dispatchEvent(domEvent(el, "scroll"));
  };
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the player renders the Interactive Fiction page (#1990)", () => {
  test("each beat is an entry in the column: italic narration, a named dialogue line, then the same speaker unnamed", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    await showBeats(h, 3);
    const column = scroller(h).querySelector(".textstreamcolumn")!;
    const entries = [...column.children].map((el) => ({
      class: el.className,
      name: el.querySelector(".textstreamname")?.textContent ?? null,
      text: el.querySelector(":scope > .text")?.textContent ?? "",
    }));
    expect(entries).toEqual([
      { class: "textstreamaction", name: null, text: "The train rattles on." },
      { class: "textstreamdialogue", name: "MARA", text: "Did you hear that?" },
      { class: "textstreamdialogue", name: null, text: "Something is wrong." },
    ]);
    const emphasised = [...column.children[2]!.querySelectorAll<HTMLElement>(".textletter")]
      .filter((letter) => letter.classList.contains("italic"))
      .map((letter) => letter.textContent)
      .join("");
    expect(emphasised).toBe("wrong");
  });

  test("the page follows the newest entry, stops while the reader is scrolled up, and resumes at the bottom", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    await showBeats(h, 1);
    const el = scroller(h);
    const calls = fakeScroll(el);
    h.jumpTo("start");
    h.nextBeat();
    for (const count of [2, 3]) {
      const coordinator = new Coordinator(h.game, h.nextBeat()!);
      coordinator.onUpdate({ deltaMS: 0 } as Clock);
      await flushMicrotasks(30);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(el.scrollTop).toBe(60 * count - 100);
    }
    expect(calls.at(-1)?.behavior).toBe("smooth");

    el.dispatchEvent(domEvent(el, "wheel"));
    el.scrollTop = 0;
    el.dispatchEvent(domEvent(el, "scroll"));
    const next = new Coordinator(h.game, h.nextBeat()!);
    next.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.scrollTop).toBe(0);

    el.dispatchEvent(domEvent(el, "wheel"));
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(domEvent(el, "scroll"));
    h.game.module.ui.page.record("more", false, (before) => ({
      keep: before.length,
      entries: [{ kind: "rule" }],
    }));
    h.game.module.ui.page.show(true);
    await flushMicrotasks(30);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.scrollTop).toBe(el.scrollHeight - 100);
  });

  test("it scrolls smoothly under prefers-reduced-motion (I-3248)", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    (window as any).matchMedia = (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
    });
    await showBeats(h, 1);
    const el = scroller(h);
    const calls = fakeScroll(el);
    const coordinator = new Coordinator(h.game, h.nextBeat()!);
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.behavior === "smooth")).toBe(true);
    delete (window as any).matchMedia;
  });
});

describe("a game restyles the page through its colour roles (#1990)", () => {
  test("redefining paper and ink changes the colours the page's root is drawn in", async () => {
    const stylesheet = async (source: string, scope = "#game") => {
      const h = createDOMHarness(source, 0, { reactive: true, autoOpenAll: false });
      await h.ready;
      await showBeats(h, 1);
      const root = scroller(h);
      const css = [...h.overlay.querySelectorAll("style")]
        .map((style) => style.textContent ?? "")
        .join("\n");
      const rule = (cls: string) =>
        css.slice(css.indexOf(`${scope} .${cls} {`), css.indexOf("}", css.indexOf(`${scope} .${cls} {`)));
      expect(root.classList.contains("paper")).toBe(true);
      expect(root.classList.contains("ink")).toBe(true);
      return { paper: rule("paper"), ink: rule("ink") };
    };
    const builtin = await stylesheet(STORY);
    expect(builtin.paper).toContain("--theme-color-neutral99");
    expect(builtin.ink).toContain("--theme-color-slate20");
    const restyled = await stylesheet(`${STORY}
define style.paper {
  background_color = "slate10"
}

define style.ink {
  text_color = "slate95"
}
`, "#game#game");
    expect(restyled.paper).toContain("--theme-color-slate10");
    expect(restyled.paper).not.toContain("--theme-color-neutral99");
    expect(restyled.ink).toContain("--theme-color-slate95");
  });
});

describe("the rendered page across a content redisplay (#1990)", () => {
  test("every earlier entry keeps its text after the editor redisplays the game", async () => {
    const source = `${OPEN_TEXTSTREAM}
scene start
  First.
  Second.
  Third.
end
`;
    const last = source.split("\n").findIndex((line) => line.includes("Third."));
    const h = createDOMHarness(source, last, {
      reactive: true,
      autoOpenAll: false,
      compose: true,
    });
    await h.ready;
    const shown = () =>
      [...h.overlay.querySelectorAll(".textstreamcolumn > div > .text")].map(
        (el) => el.textContent,
      );
    (h.game.context.system as any).previewing = 1;
    h.jumpTo("start");
    for (let i = 0; i < 3; i += 1) {
      new Coordinator(h.game, h.nextBeat()!);
      await flushMicrotasks(30);
    }
    await h.game.module.ui.endCompose({ sweep: true });
    await flushMicrotasks(40);
    expect(shown()).toEqual(["First.", "Second.", "Third."]);
    await h.game.redisplay((message) => h.router.receive(message));
    await h.game.module.ui.endCompose({ sweep: true });
    await flushMicrotasks(40);
    expect(shown()).toEqual(["First.", "Second.", "Third."]);
  });
});
