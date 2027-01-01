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

const SOURCE = `override config.ui {
  layouts_initial = { }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.2
  }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (>> frame) {
    width = "40em"
    transition = "layout 0.2s"
  }
  (@showing(action)) { (>> frame) { width = "30em" } }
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

const PLAIN = `override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (>> frame) {
    width = "40em"
    transition = "layout 0.2s"
  }
  (@showing(action)) { (>> frame) { width = "30em" } }
}

override style.action {
  (> content) {
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  SAM: Hello there.
  They leave.
  SAM: Back again.
  They go.
end
`;

const LATE_GUEST = `override config.ui {
  layouts_initial = { "stage" }
}

define morph.unfold {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
  }
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

replace layout stage {
  guest {
    image
    box { image }
  }
}

override style.stage {
  (>> guest) {
    opacity = 1
    transition = "opacity 0.3s linear"
    (@initial) { opacity = 0 }
  }
}

define style.box {
  image = "${SPEECH}"
  (@showing(action)) { image = "${ACTION}" }
  (@initial) { image = "${SMALL}" }
}

scene start
  SAM: Hello.
  [[show guest ${SPEECH} after 0.4s]] They leave.
end
`;

const LEAVING_GUEST = LATE_GUEST.replace("  (@initial) { opacity = 0 }", "  (@initial) { opacity = 0 }\n  (@hide) { opacity = 0 }")
  .replace(`(@initial) { image = "${SMALL}" }`, `(@hide) { image = "${SMALL}" }`)
  .replace(/scene start[\s\S]*/, `scene start
  [[show guest ${SPEECH}]] SAM: Hello.
  [[hide guest]] <speed=0>Gone.
  [[show guest ${SPEECH}]] SAM: Again.
end
`);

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
    holdWords: true,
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
  const pump = async (rounds = 10, ends = true) => {
    for (let i = 0; i < rounds; i += 1) {
      await flushMicrotasks(20);
      for (const request of wire(h.messages)) {
        if (!("id" in request) || answered.has(request.id)) {
          continue;
        }
        if (request.method === "ui/presence" && ends) {
          answer(request, request.params.effects.map((e: any) => e.element));
        } else if (request.method === "ui/layout") {
          answer(request, []);
        }
      }
      if (!requestsIn(h.messages, "ui/style-bends").some((request) => !answered.has(request.id))) {
        h.releaseWords();
      }
      coordinator?.onUpdate({ deltaMS: 100 } as Clock);
    }
    await flushMicrotasks(20);
  };
  const line = async (ends = true) => {
    const beat = h.nextBeat();
    if (!beat) {
      throw new Error("the scene has no more beats");
    }
    h.reset();
    coordinator = new Coordinator(h.game, beat);
    await pump(10, ends);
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

    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: bend!.message.params.bend });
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
    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: next!.message.params.bend });
    await p.pump();
    expect(shownBy(recordOf(p.h, box))).toBe(ACTION);
    expect(shownBy(recordOf(p.h, box, JSON.parse(p.h.game.save()).modules.ui))).toBe(ACTION);
  });

  test("a line that returns to the first picture, sent before the page reported the line between, holds the write back from every picture", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    const [between] = bendsIn(p.h.messages);
    await p.click();

    await p.line();
    const [next] = bendsIn(p.h.messages);
    const back = next!.choices[0]!.writes.filter((write) => write.picture === SPEECH);
    expect(back.map(({ from }) => from).sort()).toEqual([ACTION, SMALL]);
    expect(back.every((write) => !write.instant && drawnBy(write).join() === SPEECH)).toBe(true);

    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: between!.message.params.bend });
    p.report({ element: box, image: SPEECH, stands: SPEECH, drew: true, bend: next!.message.params.bend });
    await p.pump();
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);
    expect(requestsIn(p.h.messages, "ui/write-image").filter((m) => m.params.target === "box")).toEqual([]);
  });

  test("a line that starts while the last line's box still bends sends the pictures to bend to from where that one goes", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    const [running] = bendsIn(p.h.messages);
    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: running!.message.params.bend });
    p.h.releaseWords();
    await p.pump();

    await p.line();
    const [next] = bendsIn(p.h.messages);
    const back = next!.choices[0]!.writes.filter((write) => write.picture === SPEECH);
    expect(back.map(({ from }) => from ?? ACTION)).toContain(ACTION);
    p.report({ element: box, image: SPEECH, stands: SPEECH, drew: true, bend: next!.message.params.bend });
    p.answer(running!.message, []);
    await p.pump();
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);
  });

  test("a line whose picture the page could not play draws it over the one the page says it stands on", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    await p.click();
    await p.line();
    const [next] = bendsIn(p.h.messages);
    p.report({ element: box, image: SPEECH, stands: ACTION, bend: next!.message.params.bend });
    await p.pump();
    const writes = requestsIn(p.h.messages, "ui/write-image").filter((m) => m.params.target === "box");
    expect(writes.map((m) => m.params.instructions.flatMap((i: any) => (i.content ? [i.content.imageNames] : [])))).toEqual([[SPEECH]]);
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);
  });

  test("a report for a bend that has ended changes nothing", async () => {
    const p = await player();
    const box = await shownFirst(p);
    await p.line();
    const [bend] = bendsIn(p.h.messages);
    const { bend: id } = bend!.message.params;
    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: id });
    p.answer(bend!.message, [box]);
    await p.pump();
    const sent = p.h.messages.length;
    p.report({ element: box, image: SMALL, stands: SMALL, drew: true, bend: id });
    p.report({ element: box, image: SMALL, stands: ACTION, bend: id });
    await flushMicrotasks(20);
    expect(shownBy(recordOf(p.h, box))).toBe(ACTION);
    expect(requestsIn(p.h.messages.slice(sent), "ui/write-image")).toEqual([]);
  });

  test("a report for a bend sent before a save was loaded changes nothing", async () => {
    const p = await player();
    const box = await shownFirst(p);
    const checkpoint = p.h.game.save();
    await p.line();
    const [bend] = bendsIn(p.h.messages);
    p.h.game.load(checkpoint);
    await flushMicrotasks(20);
    const sent = p.h.messages.length;
    p.report({ element: box, image: ACTION, stands: ACTION, drew: true, bend: bend!.message.params.bend });
    await flushMicrotasks(20);
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);
    expect(requestsIn(p.h.messages.slice(sent), "ui/write-image")).toEqual([]);
  });

  test("a box that arrives later in a line that also changes its picture is chosen for by its arrival alone", async () => {
    const p = await player(LATE_GUEST);
    await p.line();
    const [box] = idsOf(p.h, "box");
    await p.line();
    const arrivals = requestsIn(p.h.messages, "ui/presence").flatMap((m) => m.params.bend?.choices ?? []);
    expect(arrivals.map(({ element }: any) => element)).toEqual([box]);
    expect(bendsIn(p.h.messages).flatMap(({ choices }) => choices.map(({ element }) => element))).not.toContain(box);
  });

  test("a box with a picture for its departure alone, shown again while it leaves, bends back from that picture", async () => {
    const p = await player(LEAVING_GUEST);
    const box = await shownFirst(p);
    await p.line(false);
    const [hide] = requestsIn(p.h.messages, "ui/presence");
    expect(hide.params.bend.choices.map(({ element }: any) => element)).toEqual([box]);
    p.report({ element: box, image: SMALL, stands: SMALL, drew: true, bend: hide.params.bend.bend });

    await p.line(false);
    const [show] = requestsIn(p.h.messages, "ui/presence");
    expect(show.params.effects).toMatchObject([{ presence: "show", returns: true }]);
    const [choice] = show.params.bend.choices;
    expect(choice.element).toBe(box);
    expect(choice.initial.map(({ picture }: any) => picture)).toEqual([SMALL]);
    expect(choice.writes.filter(({ from }: any) => from === SMALL).map(({ picture }: any) => picture).sort()).toEqual([ACTION, SPEECH]);
    p.report({ element: box, image: SPEECH, stands: SPEECH, drew: true, bend: show.params.bend.bend });
    await p.pump();
    expect(shownBy(recordOf(p.h, box))).toBe(SPEECH);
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
