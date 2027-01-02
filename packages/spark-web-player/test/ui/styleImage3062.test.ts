import { describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { cascadeStyleImages, captureStyleImageReports } from "./styleImageBridge";
import { underMarks } from "./harness/rootMarks";
import { wordWaits } from "./harness/wordWaits";
import type { StyleImageParams } from "../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z" fill="#000"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define character.HERO {
  name = "HERO"
}

replace layout main {
  box { image }
  tray { image }
  label #image=ui_box:shape.action { image }
  plain { image }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
  (@hovered) { image = "ui_box:header.on" }
}

override style.main {
  (>> tray) {
    image = "ui_box:header.on"
  }
  (>> plain) {
    (@hovered) { image = "ui_box" }
  }
}

scene start
  HERO:
    Hello.
end
`;

const cascaded = (el: Element): string => {
  const inline = (el as HTMLElement).style?.getPropertyValue("--image");
  if (inline) {
    return inline;
  }
  if (el.classList.contains("box")) {
    if (el.matches(":hover")) {
      return '"ui_box:header.on"';
    }
    return el.closest('[data-showing~="action"]') ? '"ui_box:shape.action"' : '"ui_box"';
  }
  return el.classList.contains("tray") ? '"ui_box:header.on"' : "";
};

async function open() {
  const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false });
  await h.ready;
  await flushMicrotasks(10);
  cascadeStyleImages(h.overlay, cascaded);
  const reports = captureStyleImageReports(h.ui);
  return { h, reports };
}

const element = (h: DOMHarness, name: string): HTMLElement => {
  const found = h.overlay.querySelector(`.${name}`) as HTMLElement | null;
  if (!found) {
    throw new Error(`no ${name} in the player`);
  }
  return found;
};

const read = async (h: DOMHarness) => {
  (h.ui as any).readStyleImages?.();
  await flushMicrotasks(10);
};

const named = (h: DOMHarness, reports: StyleImageParams[]) =>
  reports.map((report) => [h.ui.getElement(report.element)?.classList[0], report.image]);

describe("the player reports a style's `image` (#3062)", () => {
  test("the stylesheet carries the value as `--image`, under each condition that sets it", async () => {
    const { h } = await open();
    const css = [...h.overlay.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");
    const box = css.slice(css.indexOf(" .box {"));
    expect(box).toContain('--image: "ui_box";');
    expect(box).toContain(`${underMarks('[data-showing~="action"]')} {\n    --image: "ui_box:shape.action";`);
    expect(box).toContain('&:hover {\n    --image: "ui_box:header.on";');
    expect(element(h, "label").style.getPropertyValue("--image")).toBe('"ui_box:shape.action"');
  });

  test("an element in a page that waits to come in reports its value once the page is in (I-4917)", async () => {
    const { h, reports } = await open();
    const box = element(h, "box");
    box.setAttribute("data-swap-state", "waiting");
    h.overlay.setAttribute("data-showing", "action");
    await read(h);
    expect(named(h, reports).map(([name]) => name)).not.toContain("box");
    box.removeAttribute("data-swap-state");
    h.overlay.removeAttribute("data-showing");
    await read(h);
    await read(h);
    expect(named(h, reports).filter(([name]) => name === "box")).toEqual([["box", "ui_box"]]);
  });

  test("each element that holds an `image` reports the value its style gives it, once", async () => {
    const { h, reports } = await open();
    await read(h);
    expect(named(h, reports).sort()).toEqual([
      ["box", "ui_box"],
      ["label", "ui_box:shape.action"],
      ["plain", ""],
      ["tray", "ui_box:header.on"],
    ]);
    reports.length = 0;
    await read(h);
    await read(h);
    expect(reports).toEqual([]);
  });

  test("an element whose style sets no picture reports the empty value once, so a restored picture can be cleared", async () => {
    const { h, reports } = await open();
    await read(h);
    expect(named(h, reports).filter(([name]) => name === "plain")).toEqual([["plain", ""]]);
    reports.length = 0;
    await read(h);
    expect(reports).toEqual([]);
  });

  test("watches only the elements whose picture a style or an inline prop sets", async () => {
    const watched = async (source: string) => {
      const h = createDOMHarness(source, 0, { files: FILES, autoOpenAll: false });
      await h.ready;
      await flushMicrotasks(10);
      return [...(h.ui as any)._imageHolders].map((holder: HTMLElement) => holder.classList[0]).sort();
    };
    expect(await watched(SOURCE)).toEqual(["box", "label", "plain", "tray"]);
    expect(await watched(`replace layout main {\n  box { image }\n  other { image }\n}\n\ndefine style.box {\n  opacity = 0.5\n}\n\nscene start\n  Hello.\nend\n`)).toEqual([]);
  });

  test("starts reading a standing holder once an update marks it", async () => {
    const h = createDOMHarness(`replace layout main {\n  other { image }\n}\n\nscene start\n  Hello.\nend\n`, 0, { files: FILES, autoOpenAll: false });
    await h.ready;
    await flushMicrotasks(10);
    const ui = h.ui as any;
    const holder = element(h, "other");
    expect(ui._imageHolders.has(holder)).toBe(false);
    await ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "mark",
      method: "ui/update",
      params: { element: (holder as HTMLElement & { __sdId: string }).__sdId, attributes: { "data-style-image": "" } },
    });
    await flushMicrotasks(10);
    expect(holder.hasAttribute("data-style-image")).toBe(true);
    expect(ui._imageHolders.has(holder)).toBe(true);
  });

  test("a standing holder an update marks reports its picture, and reports it again when marked anew", async () => {
    const h = createDOMHarness(`replace layout main {\n  badge { image }\n}\n\nscene start\n  Hello.\nend\n`, 0, { files: FILES, autoOpenAll: false });
    await h.ready;
    await flushMicrotasks(10);
    const ui = h.ui as any;
    const badge = element(h, "badge") as HTMLElement & { __sdId: string };
    const view = badge.ownerDocument.defaultView!;
    const frames: FrameRequestCallback[] = [];
    view.requestAnimationFrame = (frame: FrameRequestCallback) => frames.push(frame);
    const reports = captureStyleImageReports(ui, (report) => report.element === badge.__sdId);
    const pictures = () => reports.map((report) => report.image);
    let request = 0;
    const mark = (value: string | null) =>
      ui.onReceiveRequest({
        jsonrpc: "2.0",
        id: `mark${request++}`,
        method: "ui/update",
        params: { element: badge.__sdId, attributes: { "data-style-image": value } },
      });
    const tick = async () => {
      for (const frame of frames.splice(0)) frame(16);
      await flushMicrotasks(10);
    };
    badge.style.setProperty("--image", '"ui_box"');
    await mark("");
    await tick();
    expect(pictures()).toEqual(["ui_box"]);
    await mark(null);
    await tick();
    await mark("");
    await tick();
    expect(pictures()).toEqual(["ui_box", "ui_box"]);
  });

  test("stops reading a reused holder once a reconcile removes its mark", async () => {
    const h = createDOMHarness(`replace layout main {\n  box #image=ui_box { image }\n}\n\nscene start\n  Hello.\nend\n`, 0, { files: FILES, autoOpenAll: false });
    await h.ready;
    await flushMicrotasks(10);
    const ui = h.ui as any;
    const holder = element(h, "box");
    const image = holder.querySelector<HTMLElement>(".image")!;
    expect(ui._imageHolders.has(holder)).toBe(true);
    const idOf = (el: HTMLElement) => (el as HTMLElement & { __sdId: string }).__sdId;
    const create = (el: HTMLElement, parent: HTMLElement, name: string) =>
      ui.onReceiveRequest({
        jsonrpc: "2.0",
        id: name,
        method: "ui/create",
        params: { element: idOf(el), parent: idOf(parent), name, type: el.tagName.toLowerCase(), breakpoints: {} },
      });
    ui.beginReconcilePass();
    await create(holder, holder.parentElement!, "box");
    await create(image, holder, "image");
    expect(holder.hasAttribute("data-style-image")).toBe(false);
    expect(image.parentElement).toBe(holder);
    const view = holder.ownerDocument.defaultView!;
    const computed = view.getComputedStyle;
    const read: Element[] = [];
    view.getComputedStyle = ((el: Element, pseudo?: string | null) => {
      read.push(el);
      return computed.call(view, el, pseudo);
    }) as typeof view.getComputedStyle;
    try {
      ui.readStyleImages();
      await flushMicrotasks(10);
    } finally {
      view.getComputedStyle = computed;
    }
    expect(read).not.toContain(holder);
    expect(ui._imageHolders.has(holder)).toBe(false);
  });

  test("an element with no content still reports", async () => {
    const { h, reports } = await open();
    expect(element(h, "tray").style.display).toBe("none");
    await read(h);
    expect(named(h, reports)).toContainEqual(["tray", "ui_box:header.on"]);
  });

  test("a condition on the game's root that changes the value is reported, and so is a hover, on the next frame", async () => {
    const { h, reports } = await open();
    const view = h.overlay.ownerDocument.defaultView as any;
    const frames: (() => void)[] = [];
    view.requestAnimationFrame = (callback: () => void) => frames.push(callback);
    (h.ui as any).watchStyleImages();
    const frame = async () => {
      frames.splice(0).forEach((callback) => callback());
      await flushMicrotasks(10);
    };
    await frame();
    expect(named(h, reports)).toContainEqual(["box", "ui_box"]);
    reports.length = 0;
    (h.ui as any).applyShowing({ changes: { action: 1 } });
    expect(reports).toEqual([]);
    await frame();
    expect(named(h, reports)).toEqual([["box", "ui_box:shape.action"]]);
    reports.length = 0;
    await frame();
    expect(reports).toEqual([]);
    const box = element(h, "box");
    box.dispatchEvent(new (box.ownerDocument.defaultView!.MouseEvent)("mouseover", { bubbles: true }));
    await frame();
    expect(named(h, reports)).toEqual([["box", "ui_box:header.on"]]);
    reports.length = 0;
    box.dispatchEvent(new (box.ownerDocument.defaultView!.MouseEvent)("mouseout", { bubbles: true }));
    await frame();
    expect(named(h, reports)).toEqual([["box", "ui_box:shape.action"]]);
  });

  test("a request for the values answers after the next frame, without also reporting them", async () => {
    const { h, reports } = await open();
    await read(h);
    reports.length = 0;
    (h.ui as any).applyShowing({ changes: { action: 1 } });
    const box = element(h, "box");
    const boxId = (box as any).__sdId as string;
    const view = h.overlay.ownerDocument.defaultView as any;
    const frames: (() => void)[] = [];
    view.requestAnimationFrame = (callback: () => void) => frames.push(callback);
    let settled = false;
    const answering = (h.ui as any)
      .onReceiveRequest({
        jsonrpc: "2.0",
        id: "sync",
        method: "ui/style-images",
        params: { elements: [boxId] },
      })
      .then((answer: unknown) => {
        settled = true;
        return answer;
      });
    await flushMicrotasks(20);
    expect(settled).toBe(false);
    expect(frames.length).toBeGreaterThan(0);
    frames.splice(0).forEach((frame) => frame());
    const answered = await answering;
    expect(answered).toEqual({ result: { [boxId]: { image: "ui_box:shape.action", stands: "ui_box" } } });
    await read(h);
    expect(reports).toEqual([]);
  });

  test("a bend a report starts holds the motion-ended report until it ends", async () => {
    const { h } = await open();
    const morphs = MorphPlayback.for(h.overlay);
    morphs.setEnabled(true);
    let ended = false;
    const instructions = [
      {
        control: "show",
        content: { morph: { plays: [{ timing: { trigger: "change", delay: 0, duration: 0.08 } }], epoch: 0 } },
      },
    ];
    void Promise.resolve((h.ui as any).bendEnded?.(instructions, [])).then(() => {
      ended = true;
    });
    await flushMicrotasks(10);
    expect(ended).toBe(false);
    morphs.advance(0.05);
    await flushMicrotasks(10);
    expect(ended).toBe(false);
    morphs.advance(0.05);
    await flushMicrotasks(10);
    expect(ended).toBe(true);
  });
});

describe("a line whose condition changes a style's `image` (#3062)", () => {
  const LIVE = `define character.HERO {
  name = "HERO"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    box { image }
    body {
      slot { dialogue | action | title | heading | transitional | exchange }
    }
  }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
}

define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}

scene start
  HERO:
    Hello.
  The door opens.
end
`;

  const step = async (h: DOMHarness) => {
    const beat = h.nextBeat();
    expect(beat).toBeDefined();
    const coordinator = new Coordinator(h.game, beat!);
    for (let i = 0; i < 20; i += 1) {
      coordinator.onUpdate({ deltaMS: 50 } as Clock);
      await flushMicrotasks(40);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  test("sends the player the pictures the box may bend to, records the one it plays, and types the line once the bend ends", async () => {
    const sent: any[] = [];
    const h = createDOMHarness(LIVE, 0, {
      files: FILES,
      autoOpenAll: false,
      reactive: true,
      afterEachMessage: (message) => sent.push(message),
    });
    await h.ready;
    await flushMicrotasks(10);
    cascadeStyleImages(h.overlay, cascaded);
    (h.game.context.system as any).composeBeats = true;
    (h.game.context.system as any).previewing = undefined;
    h.jumpTo("start");
    await step(h);
    await read(h);
    await flushMicrotasks(20);
    sent.length = 0;
    await step(h);
    const inner = (messages: any[]): any[] =>
      messages.flatMap((m) => (Array.isArray(m?.params?.messages) ? inner(m.params.messages) : [m]));
    const flat = inner(sent);
    const id = (element(h, "box") as any).__sdId;
    expect(flat.filter((m) => m?.method === "ui/style-images")).toEqual([]);
    expect(flat.filter((m) => m?.method === "ui/write-image" && m.params.target === "box")).toEqual([]);
    const choices = flat.filter((m) => m?.method === "ui/style-bends").flatMap((m) => m.params.choices);
    expect(choices.map((choice) => choice.element)).toEqual([id]);
    const write = choices[0].writes.find((each: any) => each.picture === "ui_box:shape.action");
    expect(write.instructions[0].content.morph.plays.map((play: any) => play.morph)).toEqual(["bend"]);
    expect((h.game.module.ui as any)._state.styleImage[id].wrote).toBe("ui_box:shape.action");
    expect(h.overlay.querySelector(".action > .content")?.textContent).toContain("The door opens.");
  });

  test("holds the line's text for the length of the bend", async () => {
    const sent: any[] = [];
    const h = createDOMHarness(LIVE, 0, {
      files: FILES,
      autoOpenAll: false,
      reactive: true,
      afterEachMessage: (message) => sent.push(message),
    });
    await h.ready;
    await flushMicrotasks(10);
    cascadeStyleImages(h.overlay, cascaded);
    (h.game.context.system as any).composeBeats = true;
    (h.game.context.system as any).previewing = undefined;
    h.jumpTo("start");
    await step(h);
    await read(h);
    await flushMicrotasks(20);
    const waits = wordWaits(h);
    sent.length = 0;
    const beat = h.nextBeat();
    expect(beat).toBeDefined();
    const line = new Coordinator(h.game, beat!);
    const tick = async () => {
      for (let i = 0; i < 15; i += 1) {
        line.onUpdate({ deltaMS: 50 } as Clock);
        await flushMicrotasks(40);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const inner = (messages: any[]): any[] =>
      messages.flatMap((m) => (Array.isArray(m?.params?.messages) ? inner(m.params.messages) : [m]));
    const textWrites = () =>
      inner(sent).filter((m) => m?.method === "ui/write-text" && m.params.target === "action" && m.params.instructions.length);
    await tick();
    expect(textWrites().map((m) => Boolean(m.params.held))).toEqual([true]);
    expect(waits()).toEqual([80 - 1000 / 60]);
  });
});
