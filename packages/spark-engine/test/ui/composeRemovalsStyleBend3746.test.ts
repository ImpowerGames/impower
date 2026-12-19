import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim.action default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#fff"/></g>
<g data-name="screen.on"><path data-name="screen" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const ASSETS = [
  { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
] as any[];

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const idsOf = (h: UIHarness, name: string): string[] => {
  const ui: any = h.game.module.ui;
  const found: string[] = [];
  const visit = (el: any) => {
    if (el.name.split(" ").includes(name)) {
      found.push(el.id);
    }
    el.children.forEach(visit);
  };
  visit(ui._root);
  return found;
};

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const syncs = (h: UIHarness) => wire(h.messages).filter((m: any) => m?.method === "ui/style-images");

const layoutMotions = (h: UIHarness) => wire(h.messages).filter((m: any) => m?.method === "ui/layout");

const presenceRequests = (h: UIHarness, presence?: "show" | "hide") =>
  wire(h.messages).filter(
    (m: any) =>
      m?.method === "ui/presence" &&
      (presence === undefined ||
        (Array.isArray(m.params?.effects) && m.params.effects.some((e: any) => e.presence === presence))),
  );

const textWrites = (h: UIHarness, target: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params?.target === target && (m.params?.instructions?.length ?? 0) > 0,
  );

const imageBends = (h: UIHarness, target: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-image" && m.params?.target === target && m.params?.bends === true,
  );

async function advanceBeat(
  h: UIHarness,
  options: {
    styleAnswer?: string;
    holdLeave?: boolean;
    holdBend?: boolean;
  } = {},
) {
  const beat = h.nextBeat();
  if (!beat) {
    throw new Error("the scene has no more beats");
  }
  const coordinator = new Coordinator(h.game, beat);
  const answeredSyncs = new Set<unknown>();
  const answeredLayouts = new Set<unknown>();
  const answeredPresence = new Set<unknown>();
  const answeredBends = new Set<unknown>();
  let leaveHeld = Boolean(options.holdLeave);
  let bendHeld = Boolean(options.holdBend);

  const tick = async (steps = 10) => {
    for (let i = 0; i < steps; i += 1) {
      await flushMicrotasks(20);
      for (const req of presenceRequests(h)) {
        if ("id" in req && !answeredPresence.has(req.id)) {
          const isHide = Array.isArray(req.params?.effects) && req.params.effects.some((e: any) => e.presence === "hide");
          if (isHide && leaveHeld) {
            continue;
          }
          answeredPresence.add(req.id);
          const ids = (req.params?.effects ?? []).map((e: any) => e.element).filter(Boolean);
          h.game.connection.receive({
            jsonrpc: "2.0",
            id: req.id,
            method: req.method,
            result: ids,
          } as any);
        }
      }
      for (const req of layoutMotions(h)) {
        if ("id" in req && !answeredLayouts.has(req.id)) {
          answeredLayouts.add(req.id);
          h.game.connection.receive({
            jsonrpc: "2.0",
            id: req.id,
            method: req.method,
            result: [],
          } as any);
        }
      }
      for (const req of syncs(h)) {
        if ("id" in req && !answeredSyncs.has(req.id)) {
          answeredSyncs.add(req.id);
          h.game.connection.receive({
            jsonrpc: "2.0",
            id: req.id,
            method: req.method,
            result:
              options.styleAnswer === undefined
                ? {}
                : Object.fromEntries(req.params.elements.map((id: string) => [id, options.styleAnswer])),
          } as any);
        }
      }
      if (!bendHeld) {
        for (const bend of imageBends(h, "box")) {
          if ("id" in bend && !answeredBends.has(bend.id)) {
            answeredBends.add(bend.id);
            h.game.connection.receive({
              jsonrpc: "2.0",
              id: bend.id,
              method: bend.method,
              result: bend.params.target,
            } as any);
          }
        }
      }
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
    await flushMicrotasks(30);
  };

  await tick();

  const resolveLeave = async () => {
    leaveHeld = false;
    await tick(10);
  };

  const resolveBends = async () => {
    bendHeld = false;
    await tick(10);
  };

  return { coordinator, resolveLeave, resolveBends };
}

describe("composeRemovals registers ownStyleBend on layout swaps (#3746)", () => {
  test("Action -> LED layout swap with (@hide) and layout transition holds typed text until box morph completes", async () => {
    const source = `define config.ui {
  layouts_initial = { "textbox" }
}

define typewriter.led {
  letter_pause = 0.04
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

screen textbox {
  textbox {
    box { image }
    slot
  }
}

layout action in textbox {
  action #clear { text }
}

layout led in textbox {
  led #clear { text }
}

define style.textbox {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.2s, 0.14s, 0.2s"
  (@hide) { opacity = 0 }
}

define style.action {
  transition_property = "opacity"
  transition_duration = "0.2s"
  (@hide) { opacity = 0 }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(led)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  Turnstile reads.

  @led: Insufficient Funds
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdLayout: true,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveLeave, resolveBends } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdLeave: true,
      holdBend: true,
    });

    expect(presenceRequests(h, "hide")).toHaveLength(1);
    expect(syncs(h)).toHaveLength(0);
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(false);

    await resolveLeave();

    expect(syncs(h)).toHaveLength(1);
    expect(imageBends(h, "box")).toHaveLength(1);
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(false);

    await resolveBends();
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(true);
  });

  test("Action -> LED layout swap with (@hide) and no layout transition still registers ownStyleBend in composeRemovals", async () => {
    const source = `define config.ui {
  layouts_initial = { "textbox" }
}

define typewriter.led {
  letter_pause = 0.04
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

screen textbox {
  textbox {
    box { image }
    slot
  }
}

layout action in textbox {
  action #clear { text }
}

layout led in textbox {
  led #clear { text }
}

define style.action {
  transition_property = "opacity"
  transition_duration = "0.2s"
  (@hide) { opacity = 0 }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(led)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  Turnstile reads.

  @led: Insufficient Funds
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdLayout: true,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveLeave, resolveBends } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdLeave: true,
      holdBend: true,
    });

    expect(presenceRequests(h, "hide")).toHaveLength(1);
    await resolveLeave();

    expect(syncs(h)).toHaveLength(1);
    expect(imageBends(h, "box")).toHaveLength(1);
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(false);

    await resolveBends();
    expect(textWrites(h, "led").some((m: any) => !m.params.held)).toBe(true);
  });

  test("Action -> Display instant text with (@initial) waits to arrive until composeRemovals box morph completes", async () => {
    const source = `define config.ui {
  layouts_initial = { "textbox" }
}

define typewriter.display {
  letter_pause = 0
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

screen textbox {
  textbox {
    box { image }
    slot
  }
}

layout action in textbox {
  action #clear { text }
}

layout display in textbox {
  display #clear { text }
}

define style.textbox {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.2s, 0.14s, 0.2s"
  (@hide) { opacity = 0 }
}

define style.action {
  transition_property = "opacity"
  transition_duration = "0.2s"
  (@hide) { opacity = 0 }
}

define style.display {
  transition_property = "opacity"
  transition_duration = "0.1s"
  (@initial) { opacity = 0 }
}

define style.box {
  image = "ui_box:rim.action"
  (@showing(display)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  A RINGTONE cuts him off.

  @display: Maria Manders
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdLayout: true,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveLeave, resolveBends } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdLeave: true,
      holdBend: true,
    });

    expect(presenceRequests(h, "hide")).toHaveLength(1);
    await resolveLeave();

    expect(syncs(h)).toHaveLength(1);
    expect(imageBends(h, "box")).toHaveLength(1);
    const [displayId] = idsOf(h, "display");
    expect(displayId).toBeTruthy();
    const showsDuringMorph = presenceRequests(h, "show").filter((m: any) =>
      (m.params?.effects ?? []).some((e: any) => e.element === displayId),
    );
    expect(showsDuringMorph).toHaveLength(0);

    await resolveBends();
    const showsAfterMorph = presenceRequests(h, "show").filter((m: any) =>
      (m.params?.effects ?? []).some((e: any) => e.element === displayId),
    );
    expect(showsAfterMorph).toHaveLength(1);
  });

  test("mixed-phase condition change on endCompose #1 and composeRemovals emits a single ui/style-images request", async () => {
    const source = `define config.ui {
  layouts_initial = { "textbox" }
}

define character.BUNNY {
  name = "BUNNY"
}

define typewriter.dialogue {
  letter_pause = 0.04
}

define morph.box_screen_on {
  method = "match"
  timing {
    trigger = "change"
    duration = 1.5
  }
}

screen textbox {
  textbox {
    box { image }
    slot
  }
}

layout action in textbox {
  action #clear { text }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

define style.textbox {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.2s, 0.14s, 0.2s"
  (@hide) { opacity = 0 }
}

define style.action {
  transition_property = "opacity"
  transition_duration = "0.2s"
  (@hide) { opacity = 0 }
}

define style.box {
  image = "ui_box:rim.action"
  (@speaker(bunny)) { image = "ui_box:rim.action:screen.on" }
  (@showing(dialogue)) { image = "ui_box:rim.action:screen.on" }
}

scene start
  Turnstile reads.

  BUNNY:
    Insufficient Funds
end
`;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdLayout: true,
      beforeConnect: live,
      assets: ASSETS,
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");

    await advanceBeat(h);
    const [boxId] = idsOf(h, "box");
    expect(boxId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId, image: "ui_box:rim.action" },
    } as any);
    await flushMicrotasks(20);
    h.reset();

    const { resolveLeave, resolveBends } = await advanceBeat(h, {
      styleAnswer: "ui_box:rim.action:screen.on",
      holdLeave: true,
      holdBend: true,
    });

    expect(presenceRequests(h, "hide")).toHaveLength(1);
    await resolveLeave();

    expect(syncs(h)).toHaveLength(1);
    expect(imageBends(h, "box")).toHaveLength(1);
    expect(textWrites(h, "dialogue").some((m: any) => !m.params.held)).toBe(false);

    await resolveBends();
    expect(textWrites(h, "dialogue").some((m: any) => !m.params.held)).toBe(true);
  });
});
