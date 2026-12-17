import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define config.ui {
  layouts_initial = { }
}

define image.SPRITE {
  src = "https://example.com/hero.png"
}

define image.OTHER {
  src = "https://example.com/other.png"
}

define style.dialogue {
  opacity = 1
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

define style.action {
  opacity = 1
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

layout main {
  portrait {
    image
  }
  dialogue #clear {
    text
  }
  action #clear {
    text
  }
}

scene start
  [[show portrait SPRITE]]
end
`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const batches = (h: UIHarness) => h.messages.filter((m: any) => (m?.method === "ui/batch" && m?.params?.beat !== undefined));

const imageWrites = (messages: any[], target: string) =>
  wire(messages).filter((m: any) => m?.method === "ui/write-image" && m.params?.target === target);

const typed = (text: string, pause = 0.05) => [...text].map((letter, i) => ({ text: letter, after: i * pause }));

async function tick(coordinator: Coordinator<Game>, times = 10) {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
}

async function scene() {
  const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing });
  await h.ready;
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const ui = h.game.module.ui;
  h.jumpToFlow("start");
  ui.setMotion(true);
  await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
  h.releasePresence();
  await flushMicrotasks(30);
  const action = new Coordinator(h.game, { end: 0, text: { action: typed("The doors shut.") } } as any);
  await tick(action);
  clock.now = 300;
  h.releasePresence();
  await flushMicrotasks(40);
  await tick(action, 1);
  h.reset();
  return { h, clock };
}

const newPicture = { portrait: [{ control: "show", assets: ["OTHER"] }] };

const POSES = ["mia@happy", "mia@sad"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const SAME_BOX = `define character.mia {
  name = "MIA"
}

layout main {
  stage {
    cast {
      template.actor {
        portrait #clear { image }
      }
    }
  }
}

screen textbox {
  frame {
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

define style.frame {
  transition_property = "layout"
  transition_duration = "0.2s"
}

scene start
  [[mia@happy]]
  MIA: What?
  [[mia@sad]]
  MIA: Go?
end
`;

const heldTextWrites = (messages: any[], target: string) =>
  wire(messages).filter((m: any) => m?.method === "ui/write-text" && m.params?.target === target && m.params.held);

describe("a beat whose pictures wait for its motion tells the player about them in its first batch (#3546)", () => {
  test("the batch that changes the box carries the beat's held picture writes, and the batch that shows them later sends the same writes", async () => {
    const { h, clock } = await scene();
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture } as any);
    await tick(coordinator);

    const [first, ...rest] = batches(h);
    expect(rest).toEqual([]);
    expect(imageWrites([first], "portrait")).toEqual([]);
    const waits = (first.params.waitsForPictures ?? []) as any[];
    expect(waits.map((m: any) => [m.method, m.params.target])).toEqual([["ui/write-image", "portrait"]]);
    expect(typeof first.params.beat).toBe("number");
    expect(waits[0].params.instructions.find((i: any) => i.control === "show")?.content).toBeDefined();

    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    clock.now = 900;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);

    const later = batches(h).slice(1);
    const [shown] = imageWrites(later, "portrait");
    expect(shown?.id).toBe(waits[0].id);
    expect(shown?.params.instructions).toEqual(waits[0].params.instructions.map((i: any) => expect.objectContaining({ control: i.control })));
    expect(later.every((batch: any) => batch.params.waitsForPictures === undefined)).toBe(true);
    expect(later.map((batch: any) => batch.params.beat)).toEqual(later.map(() => first.params.beat));
  });

  test("a beat that causes no motion sends its pictures in its one batch and names none to wait for", async () => {
    const { h, clock } = await scene();
    const first = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Hi.") } } as any);
    await tick(first);
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(first, 1);
    const earlier = batches(h).map((batch: any) => batch.params.beat);
    h.reset();

    clock.now = 900;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Again.") }, image: newPicture } as any);
    await tick(coordinator);
    const sent = batches(h);
    expect(imageWrites(sent, "portrait")).toHaveLength(1);
    expect(sent.every((batch: any) => batch.params.waitsForPictures === undefined)).toBe(true);
    expect(sent.every((batch: any) => typeof batch.params.beat === "number" && !earlier.includes(batch.params.beat))).toBe(true);
  });

  test("the first batch after a step back carries a beat number no earlier batch carried", async () => {
    const { h, clock } = await scene();
    const first = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Hi.") } } as any);
    await tick(first);
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(first, 1);
    const earlier = batches(h).map((batch: any) => batch.params.beat);
    expect(earlier.every((line: unknown) => typeof line === "number")).toBe(true);
    h.reset();
    await h.game.module.ui.onRestore();
    await flushMicrotasks(40);
    clock.now = 900;
    new Coordinator(h.game, { end: 0, text: { dialogue: typed("Again.") } } as any, { settled: "restored" });
    await flushMicrotasks(40);
    const after = batches(h).map((batch: any) => batch.params.beat);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((line: unknown) => typeof line === "number" && !earlier.includes(line))).toBe(true);
  });

  test("a beat shown settled after a waiting beat carries its own beat number", async () => {
    const { h } = await scene();
    const waiting = new Coordinator(h.game, { end: 0, text: { dialogue: typed("One.") }, image: newPicture } as any);
    await tick(waiting);
    const [first] = batches(h);
    expect(first.params.waitsForPictures).toBeDefined();
    h.reset();
    new Coordinator(h.game, { end: 0, text: { dialogue: typed("Two.") } } as any, { settled: "presented" });
    await flushMicrotasks(40);
    const settled = batches(h);
    expect(settled.length).toBeGreaterThan(0);
    expect(settled.every((batch: any) => typeof batch.params.beat === "number" && batch.params.beat !== first.params.beat)).toBe(true);
  });

  test("a batch composed at the story's end, after a waiting beat, carries a beat number of its own", async () => {
    const { h } = await scene();
    const waiting = new Coordinator(h.game, { end: 0, text: { dialogue: typed("One.") }, image: newPicture } as any);
    await tick(waiting);
    const [first] = batches(h);
    expect(first.params.waitsForPictures).toBeDefined();
    h.reset();
    (h.game as any).endStory("fin");
    await flushMicrotasks(40);
    const ui = h.game.module.ui as any;
    expect(ui.beginCompose("display")).toBe(true);
    ui.style.update("dialogue", { display: "none" });
    ui.sendCompose(ui._compose);
    await flushMicrotasks(20);
    const ending = batches(h);
    expect(ending.length).toBeGreaterThan(0);
    expect(ending.every((batch: any) => typeof batch.params.beat === "number" && batch.params.beat !== first.params.beat)).toBe(true);
  });

  test("a beat's batch sent only once the next beat has begun carries its own beat's number", async () => {
    const { h } = await scene();
    const ui = h.game.module.ui;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    ui.beginBeat(100, ui.startBeat());
    expect(ui.beginCompose("beat")).toBe(true);
    ui.composeWait(gate);
    void ui.endCompose({ time: 100 });
    ui.closeBeat();
    await flushMicrotasks(10);
    expect(batches(h)).toEqual([]);
    ui.beginBeat(200, ui.startBeat());
    expect(ui.beginCompose("beat")).toBe(true);
    open();
    void ui.endCompose({ time: 200 });
    ui.closeBeat();
    await flushMicrotasks(20);
    const [late, next] = batches(h);
    expect(typeof late?.params.beat).toBe("number");
    expect(typeof next?.params.beat).toBe("number");
    expect(late.params.beat).not.toBe(next.params.beat);
  });

  test("a restore while a beat plays out leaves every later batch of that beat, its removal batch included, with the beat's own number", async () => {
    const { h, clock } = await scene();
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture } as any);
    await tick(coordinator);
    const [first] = batches(h);
    expect(first.params.waitsForPictures).toBeDefined();
    await h.game.module.ui.onRestore();
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    clock.now = 900;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    const later = batches(h).slice(1);
    expect(imageWrites(later, "portrait").length).toBeGreaterThan(0);
    expect(later.length).toBeGreaterThan(1);
    expect(later.map((batch: any) => batch.params.beat)).toEqual(later.map(() => first.params.beat));
  });

  test("a preview-played beat keeps its own number on every batch after the preview's own reset", async () => {
    const { h, clock } = await scene();
    h.game.context.system.previewing = true;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture } as any, { played: () => {} });
    await tick(coordinator);
    const [first] = batches(h);
    expect(first?.params.waitsForPictures).toBeDefined();
    h.game.module.ui.onPreview();
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    clock.now = 900;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    const later = batches(h).slice(1);
    expect(imageWrites(later, "portrait").length).toBeGreaterThan(0);
    expect(later.map((batch: any) => batch.params.beat)).toEqual(later.map(() => first.params.beat));
  });

  test("a composition that joins a beat in motion carries that beat's number, even after a handler ran", async () => {
    const { h } = await scene();
    const ui = h.game.module.ui;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture } as any);
    await tick(coordinator);
    const [first] = batches(h);
    expect(first.params.waitsForPictures).toBeDefined();
    ui.onPreview();
    expect(ui.beginCompose("beat")).toBe(true);
    ui.joinBeat();
    ui.style.update("dialogue", { opacity: "0.9" });
    await ui.endCompose({ time: 500 });
    await flushMicrotasks(20);
    const sent = batches(h);
    expect(sent).toHaveLength(2);
    expect(sent[1].params.beat).toBe(first.params.beat);
  });

  test("a beat whose assets arrive after a handler ran keeps its own number, and its show-whole batch carries the same", async () => {
    const { h } = await scene();
    const assets = h.game.module.assets as any;
    let ready = false;
    const prepare = assets.prepareBeat.bind(assets);
    const isReady = assets.isReady.bind(assets);
    const trigger = assets.trigger.bind(assets);
    assets.prepareBeat = () => 999;
    assets.isReady = (id: number) => (id === 999 ? ready : isReady(id));
    assets.trigger = (id: number) => (id === 999 ? undefined : trigger(id));
    try {
      const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Wait.") }, image: newPicture } as any);
      expect(batches(h)).toEqual([]);
      h.game.module.ui.onPreview();
      ready = true;
      coordinator.recheckReadiness();
      await flushMicrotasks(30);
      const [opening] = batches(h);
      expect(opening).toBeDefined();
      (coordinator as any).showWhole();
      await flushMicrotasks(30);
      const all = batches(h);
      expect(all.length).toBeGreaterThanOrEqual(2);
      expect(all.map((batch: any) => batch.params.beat)).toEqual(all.map(() => opening.params.beat));
    } finally {
      assets.prepareBeat = prepare;
      assets.isReady = isReady;
      assets.trigger = trigger;
    }
  });

  test("a beat that keeps its box, whose frame animates layout, and replaces a shown portrait holds back its new words and names the new pose in its first batch", async () => {
    const h = createHarness(SAME_BOX, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing, assets: POSES as never });
    await h.ready;
    expect(h.errors).toEqual([]);
    const clock = { now: 0 };
    h.game.context.system.now = () => clock.now;
    h.game.module.ui.setMotion(true);
    h.jumpToFlow("start");
    const play = async (expected: string) => {
      const beat = h.nextBeat()!;
      expect(beat.text?.["dialogue"]?.map((e: any) => e.text).join("")).toBe(expected);
      const coordinator = new Coordinator(h.game, beat as any);
      await tick(coordinator);
      return coordinator;
    };
    const first = await play("What?");
    for (let i = 0; i < 3; i += 1) {
      clock.now += 300;
      h.releasePresence();
      await flushMicrotasks(40);
      await tick(first, 1);
    }
    h.reset();

    await play("Go?");
    const [opening] = batches(h);
    expect(heldTextWrites([opening], "dialogue")).toHaveLength(1);
    expect(imageWrites([opening], "portrait").filter((m: any) => m.params.instructions.some((i: any) => i.control === "show"))).toEqual([]);
    const waits = (opening.params.waitsForPictures ?? []) as any[];
    expect(typeof opening.params.beat).toBe("number");
    expect(waits.map((m: any) => [m.method, m.params.target, m.params.instructions.find((i: any) => i.control === "show")?.content?.imageNames])).toEqual([
      ["ui/write-image", "portrait", "mia@sad"],
    ]);
  });
});
