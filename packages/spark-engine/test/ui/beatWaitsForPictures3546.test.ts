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

const WITH_PANEL = `${SOURCE.replace("layouts_initial = { }", 'layouts_initial = { "main", "panel" }')}
layout panel {
  note { text "Note" }
}

define style.panel {
  opacity = 1
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

define style.main {
  transition = "layout 0.2s"
}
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

async function scene(source = SOURCE) {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, holdPresence: true, holdLayout: true, beforeConnect: playing });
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
  h.releaseLayout();
  await flushMicrotasks(40);
  await tick(action, 1);
  h.reset();
  return { h, clock };
}

const closesPanel = { layout: { panel: [{ control: "close", name: "panel" }] } };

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
  speakername #clear { text }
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
    (h.game as any)._beats.endStory("fin");
    await flushMicrotasks(40);
    const ui = h.game.module.ui as any;
    expect(ui.composer.composing).toBe(false);
    ui.composer.composeDisplay(() => {
      expect(ui.composer.kind).toBe("display");
      ui.style.update("dialogue", { display: "none" });
    });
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

  test("a restore while a beat plays out leaves every later batch of that beat with the beat's own number", async () => {
    const { h, clock } = await scene(WITH_PANEL);
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture, ...closesPanel } as any);
    await tick(coordinator);
    const [first] = batches(h);
    expect(first.params.waitsForPictures).toBeDefined();
    await h.game.module.ui.onRestore();
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    h.releaseLayout();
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
    const { h } = await scene(WITH_PANEL);
    const ui = h.game.module.ui;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture, ...closesPanel } as any);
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

  async function sameBox(source: string) {
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing, assets: POSES as never });
    await h.ready;
    expect(h.errors).toEqual([]);
    const clock = { now: 0 };
    h.game.context.system.now = () => clock.now;
    h.game.module.ui.setMotion(true);
    h.jumpToFlow("start");
    const play = async (expected: string) => {
      const beat = h.nextBeat()!;
      expect(beat.text?.["dialogue"]?.map((e: any) => e.text).join("")).toContain(expected);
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
    return batches(h)[0];
  }

  test("a beat that keeps its box, whose frame animates layout, and replaces a shown portrait before its words shows the new pose in its first batch and holds back its new words", async () => {
    const opening = await sameBox(SAME_BOX);
    expect(heldTextWrites([opening], "dialogue")).toHaveLength(1);
    const writes = imageWrites([opening], "portrait").filter((m: any) => m.params.instructions.length > 0);
    expect(shownNames(writes)).toEqual([["portrait", "mia@sad"]]);
    expect(writes[0].params.time).toBe(opening.params.time);
    expect(opening.params.waitsForPictures).toBeUndefined();
  });

  test("a beat that keeps its box, whose frame animates layout, and replaces a shown portrait after its words holds back its new words and names the new pose in its first batch", async () => {
    const opening = await sameBox(SAME_BOX.replace("  [[mia@sad]]\n  MIA: Go?", "  MIA: Go? [[mia@sad]]"));
    expect(heldTextWrites([opening], "dialogue")).toHaveLength(1);
    expect(imageWrites([opening], "portrait").filter((m: any) => m.params.instructions.some((i: any) => i.control === "show"))).toEqual([]);
    expect(typeof opening.params.beat).toBe("number");
    const waits = opening.params.waitsForPictures as any[];
    expect(waits.map((m: any) => m.method)).toEqual(["ui/write-image"]);
    expect(shownNames(waits)).toEqual([["portrait", "mia@sad"]]);
  });
});

const BOX_ART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="rim.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z" fill="#000"/></g>
</svg>`;

const BOX_ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX_ART }];

const BOX_SWAP = `define character.hero {
  name = "HERO"
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  speakername #clear { text }
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  transition_property = "layout"
  transition_duration = "0.2s"
}

define style.box {
  image = "ui_box"
  (@showing(action)) {
    image = "ui_box:rim.action"
  }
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
  (@speaker(hero)) { opacity = 1 }
}

scene start
  The doors shut.
  HERO: Come on.
end
`;

describe("a line whose layout change gives a styled box another picture names that picture in its first batch (#3546)", () => {
  test("the first batch of the line into the dialogue box carries the box's dialogue picture among its settled pictures, and settles to a stage that no longer shows the action layout", async () => {
    const { h } = await twoLines(BOX_SWAP);
    const [opening] = batches(h);
    const pictures = (opening.params.settledPictures ?? []) as any[];
    expect(pictures.map((m: any) => [m.method, m.params.target, m.params.instructions.find((i: any) => i.control === "show")?.content?.imageNames])).toContainEqual([
      "ui/write-image",
      "box",
      "ui_box",
    ]);
    const settles = wire(opening.params.settledBy ?? []);
    const showing = settles.find((m: any) => m.method === "ui/showing");
    expect(showing?.params).toMatchObject({ reset: true });
    expect(showing?.params.changes).toEqual({});
  });

  test("a line whose speaker flips the box's style names the box's picture for the new speaker in its first batch", async () => {
    const { h } = await twoLines(SPEAKER_BOX);
    const [opening] = batches(h);
    expect(shownNames(opening.params.settledPictures)).toContainEqual(["box", "ui_box:rim.action"]);
  });

  test("a line whose outgoing layout leaves with no hide motion names the box's picture for the incoming layout in its first batch", async () => {
    const { h } = await twoLines(NO_HIDE_SWAP);
    const [opening] = batches(h);
    expect(shownNames(opening.params.settledPictures)).toContainEqual(["box", "ui_box"]);
  });

  test("a line that hides a slot as it leaves settles with that slot hidden and names the box's picture without it", async () => {
    const { h } = await twoLines(LEAVING_NAMEPLATE);
    const [opening] = batches(h);
    const nameplate = (h.game.module.ui as any).findElements("speakername", true)[0];
    const settles = wire(opening.params.settledBy ?? []);
    expect(settles).toContainEqual(expect.objectContaining({ method: "ui/update", params: expect.objectContaining({ element: nameplate.id, style: { display: "none" } }) }));
    expect(shownNames(opening.params.settledPictures)).toContainEqual(["box", "ui_box"]);
  });

  test("a style-picture holder inside a slot that leaves or stays hidden is omitted from settledPictures", async () => {
    const { h } = await twoLines(LEAVING_NAMEPLATE_WITH_ART);
    const [opening] = batches(h);
    const nameplate = (h.game.module.ui as any).findElements("speakername", true)[0];
    const settles = wire(opening.params.settledBy ?? []);
    expect(settles).toContainEqual(expect.objectContaining({ method: "ui/update", params: expect.objectContaining({ element: nameplate.id, style: { display: "none" } }) }));
    expect(shownNames(opening.params.settledPictures)).toContainEqual(["box", "ui_box"]);
    expect(shownNames(opening.params.settledPictures).filter(([target]) => target === "nameplate_art")).toEqual([]);
  });

  test("with a recorded style picture, settledPictures excludes the shown one, resolves change morphs from it, and restores the change counter between candidates so the later write matches", async () => {
    const answered = new Set<unknown>();
    const answerStyleImages = (harness: ReturnType<typeof createHarness>, image: string) => {
      for (const req of wire(harness.messages).filter((m: any) => m?.method === "ui/style-images" && "id" in m && !answered.has(m.id))) {
        answered.add(req.id);
        harness.game.connection.receive({
          jsonrpc: "2.0",
          id: req.id,
          method: req.method,
          result: Object.fromEntries(req.params.elements.map((id: string) => [id, image])),
        } as any);
      }
    };
    const { h, clock, second } = await twoLines(RECORDED_BOX, async (harness) => {
      answerStyleImages(harness, "ui_box:rim.action");
      await flushMicrotasks(40);
      const box = (harness.game.module.ui as any).findElements("box", true)[0];
      harness.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: box.id, image: "ui_box:rim.action" } } as any);
      await flushMicrotasks(40);
    });
    const [opening] = batches(h);
    const candidates = (opening.params.settledPictures ?? []) as any[];
    expect(shownNames(candidates).sort()).toEqual([
      ["box", "ui_box"],
      ["box", "ui_box:header.on"],
    ]);
    const morphDef = (m: any) => m.params.instructions.find((i: any) => i.control === "show")?.content?.morph?.plays?.[0]?.definition;
    expect(candidates.every((m) => typeof morphDef(m) === "string" && morphDef(m).length > 0)).toBe(true);
    const secondCandidate = candidates[candidates.length - 1]!;
    const secondPicture = secondCandidate.params.instructions.find((i: any) => i.control === "show")?.content?.imageNames;

    answerStyleImages(h, secondPicture);
    await flushMicrotasks(40);
    for (let i = 0; i < 3; i += 1) {
      clock.now += 300;
      h.releasePresence();
      await flushMicrotasks(40);
      answerStyleImages(h, secondPicture);
      await flushMicrotasks(40);
      await tick(second, 1);
    }
    const box = (h.game.module.ui as any).findElements("box", true)[0];
    if (imageWrites(batches(h), "box").length === 0) {
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: box.id, image: secondPicture } } as any);
      await flushMicrotasks(40);
    }
    const realWrites = imageWrites(batches(h), "box");
    expect(realWrites).toHaveLength(1);
    expect(morphDef(realWrites[0])).toBe(morphDef(secondCandidate));
    expect(secondCandidate.params.instructions[0]?.targetAnimations).toEqual(realWrites[0].params.instructions[0]?.targetAnimations);
  });
});

const SPEAKER_BOX = `define character.sam {
  name = "SAM"
}

define character.hero {
  name = "HERO"
}

layout dialogue {
  box { image }
  speakername #clear { text }
  dialogue #clear { text }
}

define style.box {
  image = "ui_box"
  (@speaker(hero)) {
    image = "ui_box:rim.action"
  }
}

scene start
  SAM: Hi.
  HERO: Come on.
end
`;

const NO_HIDE_SWAP = `define character.hero {
  name = "HERO"
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  speakername #clear { text }
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  transition_property = "layout"
  transition_duration = "0.2s"
}

define style.box {
  image = "ui_box"
  (@showing(action)) {
    image = "ui_box:rim.action"
  }
}

define style.dialogue {
  opacity = 1
  (@initial) { opacity = 0 }
}

scene start
  The doors shut.
  HERO: Come on.
end
`;

const LEAVING_NAMEPLATE = `define character.hero {
  name = "HERO"
}

layout main {
  box { image }
  speakername #clear { text }
  dialogue #clear { text }
  action #clear { text }
}

define style.box {
  image = "ui_box"
  (@showing(speakername)) {
    image = "ui_box:rim.action"
  }
}

define style.speakername {
  opacity = 1
  (@hide) { opacity = 0 }
}

scene start
  HERO: Come on.
  The doors shut.
end
`;


const LEAVING_NAMEPLATE_WITH_ART = `define character.hero {
  name = "HERO"
}

layout main {
  box { image }
  speakername #clear {
    nameplate_art { image }
    text
  }
  dialogue #clear { text }
  action #clear { text }
}

define style.box {
  image = "ui_box"
  (@showing(speakername)) {
    image = "ui_box:rim.action"
  }
}

define style.nameplate_art {
  image = "ui_box"
  (@speaker(hero)) {
    image = "ui_box:rim.action"
  }
}

define style.speakername {
  opacity = 1
  (@hide) { opacity = 0 }
}

scene start
  HERO: Come on.
  The doors shut.
end
`;

const RECORDED_BOX = `define character.hero {
  name = "HERO"
}

define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}

screen textbox {
  frame {
    box { image }
    slot
  }
}

layout dialogue in textbox {
  speakername #clear { text }
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  transition_property = "layout"
  transition_duration = "0.2s"
}

define style.box {
  image = "ui_box"
  (@showing(action)) {
    image = "ui_box:rim.action"
  }
  (@showing(dialogue)) {
    image = "ui_box:header.on"
  }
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

scene start
  The doors shut.
  HERO: Come on.
end
`;


const shownNames = (writes: any[] | undefined) =>
  (writes ?? []).map((m: any) => [m.params.target, m.params.instructions.find((i: any) => i.control === "show")?.content?.imageNames]);

async function twoLines(source: string, between?: (h: ReturnType<typeof createHarness>) => Promise<void>) {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing, assets: BOX_ASSETS as never });
  await h.ready;
  expect(h.errors).toEqual([]);
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  h.game.module.ui.setMotion(true);
  h.jumpToFlow("start");
  const first = new Coordinator(h.game, h.nextBeat()! as any);
  await tick(first);
  for (let i = 0; i < 3; i += 1) {
    clock.now += 300;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(first, 1);
  }
  if (between) {
    await between(h);
  }
  h.reset();
  const second = new Coordinator(h.game, h.nextBeat()! as any);
  await tick(second);
  return { h, clock, second };
}
