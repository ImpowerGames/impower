import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.speech default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="shape.small"><path data-name="rim" d="M0,30 L100,30 L100,70 L0,70Z" fill="#000"/></g>
</svg>`;

const ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as any[];

const SPEECH = "ui_box:shape.speech";
const ACTION = "ui_box:shape.action";
const SMALL = "ui_box:shape.small";

const SOURCE = `define config.ui {
  layouts_initial = { "textbox" }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.2
  }
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  width = "40em"
  transition = "layout 0.2s"
  (@showing(action)) { width = "30em" }
}

define style.box {
  image = "${SPEECH}"
  (@showing(action)) { image = "${ACTION}" }
  (@speaker(nobody)) { image = "${SMALL}" }
}

scene start
  SAM: Hello there.
  They leave.
  SAM: Back again.
  They go.
end
`;

const PLAIN = `define config.ui {
  layouts_initial = { "textbox" }
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  width = "40em"
  transition = "layout 0.2s"
  (@showing(action)) { width = "30em" }
}

define style.action {
  transition = "opacity 0.2s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

scene start
  SAM: Hello there.
  They leave.
  SAM: Back again.
  They go.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) => (m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m]));

const batches = (h: UIHarness): any[] => h.messages.filter((m: any) => m?.method === "ui/batch");

const requestsIn = (messages: any[], method: string): any[] => wire(messages).filter((m: any) => m?.method === method);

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

const drawnBy = (write: any): string[] => write.instructions.flatMap((i: any) => (i.content ? [i.content.imageNames] : []));

const recordOf = (h: UIHarness, id: string, state: any = (h.game.module.ui as any)._state): any => state.styleImage?.[id];

const shownBy = (record: any): string | undefined =>
  record?.shows?.findLast((e: any) => e.control === "show" && e.assets?.length)?.assets.join(" ");

interface Bends {
  message: any;
  choices: { element: string; writes: any[]; initial?: any[] }[];
}

const bendsIn = (messages: any[]): Bends[] => requestsIn(messages, "ui/style-bends").map((message) => ({ message, choices: message.params.choices }));

async function player(source = SOURCE) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
    assets: ASSETS,
  });
  expect(h.errors).toEqual([]);
  await h.ready;
  await flushMicrotasks(10);
  h.jumpToFlow("start");
  const answered = new Set<unknown>();
  let coordinator: Coordinator<any> | undefined;
  const answer = (request: any, result: unknown) => {
    answered.add(request.id);
    h.game.connection.receive({ jsonrpc: "2.0", id: request.id, method: request.method, result } as any);
  };
  const report = (params: object) => h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params } as any);
  const pump = async (rounds = 10) => {
    for (let i = 0; i < rounds; i += 1) {
      await flushMicrotasks(20);
      for (const request of wire(h.messages)) {
        if (!("id" in request) || answered.has(request.id)) {
          continue;
        }
        if (request.method === "ui/presence") {
          answer(request, request.params.effects.map((e: any) => e.element));
        } else if (request.method === "ui/layout") {
          answer(request, []);
        }
      }
      coordinator?.onUpdate({ deltaMS: 100 } as Clock);
    }
    await flushMicrotasks(20);
  };
  const line = async () => {
    const beat = h.nextBeat();
    if (!beat) {
      throw new Error("the scene has no more beats");
    }
    h.reset();
    coordinator = new Coordinator(h.game, beat);
    await pump();
  };
  const click = async () => {
    coordinator!.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as any);
    await pump();
  };
  return { h, pump, line, click, report, answer };
}

type Player = Awaited<ReturnType<typeof player>>;

async function shownFirst(p: Player, picture = SPEECH): Promise<string> {
  await p.line();
  const [box] = idsOf(p.h, "box");
  p.report({ element: box, image: picture });
  await p.pump();
  return box!;
}

describe("the batch that changes what a style may choose carries the writes for its pictures (#3800)", () => {
  test("the line's first batch holds the writes for the pictures the frame's box may show, and nothing is asked", async () => {
    const p = await player();
    const box = await shownFirst(p);
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);

    await p.line();
    const [first] = batches(p.h);
    const [bend, ...others] = bendsIn([first]);
    expect(others).toEqual([]);
    expect(bend?.choices.map(({ element }) => element)).toEqual([box]);
    expect(bend!.choices[0]!.writes.flatMap(drawnBy).sort()).toEqual([ACTION, SMALL]);
    expect(requestsIn(p.h.messages, "ui/style-images")).toEqual([]);

    p.report({ element: box, image: ACTION, played: true, bend: bend!.message.params.bend });
    expect(shownBy(recordOf(p.h, box))).toBe(ACTION);
    expect(recordOf(p.h, box).wrote).toBe(ACTION);
    await p.pump();
    expect(requestsIn(p.h.messages, "ui/write-image").filter((m) => m.params.target === "box")).toEqual([]);
    expect(requestsIn(p.h.messages, "ui/style-images")).toEqual([]);
  });

  test("a save taken before the page reports a line's choice loads and takes the picture the loaded page names", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    expect(bendsIn(p.h.messages)).toHaveLength(1);

    const checkpoint = p.h.game.save();
    expect(shownBy(recordOf(p.h, box, JSON.parse(checkpoint).modules.ui))).toBe(SPEECH);

    const loaded = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, assets: ASSETS, loadCheckpoint: checkpoint });
    await loaded.ready;
    await flushMicrotasks(20);
    const [again] = idsOf(loaded, "box");
    loaded.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: again, image: ACTION } } as any);
    await flushMicrotasks(20);
    expect(shownBy(recordOf(loaded, again!))).toBe(ACTION);
    expect(requestsIn(loaded.messages, "ui/write-image").findLast((m) => m.params.target === "box").params.instant).toBe(true);
  });

  test("a line whose choice the page never reports leaves the next line's choice alone", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    const [silent] = bendsIn(p.h.messages);
    await p.click();
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);

    await p.line();
    const [next] = bendsIn(p.h.messages);
    expect(next!.message.params.bend).not.toBe(silent!.message.params.bend);
    p.report({ element: box, image: ACTION, played: true, bend: next!.message.params.bend });
    await p.pump();
    expect(shownBy(recordOf(p.h, box))).toBe(ACTION);
    expect(shownBy(recordOf(p.h, box, JSON.parse(p.h.game.save()).modules.ui))).toBe(ACTION);
  });

  test("a game whose styles name no picture sends no bend and no choice", async () => {
    const p = await player(PLAIN);
    const sent: any[] = [];
    for (let i = 0; i < 4; i += 1) {
      await p.line();
      sent.push(...p.h.messages);
    }
    expect(requestsIn(sent, "ui/layout").length).toBeGreaterThan(0);
    expect(requestsIn(sent, "ui/presence").length).toBeGreaterThan(0);
    expect(requestsIn(sent, "ui/presence").filter((m) => "bend" in m.params)).toEqual([]);
    expect(requestsIn(sent, "ui/style-bends")).toEqual([]);
    expect(requestsIn(sent, "ui/style-images")).toEqual([]);
  });
});
