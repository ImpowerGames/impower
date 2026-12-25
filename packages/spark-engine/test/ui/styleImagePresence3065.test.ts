import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.folded"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="shape.wide"><path data-name="rim" d="M0,30 L100,30 L100,70 L0,70Z" fill="#000"/></g>
</svg>`;

const ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as any[];

const SOURCE = `define config.ui {
  layouts_initial = { }
}

define morph.unfold {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.2
  }
}

define style.box {
  image = "ui_box"
  (@initial) { image = "ui_box:shape.folded" }
  (@hide) { image = "ui_box:shape.folded" }
}

define style.tag {
  image = "ui_box"
  (@show) { image = "ui_box:shape.folded" }
}

define style.plain {
  image = "ui_box"
  (@initial) { opacity = 0 }
}

layout menu {
  box { image }
}

layout badge {
  tag { image }
}

layout frame {
  plain { image }
}

layout main {
  dialogue #clear {
    text
  }
}
`;

const PICTURES: Record<string, Partial<Record<"initial" | "show" | "hide" | "settled", string>>> = {
  box: { initial: "ui_box:shape.folded", hide: "ui_box:shape.folded", settled: "ui_box" },
  tag: { show: "ui_box:shape.folded", settled: "ui_box" },
  plain: { settled: "ui_box" },
};

const PRESENCE = "data-presence";

const STYLE_IMAGE = "data-style-image";

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

interface Player {
  h: UIHarness;
  sent: any[];
  pump(rounds?: number): Promise<void>;
  holdBends(): void;
  releaseBends(): Promise<void>;
  releasePresence(): Promise<void>;
  raw(message: any): void;
}


async function player(): Promise<Player> {
  const h = createHarness(SOURCE, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: playing,
    assets: ASSETS,
  });
  const presence = new Map<string, string | null>();
  const shows: string[] = [];
  const sent: any[] = [];
  const bends = new Set<string>();
  const answered = new Set<string>();
  const held: any[] = [];
  const holders = new Set<string>();
  const tree = new Map<string, { parent: string | null; name: string }>();
  const reported = new Map<string, string>();
  const replied = new Set<string>();
  let holding = false;
  const note = (message: any) => {
    for (const m of wire([message])) {
      sent.push(m);
      if ((m?.method === "ui/create" || m?.method === "ui/update") && m.params?.attributes && PRESENCE in m.params.attributes) {
        presence.set(m.params.element, m.params.attributes[PRESENCE]);
      }
      if (m?.method === "ui/create") {
        tree.set(m.params.element, { parent: m.params.parent ?? null, name: m.params.name ?? "" });
        if (m.params.attributes && STYLE_IMAGE in m.params.attributes) {
          holders.add(m.params.element);
        }
      }
      if (m?.method === "ui/destroy") {
        const gone = (id: string): boolean => id === m.params.element || (tree.has(id) && gone(tree.get(id)!.parent ?? ""));
        for (const id of [...tree.keys()].filter(gone)) {
          tree.delete(id);
          holders.delete(id);
        }
      }
      if (m?.method === "ui/presence") {
        for (const effect of m.params.effects) {
          if (effect.arrival != null || (effect.presence === "show" && presence.get(effect.element) !== "initial")) {
            continue;
          }
          presence.set(effect.element, effect.presence);
          if (effect.presence === "show") {
            shows.push(effect.element);
            const within = (id: string): boolean =>
              id === effect.element || (tree.has(id) && within(tree.get(id)!.parent ?? ""));
            for (const id of [...holders].filter(within)) {
              const image = pictureOf(id);
              reported.set(id, image);
              receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: id, image, presence: "show" } });
            }
          }
        }
      }
      if (m?.method === "ui/write-image" && m.params?.bends) {
        bends.add(m.id);
      }
    }
  };
  const messages = h.messages;
  const push = messages.push.bind(messages);
  messages.push = (...items: any[]) => {
    items.forEach(note);
    return push(...items);
  };
  const stateOf = (id: string): "initial" | "show" | "hide" | "settled" => {
    let at: string | null = id;
    while (at && tree.has(at)) {
      const mark = presence.get(at);
      if (mark === "initial" || mark === "show" || mark === "hide") {
        return mark;
      }
      at = tree.get(at)!.parent;
    }
    return "settled";
  };
  const pictureOf = (id: string): string => {
    const pictures = PICTURES[tree.get(id)?.name.split(" ")[0] ?? ""] ?? {};
    return pictures[stateOf(id)] ?? pictures.settled ?? "";
  };
  const values = (elements: string[]) => Object.fromEntries(elements.map((id) => [id, pictureOf(id)]));
  const connection = h.game.connection as any;
  const receive = connection.receive.bind(connection);
  connection.receive = (message: any) => {
    if (message?.method === "ui/style-images" && "id" in message) {
      if (answered.has(message.id)) {
        return;
      }
      answered.add(message.id);
      const request = sent.find((m) => m.id === message.id);
      const result = values(request?.params.elements ?? []);
      for (const [id, picture] of Object.entries(result)) {
        reported.set(id, picture);
      }
      return receive({ ...message, result });
    }
    if (message?.method === "ui/write-image" && bends.has(message.id)) {
      if (replied.has(message.id)) {
        return;
      }
      if (holding) {
        held.push(message);
        return;
      }
      replied.add(message.id);
    }
    return receive(message);
  };
  await h.ready;
  await flushMicrotasks(10);
  const frame = () => {
    const asked = new Set(
      sent.filter((m) => m?.method === "ui/style-images" && "id" in m && !answered.has(m.id)).flatMap((m) => m.params.elements),
    );
    for (const id of holders) {
      if (asked.has(id)) {
        continue;
      }
      const picture = pictureOf(id);
      if (reported.get(id) !== picture) {
        reported.set(id, picture);
        receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: id, image: picture } });
      }
    }
  };
  const pump = async (rounds = 6) => {
    for (let i = 0; i < rounds; i += 1) {
      frame();
      for (const m of sent) {
        if (m?.method === "ui/style-images" && "id" in m && !answered.has(m.id)) {
          connection.receive({ jsonrpc: "2.0", id: m.id, method: m.method, result: "" });
        }
        if (bends.has(m?.id) && !replied.has(m.id) && !held.some((h) => h.id === m.id)) {
          connection.receive({ jsonrpc: "2.0", id: m.id, method: m.method, result: m.params.target });
        }
      }
      await flushMicrotasks(20);
    }
  };
  return {
    h,
    sent,
    pump,
    holdBends() {
      holding = true;
    },
    async releaseBends() {
      holding = false;
      for (const message of held.splice(0)) {
        replied.add(message.id);
        receive(message);
      }
      await pump();
    },
    raw(message: any) {
      answered.add(message.id);
      receive(message);
    },
    async releasePresence() {
      for (const id of shows.splice(0)) {
        if (presence.get(id) === "show") {
          presence.set(id, null);
        }
      }
      h.releasePresence();
      await pump();
    },
  };
}


const writesTo = (p: Player, name: string) =>
  p.sent.filter((m) => m?.method === "ui/write-image" && m.params.target === name && m.params.instructions.length > 0);

const shown = (write: any) => write.params.instructions[0]?.content?.imageNames;

const morphs = (write: any) => (write.params.instructions[0]?.content?.morph?.plays ?? []).map((play: any) => play.morph);

const destroyed = (p: Player, id: string) => p.sent.filter((m) => m?.method === "ui/destroy" && m.params?.element === id);

async function opened(name = "menu") {
  const p = await player();
  const ui = p.h.game.module.ui;
  ui.setMotion(true);
  await ui.openLayout(name);
  await p.pump();
  await p.releasePresence();
  await p.pump();
  return p;
}

describe("`image` in `@initial`, `@show` and `@hide` (#3065)", () => {
  test("an arriving element whose style sets `image` in `@initial` gets that picture written at once, then its settled picture as a change", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    await ui.openLayout("menu");
    await p.pump();
    const writes = writesTo(p, "box");
    expect(writes.map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect(writes[0].params.instant).toBe(true);
    expect(morphs(writes[0])).toEqual([]);
    expect(writes[1].params.instant).toBe(false);
    expect(writes[1].params.bends).toBe(true);
    expect(morphs(writes[1])).toEqual(["unfold"]);
    const show = p.sent.findIndex((m) => m?.method === "ui/presence" && m.params.effects.some((e: any) => e.presence === "show"));
    expect(show).toBeGreaterThan(p.sent.indexOf(writes[0]));
  });

  test("the arrival lasts until its bend ends", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    p.holdBends();
    const records = (ui as any).timeline._presence as Map<{ id: string }, unknown>;
    const arriving = (id: string) => [...records].some(([element]) => element.id === id);
    await ui.openLayout("menu");
    await p.pump();
    await p.releasePresence();
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect(arriving(root)).toBe(true);
    await p.releaseBends();
    expect(arriving(root)).toBe(false);
  });

  test("an element shown, hidden and shown again by one line still gets its `@initial` picture and its settled one at the first show (I-3854)", async () => {
    const p = await opened();
    const ui = p.h.game.module.ui;
    const hide = { control: "hide", startsWithLine: true };
    const show = { control: "show", startsWithLine: true };
    void ui.image.write("box", [hide] as any);
    await p.pump();
    await p.releasePresence();
    p.sent.length = 0;
    void ui.image.write("box", [show, { ...hide, after: 0.3 }, { ...show, after: 0.7 }] as any);
    await p.pump();
    const pictures = writesTo(p, "box").map(shown).filter(Boolean);
    expect(pictures).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect(p.sent.filter((m) => m?.method === "ui/presence").flatMap((m) => m.params.effects)).toEqual([
      expect.objectContaining({ presence: "show", arrival: expect.any(Number) }),
      { element: expect.any(String), presence: "show" },
    ]);
  });

  test("a leaving element whose style sets `image` in `@hide` bends to that picture and is removed after the bend ends", async () => {
    const p = await opened();
    const ui = p.h.game.module.ui;
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    p.sent.length = 0;
    p.holdBends();
    await ui.closeLayout("menu");
    await p.pump();
    await p.releasePresence();
    const writes = writesTo(p, "box");
    expect(writes.map(shown)).toEqual(["ui_box:shape.folded"]);
    expect(writes[0].params.bends).toBe(true);
    expect(morphs(writes[0])).toEqual(["unfold"]);
    expect(destroyed(p, root)).toEqual([]);
    await p.releaseBends();
    expect(destroyed(p, root)).toHaveLength(1);
  });

  test("a click during the arrival's bend shows the settled picture and the whole line", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    p.holdBends();
    const typed = [..."Hi there."].map((letter, i) => ({ text: letter, after: i * 0.05 }));
    const coordinator = new Coordinator(p.h.game, {
      end: 0,
      layout: { menu: [{ control: "open", name: "menu" }] },
      text: { dialogue: typed },
    } as any);
    const tick = async () => {
      for (let i = 0; i < 10; i += 1) {
        await p.pump(1);
        coordinator.shouldContinue();
        (coordinator as any)._onTick?.(100);
      }
    };
    await tick();
    await p.releasePresence();
    await tick();
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    const texts = () =>
      p.sent.filter((m) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.instructions.length > 0);
    expect(texts().map((m) => Boolean(m.params.held))).toEqual([true]);
    coordinator.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as any);
    await tick();
    const last = writesTo(p, "box").at(-1);
    expect([shown(last), last.params.instant, morphs(last)]).toEqual(["ui_box", true, []]);
    const whole = texts().filter((m) => !m.params.held);
    expect(whole.length).toBeGreaterThan(0);
    expect(whole.at(-1).params.instant).toBe(true);
  });

  test("a line that closes the element bends it to its `@hide` picture, removes it after the bend, then types", async () => {
    const p = await opened();
    const ui = p.h.game.module.ui;
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    p.sent.length = 0;
    p.holdBends();
    const coordinator = new Coordinator(p.h.game, {
      end: 0,
      layout: { menu: [{ control: "close", name: "menu" }] },
      text: { dialogue: [..."Bye."].map((letter, i) => ({ text: letter, after: i * 0.05 })) },
    } as any);
    const tick = async () => {
      for (let i = 0; i < 10; i += 1) {
        await p.pump(1);
        (coordinator as any)._onTick?.(100);
      }
    };
    await tick();
    await p.releasePresence();
    await tick();
    const writes = writesTo(p, "box");
    expect(writes.map((w) => [shown(w), w.params.instant, Boolean(w.params.bends)])).toEqual([["ui_box:shape.folded", false, true]]);
    expect(morphs(writes[0])).toEqual(["unfold"]);
    expect(destroyed(p, root)).toEqual([]);
    const texts = () =>
      p.sent.filter((m) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.instructions.length > 0);
    expect(texts().map((m) => Boolean(m.params.held))).toEqual([true]);
    await p.releaseBends();
    await tick();
    expect(destroyed(p, root)).toHaveLength(1);
    expect(texts().filter((m) => !m.params.held).length).toBeGreaterThan(0);
  });

  test("an `image` in `@show` holds through the arrival and bends to the settled picture when it ends, and the arrival lasts until that bend ends", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    p.holdBends();
    const records = (ui as any).timeline._presence as Map<{ id: string }, unknown>;
    const arriving = (id: string) => [...records].some(([element]) => element.id === id);
    await ui.openLayout("badge");
    await p.pump();
    const root = (ui as any)._mountedLayouts.get("badge").element.id;
    expect(writesTo(p, "tag").map((w) => [shown(w), w.params.instant])).toEqual([["ui_box:shape.folded", true]]);
    await p.releasePresence();
    await p.pump();
    const writes = writesTo(p, "tag");
    expect(writes.map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect(writes[1].params.bends).toBe(true);
    expect(morphs(writes[1])).toEqual(["unfold"]);
    expect(arriving(root)).toBe(true);
    await p.releaseBends();
    expect(arriving(root)).toBe(false);
  });

  test("an arriving holder whose blocks set no `image` still gets its picture from the show-mark report", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    await ui.openLayout("frame");
    await p.releasePresence();
    await p.pump();
    expect(p.sent.filter((m) => m?.method === "ui/presence").length).toBeGreaterThan(0);
    expect(writesTo(p, "plain").map(shown)).toEqual(["ui_box"]);
  });

  test("a picture departure bends to the `@hide` picture, then hides the element, and the bend leaves the saved record as the hide left it", async () => {
    const p = await opened();
    const ui = p.h.game.module.ui;
    const box = (ui as any).findIds("box")[0] as string;
    p.sent.length = 0;
    p.holdBends();
    const coordinator = new Coordinator(p.h.game, { end: 0, image: { box: [{ control: "hide" }] } } as any);
    for (let i = 0; i < 10; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    expect(p.sent.filter((m) => m?.method === "ui/presence").flatMap((m) => m.params.effects)).toEqual([
      { element: box, presence: "hide", lifts: true },
    ]);
    const saved = structuredClone((ui as any)._state.styleImage?.[box]);
    expect(saved?.wrote).toBe("ui_box");
    await p.releasePresence();
    const bend = writesTo(p, "box");
    expect(bend.map((w) => [shown(w), Boolean(w.params.bends), w.params.elements])).toEqual([["ui_box:shape.folded", true, [box]]]);
    expect(morphs(bend[0])).toEqual(["unfold"]);
    const display = () =>
      p.sent.filter((m) => (m?.method === "ui/update" || m?.method === "ui/create") && m.params.element === box && m.params.style && "display" in m.params.style).at(-1)?.params.style.display;
    expect(display()).not.toBe("none");
    await p.releaseBends();
    for (let i = 0; i < 5; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    expect(display()).toBe("none");
    expect((ui as any)._state.styleImage?.[box]).toEqual(saved);
  });

  test("an `image` in `@show` is written at the show mark even when the arrival has no motion to wait for", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    await ui.openLayout("badge");
    await p.releasePresence();
    await p.pump();
    const writes = writesTo(p, "tag");
    expect(writes.map((w) => [shown(w), w.params.instant, Boolean(w.params.bends)])).toEqual([
      ["ui_box:shape.folded", true, false],
      ["ui_box", false, true],
    ]);
  });

  test("settling the arrival while its bend plays draws the settled picture at once", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    p.holdBends();
    await ui.openLayout("menu");
    await p.pump();
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    ui.setMotion(false);
    await p.pump();
    const last = writesTo(p, "box").at(-1);
    expect([shown(last), last.params.instant, morphs(last)]).toEqual(["ui_box", true, []]);
  });

  test("settling the arrival before it starts draws the settled picture at once", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    const connection = p.h.game.connection as any;
    const receive = connection.receive;
    const stalled: any[] = [];
    connection.receive = (message: any) => (message?.method === "ui/style-images" ? stalled.push(message) : receive(message));
    await ui.openLayout("menu");
    await flushMicrotasks(20);
    expect(p.sent.filter((m) => m?.method === "ui/presence")).toEqual([]);
    ui.setMotion(false);
    connection.receive = receive;
    stalled.forEach((message) => receive(message));
    await p.pump();
    const writes = writesTo(p, "box");
    expect(writes.at(-1) && [shown(writes.at(-1)), writes.at(-1).params.instant]).toEqual(["ui_box", true]);
    expect(writes.some((write) => write.params.bends)).toBe(false);
    expect(p.sent.filter((m) => m?.method === "ui/presence")).toEqual([]);
  });

  test("a save taken while the arrival's bend plays restores the settled picture with no motion", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    p.holdBends();
    const coordinator = new Coordinator(p.h.game, { end: 0, layout: { menu: [{ control: "open", name: "menu" }] } } as any);
    for (let i = 0; i < 10; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    await p.releasePresence();
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect((p.h.game.module.ui as any)._mountedLayouts.has("menu")).toBe(true);
    const checkpoint = p.h.game.save();
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, assets: ASSETS, loadCheckpoint: checkpoint });
    await h.ready;
    await flushMicrotasks(20);
    const restored = wire(h.messages).filter(
      (m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length > 0,
    );
    expect(restored.length).toBeGreaterThan(0);
    expect(restored.map((m: any) => [shown(m), morphs(m)])).toEqual(restored.map(() => ["ui_box", []]));
  });

  test("a save taken while an `@show` picture holds leaves it out, and the loaded game draws the settled picture first", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    const coordinator = new Coordinator(p.h.game, { end: 0, layout: { badge: [{ control: "open", name: "badge" }] } } as any);
    for (let i = 0; i < 10; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    expect(writesTo(p, "tag").map(shown)).toEqual(["ui_box:shape.folded"]);
    const tag = (p.h.game.module.ui as any).findIds("tag")[0] as string;
    expect((p.h.game.module.ui as any)._state.styleImage?.[tag]?.wrote).toBe("ui_box:shape.folded");
    const checkpoint = p.h.game.save();
    expect(JSON.parse(checkpoint).modules.ui.styleImage?.[tag]).toBeUndefined();
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, assets: ASSETS, loadCheckpoint: checkpoint });
    await h.ready;
    await flushMicrotasks(20);
    const restored = () =>
      wire(h.messages).filter(
        (m: any) => m?.method === "ui/write-image" && m.params.target === "tag" && m.params.instructions.length > 0,
      );
    expect(restored().map(shown)).toEqual([]);
    const [loadedTag] = (h.game.module.ui as any).findIds("tag") as string[];
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: loadedTag, image: "ui_box" } } as any);
    await flushMicrotasks(20);
    expect(restored().map((m: any) => [shown(m), m.params.instant, morphs(m)])).toEqual([["ui_box", true, []]]);
  });

  test("an `@initial` sample captured before the arrival is settled and answered after it draws nothing", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    const connection = p.h.game.connection as any;
    const wrapped = connection.receive;
    const stalled: any[] = [];
    connection.receive = (message: any) =>
      message?.method === "ui/style-images" && "id" in message ? stalled.push(message) : wrapped(message);
    await ui.openLayout("menu");
    await flushMicrotasks(20);
    expect(stalled.length).toBe(1);
    const box = (ui as any).findIds("box")[0] as string;
    ui.setMotion(false);
    connection.receive = wrapped;
    const before = writesTo(p, "box").length;
    for (const message of stalled) {
      p.raw({ ...message, result: { [box]: "ui_box:shape.folded" } });
    }
    await p.pump();
    expect(writesTo(p, "box").slice(before).map(shown)).toEqual(["ui_box"]);
  });

  test("a departure whose sample is answered after a new picture claimed the holder leaves that picture alone", async () => {
    const p = await opened();
    const ui = p.h.game.module.ui;
    const box = (ui as any).findIds("box")[0] as string;
    const connection = p.h.game.connection as any;
    const wrapped = connection.receive;
    const stalled: any[] = [];
    connection.receive = (message: any) =>
      message?.method === "ui/style-images" && "id" in message ? stalled.push(message) : wrapped(message);
    void ui.image.write("box", [{ control: "hide" }] as any, false);
    await flushMicrotasks(20);
    expect(p.sent.filter((m) => m?.method === "ui/presence").flatMap((m) => m.params.effects)).toContainEqual({
      element: box,
      presence: "hide",
      lifts: true,
    });
    expect(stalled.length).toBe(1);
    const hideSample = stalled.splice(0);
    void ui.image.write("box", [{ control: "show", assets: ["ui_box:shape.wide"] }] as any, false);
    await flushMicrotasks(20);
    const before = writesTo(p, "box").length;
    for (const message of hideSample) {
      p.raw({ ...message, result: { [box]: "ui_box:shape.folded" } });
    }
    await flushMicrotasks(20);
    expect(writesTo(p, "box").slice(before).map(shown)).not.toContain("ui_box:shape.folded");
    connection.receive = wrapped;
  });

  test("a save taken between the `@initial` write and the settled write leaves the passing picture out", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    const connection = p.h.game.connection as any;
    const wrapped = connection.receive;
    let answered = 0;
    const stalled: any[] = [];
    connection.receive = (message: any) => {
      if (message?.method === "ui/style-images" && "id" in message && ("result" in message || "error" in message)) {
        answered += 1;
        if (answered > 1) {
          stalled.push(message);
          return;
        }
      }
      return wrapped(message);
    };
    const coordinator = new Coordinator(p.h.game, { end: 0, layout: { menu: [{ control: "open", name: "menu" }] } } as any);
    for (let i = 0; i < 10; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    const ui = p.h.game.module.ui as any;
    const box = ui.findIds("box")[0] as string;
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded"]);
    expect(ui._state.styleImage?.[box]?.wrote).toBe("ui_box:shape.folded");
    const checkpoint = p.h.game.save();
    expect(JSON.parse(checkpoint).modules.ui.styleImage?.[box]).toBeUndefined();
    connection.receive = wrapped;
    stalled.forEach((message) => wrapped(message));
  });

  const stallAfter = (p: Player, allowed: number) => {
    const connection = p.h.game.connection as any;
    const wrapped = connection.receive;
    const seen = new Set<string>();
    const stalled: any[] = [];
    connection.receive = (message: any) => {
      if (message?.method === "ui/style-images" && "id" in message && ("result" in message || "error" in message)) {
        if (seen.has(message.id)) {
          return;
        }
        seen.add(message.id);
        if (seen.size > allowed) {
          stalled.push(message);
          return;
        }
      }
      return wrapped(message);
    };
    return {
      stalled,
      restore: () => {
        connection.receive = wrapped;
      },
    };
  };

  test("an enclosing arrival's late sample leaves a child's newer departure alone", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    const stall = stallAfter(p, 1);
    await ui.openLayout("menu");
    await p.pump(2);
    const box = (ui as any).findIds("box")[0] as string;
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded"]);
    const arrivalSample = stall.stalled.splice(0);
    expect(arrivalSample.length).toBe(1);
    void ui.image.write("box", [{ control: "hide" }] as any, false);
    await flushMicrotasks(20);
    expect(p.sent.filter((m) => m?.method === "ui/presence").flatMap((m) => m.params.effects)).toContainEqual({
      element: box,
      presence: "hide",
      lifts: true,
    });
    const before = writesTo(p, "box").length;
    for (const message of arrivalSample) {
      p.raw({ ...message, result: { [box]: "ui_box" } });
    }
    await flushMicrotasks(20);
    expect(writesTo(p, "box").slice(before).map(shown)).toEqual([]);
    expect((ui as any).timeline._presence.get((ui as any).findElementById(box))?.presence).toBe("hide");
    stall.restore();
  });

  test("an arrival whose initial sample answers after its layout started leaving plays no arrival", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    const stall = stallAfter(p, 0);
    const opening = new Coordinator(p.h.game, { end: 0, layout: { menu: [{ control: "open", name: "menu" }] } } as any);
    for (let i = 0; i < 5; i += 1) {
      await p.pump(1);
      (opening as any)._onTick?.(100);
    }
    const initialSample = stall.stalled.splice(0);
    expect(initialSample.length).toBe(1);
    const closing = new Coordinator(p.h.game, { end: 0, layout: { menu: [{ control: "close", name: "menu" }] } } as any);
    for (let i = 0; i < 5; i += 1) {
      await p.pump(1);
      (closing as any)._onTick?.(100);
    }
    const effects = () => p.sent.filter((m) => m?.method === "ui/presence").flatMap((m) => m.params.effects);
    expect(effects().map((e: any) => e.presence)).toContain("hide");
    for (const message of initialSample) {
      p.raw({ ...message, result: Object.fromEntries((p.sent.find((m) => m.id === message.id)?.params.elements ?? []).map((id: string) => [id, "ui_box:shape.folded"])) });
    }
    await p.pump(2);
    stall.restore();
    const hidden = effects().findIndex((e: any) => e.presence === "hide");
    expect(effects().slice(hidden).filter((e: any) => e.presence === "show")).toEqual([]);
  });

  test("a sample asked before an arrival is settled, answered after a script picture, leaves that picture alone", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    const stall = stallAfter(p, 1);
    await ui.openLayout("menu");
    await p.pump(2);
    const box = (ui as any).findIds("box")[0] as string;
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded"]);
    ui.setMotion(false);
    await flushMicrotasks(20);
    await ui.image.write("box", [{ control: "show", assets: ["ui_box:shape.wide"] }] as any, true);
    await flushMicrotasks(20);
    expect(writesTo(p, "box").at(-1) && shown(writesTo(p, "box").at(-1))).toBe("ui_box:shape.wide");
    const before = writesTo(p, "box").length;
    for (const message of stall.stalled.splice(0)) {
      p.raw({ ...message, result: { [box]: "ui_box" } });
    }
    stall.restore();
    await p.pump();
    expect(writesTo(p, "box").slice(before).map(shown)).toEqual([]);
  });

  test("a reconnect between the `@initial` write and the settled write does not redraw the passing picture", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(true);
    const stall = stallAfter(p, 1);
    const coordinator = new Coordinator(p.h.game, { end: 0, layout: { menu: [{ control: "open", name: "menu" }] } } as any);
    for (let i = 0; i < 10; i += 1) {
      await p.pump(1);
      (coordinator as any)._onTick?.(100);
    }
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded"]);
    stall.restore();
    const before = writesTo(p, "box").length;
    await p.h.reconnect();
    await p.pump();
    expect(writesTo(p, "box").slice(before).map(shown)[0]).not.toBe("ui_box:shape.folded");
  });

  test("pruning a closed holder's record forgets its passing picture", async () => {
    const p = await player();
    const ui = p.h.game.module.ui as any;
    ui.setMotion(true);
    const stall = stallAfter(p, 1);
    await ui.openLayout("menu");
    await p.pump(2);
    expect(ui.stateStore.passing).toBe(1);
    ui.setMotion(false);
    stall.restore();
    await ui.closeLayout("menu", undefined, true);
    await p.pump(2);
    ui.styleImages.pruneStyleImageRecords();
    expect(ui.stateStore.passing).toBe(0);
  });

  test("with motion off the element shows its settled picture at once", async () => {
    const p = await player();
    const ui = p.h.game.module.ui;
    ui.setMotion(false);
    await ui.openLayout("menu");
    await p.pump();
    expect(p.sent.filter((m) => m?.method === "ui/presence")).toEqual([]);
    expect(writesTo(p, "box").map((w) => [shown(w), w.params.instant])).toEqual([["ui_box", true]]);
  });

  test("a line that opens the element waits for its arrival's bend before its text starts", async () => {
    const p = await player();
    p.h.game.module.ui.setMotion(true);
    p.holdBends();
    const coordinator = new Coordinator(p.h.game, {
      end: 0,
      layout: { menu: [{ control: "open", name: "menu" }] },
      text: { dialogue: [..."Hi."].map((letter, i) => ({ text: letter, after: i * 0.05 })) },
    } as any);
    const tick = async () => {
      for (let i = 0; i < 10; i += 1) {
        await p.pump(1);
        (coordinator as any)._onTick?.(100);
      }
    };
    await tick();
    await p.releasePresence();
    await tick();
    const texts = () =>
      p.sent.filter((m) => m?.method === "ui/write-text" && m.params.target === "dialogue" && m.params.instructions.length > 0);
    expect(writesTo(p, "box").map(shown)).toEqual(["ui_box:shape.folded", "ui_box"]);
    expect(texts().map((m) => Boolean(m.params.held))).toEqual([true]);
    await p.releaseBends();
    await tick();
    expect(texts().some((m) => !m.params.held)).toBe(true);
  });
});
