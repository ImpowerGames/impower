import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { StylePicturePage, styleBendRequests } from "./harness/stylePicturePage";
import { createHarness, flushMicrotasks, MAIN_URI, type UIHarness } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";
import { withTravels } from "./harness/pictureTravels";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z" fill="#000"/></g>
</svg>`;

const ASSETS = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as any[];

const DEFS = `define character.HERO {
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
`;

const SCENE = `${DEFS}
scene start
  HERO:
    Hello.
  [[show box ui_box:header.on]]
  HERO:
    Again.
  HERO:
    Once more.
  The door opens.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const writes = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length > 0,
  );

const shown = (write: any): string | undefined => write?.params.instructions[0]?.content?.imageNames;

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

const boxId = (h: UIHarness): string => {
  const found = idsOf(h, "box");
  if (found.length !== 1) {
    throw new Error(`expected one box, found ${found.length}`);
  }
  return found[0]!;
};

const report = async (h: UIHarness, image: string, element = boxId(h)) => {
  h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
  await flushMicrotasks(20);
};

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function displayLive(h: UIHarness, answer?: string, ends = true) {
  const beat = h.nextBeat();
  if (!beat) {
    throw new Error("the scene has no more beats");
  }
  const coordinator = new Coordinator(h.game, beat);
  const page = new StylePicturePage(h, () => answer);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    page.play(ends);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
  return { coordinator, page };
}

async function start(opts: Parameters<typeof createHarness>[2] = {}, source = SCENE) {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, beforeConnect: live, assets: ASSETS, ...opts });
  await h.ready;
  await flushMicrotasks(10);
  h.jumpToFlow("start");
  return h;
}

async function opened() {
  const h = await start();
  await displayLive(h);
  h.reset();
  return h;
}

describe("a style's `image` (#3062)", () => {
  test("the program lists the conditions each style's `image` blocks test", async () => {
    const h = await start();
    expect(h.game.program?.styleImages).toEqual({ box: { showing: ["action"], always: true } });
  });

  test("a reported value writes the picture to the element, at once when the element first reports", async () => {
    const h = await opened();
    await report(h, "ui_box");
    const [write] = writes(h);
    expect(shown(write)).toBe("ui_box");
    expect(write.params.instant).toBe(true);
    expect(write.params.instructions[0].content.morph).toBeUndefined();
  });

  test("a report that changes only options carries a change recipe, and an instant show carries none", async () => {
    const h = await opened();
    await report(h, "ui_box");
    h.game.module.ui.setMotion(true);
    h.reset();
    await report(h, "ui_box:shape.action");
    const [changed] = writes(h);
    expect(shown(changed)).toBe("ui_box:shape.action");
    expect(changed.params.instant).toBe(false);
    expect(changed.params.instructions[0].content.morph.plays.map((play: any) => play.morph)).toEqual(["bend"]);
    h.game.module.ui.setMotion(false);
    h.reset();
    await report(h, "ui_box");
    const [instant] = writes(h);
    expect(shown(instant)).toBe("ui_box");
    expect(instant.params.instant).toBe(true);
    expect(instant.params.instructions[0].content.morph).toBeUndefined();
  });

  test("a report of the value already written writes nothing", async () => {
    const h = await opened();
    await report(h, "ui_box");
    h.reset();
    await report(h, "ui_box");
    expect(writes(h)).toEqual([]);
  });

  test("a script line's picture stays until another value is reported", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    expect(shown(writes(h).at(-1))).toBe("ui_box:header.on");
    h.reset();
    await report(h, "ui_box");
    await displayLive(h);
    await report(h, "ui_box");
    expect(writes(h)).toEqual([]);
    await report(h, "ui_box:shape.action");
    expect(writes(h).map(shown)).toEqual(["ui_box:shape.action"]);
  });

  test("a script line's picture gives way when a condition the style's `image` blocks test changes, and the line waits for the bend", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    await displayLive(h);
    h.reset();
    const { page } = await displayLive(h, "ui_box:shape.action");
    const [request] = styleBendRequests(h.messages);
    expect(request.params.choices.map((choice: any) => choice.element)).toEqual([boxId(h)]);
    const [bend] = page.bent;
    expect(bend?.picture).toBe("ui_box:shape.action");
    expect(bend?.write.instructions[0].content.morph.plays.map((play: any) => play.morph)).toEqual(["bend"]);
    expect(writes(h)).toEqual([]);
  });

  test("a beat's bend is sent under the beat's own number, so the beat keeps what the player holds for it (#3546)", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    await displayLive(h);
    h.reset();
    await displayLive(h, "ui_box:shape.action");
    const batches = h.messages.filter((m: any) => (m?.method === "ui/batch" && m?.params?.beat !== undefined));
    const bent = batches.find((batch: any) => wire([batch]).some((m: any) => m?.method === "ui/style-bends"));
    expect(bent).toBeDefined();
    expect(typeof batches[0]?.params.beat).toBe("number");
    expect(bent.params.beat).toBe(batches[0].params.beat);
  });

  test("a picture the player reports while a beat is in motion is sent under that beat's number, so the beat keeps what the player holds for it (#3546)", async () => {
    const h = await opened();
    await report(h, "ui_box");
    const ui = h.game.module.ui as any;
    ui.setMotion(true);
    const beat = ui.startBeat();
    void ui.beginBeat(0, beat);
    expect(ui.motions._beat?.number).toBe(beat);
    h.reset();
    await report(h, "ui_box:shape.action");
    const batches = h.messages.filter((m: any) => (m?.method === "ui/batch" && m?.params?.beat !== undefined));
    const reported = batches.filter((batch: any) => wire([batch]).some((m: any) => m?.method === "ui/write-image" && shown(m) === "ui_box:shape.action"));
    expect(reported).toHaveLength(1);
    expect(reported[0].params.beat).toBe(beat);
  });

  test("a preview replayed with no player attached shows what play shows", async () => {
    const preview = async (text: string) => {
      const line = SCENE.split("\n").findIndex((source) => source.includes(text));
      const h = createHarness(SCENE, line, { reactive: true, autoOpenAll: false, connect: false, assets: ASSETS });
      h.game.setStartFrom({ file: MAIN_URI, line });
      h.game.simulate();
      expect(h.game.simulation).toBe("success");
      await h.reconnect();
      await flushMicrotasks(10);
      await h.preview(line);
      await flushMicrotasks(30);
      h.reset();
      return h;
    };
    const kept = await preview("Once more.");
    await report(kept, "ui_box");
    expect(writes(kept)).toEqual([]);
    const replaced = await preview("The door opens.");
    await report(replaced, "ui_box:shape.action");
    const [write] = writes(replaced);
    expect(shown(write)).toBe("ui_box:shape.action");
    expect(write.params.instant).toBe(true);
  });

  test("a save and a restore keep the picture shown and the one the style last wrote, and the first matching report writes nothing", async () => {
    const original = await opened();
    await report(original, "ui_box");
    await displayLive(original);
    const state = (original.game.module.ui as any)._state;
    const [box] = idsOf(original, "box");
    expect(state.styleImage[box!].held).toBe(true);
    expect(state.styleImage[box!].wrote).toBe("ui_box");
    const checkpoint = original.game.save();

    const h = createHarness(SCENE, 0, { reactive: true, autoOpenAll: false, assets: ASSETS, loadCheckpoint: checkpoint });
    await h.ready;
    await flushMicrotasks(10);
    expect(shown(writes(h).at(-1))).toBe("ui_box:header.on");
    h.reset();
    await report(h, "ui_box");
    expect(writes(h)).toEqual([]);
    await report(h, "ui_box:shape.action");
    expect(writes(h).map(shown)).toEqual(["ui_box:shape.action"]);
  });

  test("an element whose picture is set only inline reports and is written", async () => {
    const source = SCENE.replace("    box { image }\n", "    box { image }\n    tray #image=ui_box:header.on { image }\n");
    const h = await start({}, source);
    await displayLive(h);
    h.reset();
    const [tray] = idsOf(h, "tray");
    await report(h, "ui_box:header.on", tray);
    const written = wire(h.messages).filter(
      (m: any) => m?.method === "ui/write-image" && m.params.target === "tray" && m.params.instructions.length > 0,
    );
    expect(written.map(shown)).toEqual(["ui_box:header.on"]);
  });

  test("two elements of one name each bend when a tested condition changes", async () => {
    const source = SCENE.replace("    box { image }\n", "    box { image }\n    box { image }\n");
    const h = await start({}, source);
    await displayLive(h);
    const boxes = idsOf(h, "box");
    expect(boxes).toHaveLength(2);
    for (const id of boxes) {
      await report(h, "ui_box", id);
    }
    await displayLive(h);
    await displayLive(h);
    h.reset();
    const { page } = await displayLive(h, "ui_box:shape.action");
    expect(page.bent.map(({ element, picture }) => [element, picture])).toEqual(boxes.map((id) => [id, "ui_box:shape.action"]));
  });

  test("hovering back and forth after a condition change rewrites each element without growing the saved state", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    await displayLive(h);
    const { page } = await displayLive(h, "ui_box:shape.action");
    expect(page.bent).toHaveLength(1);
    h.reset();
    await report(h, "ui_box:shape.action");
    expect(writes(h)).toEqual([]);
    for (let hover = 0; hover < 3; hover += 1) {
      await report(h, "ui_box:header.on");
      await report(h, "ui_box:shape.action");
    }
    expect(writes(h)).toHaveLength(6);
    const records = (h.game.module.ui as any)._state.styleImage;
    expect(Object.keys(records)).toEqual([boxId(h)]);
    expect(records[boxId(h)].due).toBeUndefined();
  });

  test("a click that settles a line whose bend is still current draws the bent picture at once", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    await displayLive(h);
    const { coordinator, page } = await displayLive(h, "ui_box:shape.action", false);
    expect(page.bent.map(({ picture }) => picture)).toEqual(["ui_box:shape.action"]);
    h.reset();
    (coordinator as any).showWhole();
    await flushMicrotasks(40);
    expect(writes(h).filter((m: any) => m.params.instant).map(shown)).toEqual(["ui_box:shape.action"]);
  });

  test("a hover while a line's bend is still drawing stays after a click settles the line", async () => {
    const h = await opened();
    await report(h, "ui_box");
    await displayLive(h);
    await displayLive(h);
    const { coordinator, page } = await displayLive(h, "ui_box:shape.action", false);
    expect(page.bent.map(({ picture }) => picture)).toEqual(["ui_box:shape.action"]);
    await report(h, "ui_box:header.on");
    h.reset();
    (coordinator as any).showWhole();
    await flushMicrotasks(40);
    expect(writes(h).map(shown)).not.toContain("ui_box:shape.action");
  });

  test("`@variant(none)` holds on a line with no variant and not on one labelled `none`, as the stylesheet does (#2891)", async () => {
    const source = SCENE.replace("@showing(action)", "@variant(none)").replace(
      /scene start[\s\S]*$/,
      "scene start\n  HERO [quiet]:\n    Hello.\n  HERO [none]:\n    Again.\n  HERO:\n    Unlabelled.\n  HERO [quiet]:\n    Labelled.\nend\n",
    );
    const h = await start({}, source);
    expect(h.game.program?.styleImages).toEqual({ box: { variant: ["none"], always: true } });
    await displayLive(h, "ui_box");
    await report(h, "ui_box");
    h.reset();
    await displayLive(h, "ui_box");
    expect(styleBendRequests(h.messages)).toHaveLength(0);
    h.reset();
    const { page } = await displayLive(h, "ui_box:shape.action");
    expect(styleBendRequests(h.messages)).toHaveLength(1);
    expect(page.bent.map(({ picture }) => picture)).toEqual(["ui_box:shape.action"]);
    h.reset();
    await displayLive(h, "ui_box");
    expect(styleBendRequests(h.messages)).toHaveLength(1);
  });

  test("`@speaker(none)` holds on a line nobody speaks (#2891)", async () => {
    const source = SCENE.replace("@showing(action)", "@speaker(none)").replace(
      /scene start[\s\S]*$/,
      "scene start\n  HERO:\n    Hello.\n  The door opens.\n  HERO:\n    Again.\nend\n",
    );
    const h = await start({}, source);
    expect(h.game.program?.styleImages).toEqual({ box: { speaker: ["none"], always: true } });
    await displayLive(h, "ui_box");
    await report(h, "ui_box");
    h.reset();
    const { page } = await displayLive(h, "ui_box:shape.action");
    expect(page.bent.map(({ picture }) => picture)).toEqual(["ui_box:shape.action"]);
    h.reset();
    await displayLive(h, "ui_box");
    expect(styleBendRequests(h.messages)).toHaveLength(1);
  });
});

describe("a style's `image` through a save, a load and a preview (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const plain = (names: string[]) => names.map((name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data: svg })) as any[];

  const pictures = (messages: any[], target = "box"): { elements?: string[]; picture: string }[] =>
    wire(messages).flatMap((message: any) =>
      message?.method === "ui/write-image" && message.params.target === target
        ? message.params.instructions.length === 0
          ? [{ elements: message.params.elements, picture: "" }]
          : message.params.instructions.flatMap((entry: any) =>
              entry.content?.imageNames ? [{ elements: message.params.elements, picture: entry.content.imageNames }] : [],
            )
        : [],
    );

  test("two elements of one name keep their own pictures through a save and a load", async () => {
    const source = `replace layout main {
  box #image=first { image }
  box #image=second { image }
}

scene start
  Hello.
end
`;
    const options = { assets: plain(["first", "second"]), autoOpenAll: false, reactive: true };
    const original = createHarness(source, 0, options);
    await original.ready;
    const ids = idsOf(original, "box");
    await report(original, "first", ids[0]);
    await report(original, "second", ids[1]);

    const h = createHarness(source, 0, { ...options, loadCheckpoint: original.game.save() });
    await h.ready;
    await flushMicrotasks(10);
    const restored = idsOf(h, "box");
    const shownOn = new Map<string, string>();
    for (const { elements, picture } of pictures(h.messages)) {
      for (const id of elements ?? restored) {
        shownOn.set(id, picture);
      }
    }
    expect(restored.map((id) => shownOn.get(id))).toEqual(["first", "second"]);
    h.reset();
    await report(h, "first", restored[0]);
    await report(h, "second", restored[1]);
    expect(pictures(h.messages)).toEqual([]);
  });

  test("two elements of one name that first report the same picture both draw it", async () => {
    const source = `replace layout main {
  box { image }
  box { image }
}

define style.box {
  image = "first"
  (@showing(action)) { image = "none" }
}

scene start
  Hello.
end
`;
    const h = createHarness(source, 0, { assets: plain(["first"]), autoOpenAll: false, reactive: true });
    await h.ready;
    const boxes = idsOf(h, "box");
    expect(boxes).toHaveLength(2);
    h.reset();
    for (const id of boxes) {
      await report(h, "first", id);
    }
    expect(pictures(h.messages)).toEqual(boxes.map((id) => ({ elements: [id], picture: "first" })));
  });

  test("two elements of one name showing different pictures are each cleared", async () => {
    const source = `replace layout main {
  box { image }
  box { image }
}

define style.box {
  image = "first"
  (@hovered) { image = "second" }
}

scene start
  Hello.
end
`;
    const h = createHarness(source, 0, { assets: plain(["first", "second"]), autoOpenAll: false, reactive: true });
    await h.ready;
    const boxes = idsOf(h, "box");
    await report(h, "first", boxes[0]);
    await report(h, "second", boxes[1]);
    h.reset();
    for (const id of boxes) {
      await report(h, "none", id);
    }
    expect(pictures(h.messages)).toEqual(boxes.map((id) => ({ elements: [id], picture: "" })));
    expect((h.game.module.ui as any)._state.image?.box).toBeUndefined();
  });

  test("a condition a sibling's picture tests leaves a script picture held", async () => {
    const source = `replace layout main {
  frame {
    box { image }
    tray { image }
  }
}

layout hud {
  ribbon { text "HUD" }
}

override style.main {
  (>> frame) {
    (box) {
      image = "first"
    }
    (tray) { image = "first" }
  }
  (@showing(hud)) {
    (>> frame) {
      (box) {
        image = "second"
      }
    }
  }
}

scene start
  [[show tray second]] First cue.
  [[open hud]] The HUD opens.
end
`;
    const h = createHarness(source, 0, { assets: plain(["first", "second"]), autoOpenAll: false, reactive: true });
    await h.ready;
    expect(h.game.program?.styleImages).toEqual({ "main frame box": { showing: ["hud"], always: true }, "main frame tray": { always: true } });
    const [tray] = idsOf(h, "tray");
    await report(h, "first", tray);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    expect(pictures(h.messages, "tray").at(-1)?.picture).toBe("second");
    h.reset();
    await h.display(h.nextBeat()!, true);
    expect(h.game.module.ui.showingNames()).toContain("hud");
    await report(h, "first", tray);
    expect(pictures(h.messages, "tray")).toEqual([]);
  });

  test("an empty first report after a load clears a picture its style no longer sets", async () => {
    const source = `replace layout main {
  box { image }
}

define style.box {
  (@hovered) { image = "first" }
}

scene start
  Hello.
end
`;
    const options = { assets: plain(["first"]), autoOpenAll: false, reactive: true };
    const original = createHarness(source, 0, options);
    await original.ready;
    await report(original, "first");

    const h = createHarness(source, 0, { ...options, loadCheckpoint: original.game.save() });
    await h.ready;
    await flushMicrotasks(10);
    expect(pictures(h.messages).at(-1)?.picture).toBe("first");
    h.reset();
    await report(h, "");
    expect(pictures(h.messages).map(({ picture }) => picture)).toEqual([""]);
  });

  test("a preview replays a showing condition that turns on and back off", async () => {
    const source = `replace layout main {
  box { image }
}

layout hud {
  ribbon { text "HUD" }
}

define style.box {
  image = "first"
  (@showing(hud)) { image = "while_open" }
}

scene start
  [[show box second]] Initial cue.
  [[open hud]] The HUD opens.
  [[close hud]] The HUD closes.
  Last cue.
end
`;
    const line = source.split("\n").findIndex((text) => text.includes("Last cue."));
    const h = createHarness(source, line, { connect: false, autoOpenAll: false, assets: plain(["first", "second", "while_open"]) });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.preview(line);
    await flushMicrotasks(30);
    const displayed = pictures(h.messages);
    h.reset();
    await report(h, "first", h.game.module.ui.findIds("box")[0]);
    expect([...displayed, ...pictures(h.messages)].at(-1)?.picture).toBe("first");
  });
});

describe("a style's `image` on several elements through a reconnect, a move, a checkpoint and a cast (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["first", "second"].map((name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data: svg })) as any[];
  const options = { assets, reactive: true, autoOpenAll: false };
  const scene = (cue = "Hello.") => `scene start\n  ${cue}\nend\n`;

  const shownOn = (h: UIHarness, target = "box"): string[] => {
    const ids = idsOf(h, target);
    const pictures = new Map<string, string>();
    for (const message of wire(h.messages)) {
      if (message?.method !== "ui/write-image" || message.params.target !== target) continue;
      const picture = message.params.instructions.findLast((entry: any) => entry.content?.imageNames)?.content?.imageNames;
      if (picture || message.params.instructions.length === 0) {
        for (const id of message.params.elements ?? ids) pictures.set(id, picture ?? "");
      }
    }
    return ids.map((id) => pictures.get(id) ?? "");
  };

  test("a reconnect clears a marked element's picture and redraws its unmarked sibling's", async () => {
    const source = `replace layout main {\n  box #clear #image=first { image }\n  box #image=second { image }\n}\n\n${scene()}`;
    const h = createHarness(source, 0, options);
    await h.ready;
    const [first, second] = idsOf(h, "box");
    await report(h, "first", first);
    await report(h, "second", second);
    expect(shownOn(h)).toEqual(["first", "second"]);
    h.reset();
    await h.reconnect();
    await flushMicrotasks(30);
    expect(shownOn(h)).toEqual(["", "second"]);
  });

  test("a script line that only moves the pictures keeps each element's own picture and place through a load", async () => {
    const source = `replace layout main {\n  box #image=first { image }\n  box #image=second { image }\n}\n\n${scene("[[animate box to left over 1s]] Move.")}`;
    const h = createHarness(source, 0, options);
    await h.ready;
    const [first, second] = idsOf(h, "box");
    await report(h, "first", first);
    await report(h, "second", second);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    expect(shownOn(h)).toEqual(["first", "second"]);
    const restored = createHarness(source, 0, { ...options, loadCheckpoint: h.game.save() });
    await restored.ready;
    await flushMicrotasks(10);
    expect(shownOn(restored)).toEqual(["first", "second"]);
    const placed = (id: string) =>
      wire(restored.messages)
        .filter((m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.elements?.includes(id))
        .flatMap((m: any) => m.params.instructions)
        .findLast((entry: any) => entry.content)?.framing;
    const left = h.game.module.ui.getFraming("left");
    expect(left).toBeDefined();
    expect(idsOf(restored, "box").map(placed)).toEqual([left, left]);
  });

  test("a load waits for each element's own picture, not only the name's last one", async () => {
    const source = `replace layout main {\n  box #image=first { image }\n  box #image=second { image }\n}\n\n${scene()}`;
    const h = createHarness(source, 0, options);
    await h.ready;
    const [first, second] = idsOf(h, "box");
    await report(h, "first", first);
    await report(h, "second", second);
    const restored = createHarness(source, 0, { ...options, loadCheckpoint: h.game.save() });
    await restored.ready;
    await flushMicrotasks(10);
    expect(restored.game.module.ui.restoredPictureNames()).toEqual(expect.arrayContaining(["first", "second"]));
  });

  test("restoring a checkpoint on the same page clears an element that was empty and keeps its sibling", async () => {
    const source = `replace layout main {\n  box { image }\n  box { image }\n}\n\ndefine style.box {\n  image = "first"\n  (@hovered) { image = "none" }\n}\n\n${scene()}`;
    const h = createHarness(source, 0, options);
    await h.ready;
    const [left, right] = idsOf(h, "box");
    await report(h, "", left);
    await report(h, "first", right);
    h.game.checkpoint();
    const checkpoint = h.game.checkpoints.length - 1;
    await report(h, "first", left);
    expect(shownOn(h)).toEqual(["first", "first"]);
    h.reset();
    expect(h.game.restoreCheckpoint(checkpoint)).toBe(true);
    await h.game.restore();
    await flushMicrotasks(10);
    const clears = wire(h.messages).filter(
      (m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length === 0,
    );
    expect(clears.map((m: any) => m.params.elements)).toEqual([[left]]);
    expect(shownOn(h)).toEqual(["", "first"]);
  });

  test("each arm of a grouped selector tests only its own conditions", async () => {
    const source = `replace layout main {
  frame {
    box { image }
    tray { image }
  }
}

layout hud { side { text "HUD" } }
layout menu { side { text "Menu" } }

override style.main {
  (>> frame) {
    (tray) { image = "first" }
  }
  (@showing(hud) >> frame > box, @showing(menu) >> frame > tray) { image = "first" }
}

scene start
  [[show tray second]] Initial.
  [[open hud]] Open HUD.
end
`;
    const h = createHarness(source, 0, options);
    await h.ready;
    expect(h.game.program?.styleImages).toEqual({
      "main frame > box": { showing: ["hud"] },
      "main frame > tray": { showing: ["menu"] },
      "main frame tray": { always: true },
    });
    const [tray] = idsOf(h, "tray");
    await report(h, "first", tray);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    expect(shownOn(h, "tray")).toEqual(["second"]);
    await h.display(h.nextBeat()!, true);
    expect(h.game.module.ui.showingNames()).toContain("hud");
    await report(h, "first", tray);
    expect(shownOn(h, "tray")).toEqual(["second"]);
  });

  test("an element inside a cast entry gets its style picture back after a load", async () => {
    const source = `define character.mia {\n  name = "MIA"\n}\n\nreplace layout stage { \n  playfield {\n    cast {\n      template.actor {\n        portrait #image=second { image }\n      }\n    }\n  }\n }\n\n${scene()}`;
    const castOptions = { assets, reactive: true };
    const h = createHarness(source, 0, castOptions);
    await h.ready;
    new Coordinator(h.game, {
      end: 0,
      speaker: { character: "mia" },
      text: { speakername: [{ text: "MIA" }], dialogue: [{ text: "Hello." }] },
      image: { portrait: [{ control: "show", assets: ["second"] }] },
    } as never);
    await flushMicrotasks(50);
    const [portrait] = idsOf(h, "portrait");
    expect(portrait).toBeDefined();
    await report(h, "second", portrait);
    await report(h, "first", portrait);
    expect(shownOn(h, "portrait")).toEqual(["first"]);
    const restored = createHarness(source, 0, { ...castOptions, loadCheckpoint: h.game.save() });
    await restored.ready;
    await flushMicrotasks(30);
    expect(idsOf(restored, "portrait")).toHaveLength(1);
    expect(shownOn(restored, "portrait")).toEqual(["first"]);
  });
});

describe("a style's `image` beside script pictures, clears and loops, through a restore (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted"].map((name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data: svg })) as any[];
  const options = { assets, reactive: true, autoOpenAll: false };
  const source = (first = "box { image }", cue = "Hello.") =>
    `replace layout main {\n  ${first}\n  box { image }\n}\n\ndefine style.box {\n  image = "resting"\n  (@hovered) { image = "raised" }\n}\n\nscene start\n  ${cue}\nend\n`;

  const pictures = (h: UIHarness, initial: string[] = ["", ""]): string[] => {
    const ids = idsOf(h, "box");
    const drawn = new Map(ids.map((id, index) => [id, initial[index] ?? ""]));
    for (const message of wire(h.messages)) {
      if (message?.method !== "ui/write-image" || !String(message.params.target).startsWith("box")) continue;
      const instructions = message.params.instructions ?? [];
      const name = instructions.findLast((entry: any) => entry.content?.imageNames)?.content?.imageNames;
      if (!name && instructions.length > 0) continue;
      const index = String(message.params.target).split("#")[1];
      const addressed = index === undefined ? ids : ids.slice(Number(index), Number(index) + 1);
      for (const id of message.params.elements ?? addressed) drawn.set(id, name ?? "");
    }
    return ids.map((id) => drawn.get(id) ?? "");
  };

  const open = async (text: string, loadCheckpoint?: ReturnType<UIHarness["game"]["save"]>) => {
    const h = createHarness(text, 0, { ...options, loadCheckpoint });
    await h.ready;
    await flushMicrotasks(25);
    return h;
  };

  const displayFirst = async (h: UIHarness) => {
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
  };

  test("restoring a checkpoint redraws a style picture that refilled a cleared element", async () => {
    const h = await open(source("box #clear { image }"));
    const [left, right] = idsOf(h, "box");
    await report(h, "resting", left);
    await report(h, "resting", right);
    h.reset();
    await h.reconnect();
    await flushMicrotasks(30);
    expect(pictures(h)).toEqual(["", "resting"]);
    await report(h, "resting", left);
    expect(pictures(h)).toEqual(["resting", "resting"]);
    h.game.checkpoint();
    const checkpoint = h.game.checkpoints.length - 1;
    await report(h, "raised", left);
    h.reset();
    expect(h.game.restoreCheckpoint(checkpoint)).toBe(true);
    await h.game.restore();
    await flushMicrotasks(25);
    expect(pictures(h, ["raised", "resting"])).toEqual(["resting", "resting"]);
  });

  test("a hover on one element leaves its sibling's script picture held through a load", async () => {
    const text = source(undefined, "[[show box scripted]] Hello.");
    const h = await open(text);
    const [left, right] = idsOf(h, "box");
    await report(h, "resting", left);
    await report(h, "resting", right);
    await displayFirst(h);
    expect(pictures(h)).toEqual(["scripted", "scripted"]);
    await report(h, "raised", left);
    expect(pictures(h)).toEqual(["raised", "scripted"]);
    const restored = await open(text, h.game.save());
    expect(pictures(restored)).toEqual(["raised", "scripted"]);
    const [loadedLeft, loadedRight] = idsOf(restored, "box");
    await report(restored, "raised", loadedLeft);
    await report(restored, "resting", loadedRight);
    expect(pictures(restored)).toEqual(["raised", "scripted"]);
  });

  test("a script picture written to one indexed element survives a load", async () => {
    const text = source(undefined, "[[show box#0 scripted]] Hello.");
    const h = await open(text);
    const [left, right] = idsOf(h, "box");
    await report(h, "resting", left);
    await report(h, "resting", right);
    await displayFirst(h);
    expect(pictures(h)).toEqual(["scripted", "resting"]);
    const restored = await open(text, h.game.save());
    expect(pictures(restored)).toEqual(["scripted", "resting"]);
  });

  test("a script picture written to one indexed element before any sample holds only that element, through a load", async () => {
    const text = source(undefined, "[[show box#0 scripted]] Hello.");
    const h = await open(text);
    await displayFirst(h);
    expect(pictures(h)).toEqual(["scripted", ""]);
    const [left, right] = idsOf(h, "box");
    await report(h, "resting", right);
    await report(h, "resting", left);
    expect(pictures(h)).toEqual(["scripted", "resting"]);
    const restored = await open(text, h.game.save());
    expect(pictures(restored)).toEqual(["scripted", "resting"]);
    const [loadedLeft, loadedRight] = idsOf(restored, "box");
    await report(restored, "resting", loadedLeft);
    await report(restored, "resting", loadedRight);
    expect(pictures(restored)).toEqual(["scripted", "resting"]);
  });

  test("a newer script picture for the whole name replaces an older indexed one through a load", async () => {
    const text = `replace layout main {\n  box { image }\n  box { image }\n}\n\ndefine style.box {\n  image = "resting"\n  (@hovered) { image = "raised" }\n}\n\nscene start\n  [[show box#0 scripted]] First.\n  [[show box raised]] Second.\nend\n`;
    const h = await open(text);
    const [left, right] = idsOf(h, "box");
    await report(h, "resting", left);
    await report(h, "resting", right);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
    expect(pictures(h)).toEqual(["scripted", "resting"]);
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
    expect(pictures(h)).toEqual(["raised", "raised"]);
    const restored = await open(text, h.game.save());
    expect(pictures(restored)).toEqual(["raised", "raised"]);
  });

  test("a preview counts an indexed picture that shows and hides during the replay as a `@showing` change", async () => {
    const text = `replace layout main {\n  box { image }\n  ribbon { image }\n}\n\ndefine style.box {\n  image = "resting"\n  (@showing(ribbon)) { image = "raised" }\n}\n\nscene start\n  [[show box scripted]] First.\n  [[show ribbon#0 raised]] Showing.\n  [[hide ribbon#0]] Hidden.\n  Last cue.\nend\n`;
    const line = text.split("\n").findIndex((row) => row.includes("Last cue."));
    const h = createHarness(text, line, { ...options, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.preview(line);
    await flushMicrotasks(25);
    const [box] = idsOf(h, "box");
    await report(h, "resting", box);
    expect(pictures(h, ["", ""])[0]).toBe("resting");
  });

  test("an element a branch removes and builds again leaves no records behind", async () => {
    const text = `store shown = true\n\nreplace layout main {\n  frame {\n    if shown then\n      box { image }\n    end\n  }\n}\n\ndefine style.box {\n  image = "resting"\n  (@hovered) { image = "raised" }\n}\n\nscene start\n  Hello.\nend\n`;
    const h = await open(text);
    const ids = new Set<string>();
    for (let pass = 0; pass < 3; pass += 1) {
      const [box] = idsOf(h, "box");
      ids.add(box!);
      await report(h, pass % 2 ? "raised" : "resting", box);
      setGlobal(h.game.vm, "shown", false);
      h.game.module.ui.refreshLayouts();
      await flushMicrotasks(10);
      setGlobal(h.game.vm, "shown", true);
      h.game.module.ui.refreshLayouts();
      await flushMicrotasks(10);
    }
    const [box] = idsOf(h, "box");
    await report(h, "raised", box);
    expect(ids.size).toBeGreaterThan(1);
    const records = (h.game.module.ui as any)._state.styleImage;
    expect(Object.keys(records)).toEqual([box]);
    expect(records[box!].wrote).toBe("raised");
  });

  test("two elements one loop builds keep their own pictures through a load", async () => {
    const text = `replace layout main {\n  for item in { 1, 2 } do\n    box { image }\n  end\n}\n\ndefine style.box {\n  image = "resting"\n  (@hovered) { image = "raised" }\n}\n\nscene start\n  Hello.\nend\n`;
    const h = await open(text);
    const [left, right] = idsOf(h, "box");
    expect(idsOf(h, "box")).toHaveLength(2);
    await report(h, "raised", left);
    await report(h, "resting", right);
    expect(pictures(h)).toEqual(["raised", "resting"]);
    const restored = await open(text, h.game.save());
    expect(pictures(restored)).toEqual(["raised", "resting"]);
  });
});

describe("a style's `image` kept per element (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted"].map((name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data: svg })) as any[];
  const options = { assets, reactive: true, autoOpenAll: false };

  const drawn = (h: UIHarness, target: string, ids: readonly string[]): string[] => {
    const seen = new Map<string, string>();
    for (const message of wire(h.messages)) {
      if (message?.method !== "ui/write-image" || message.params.target !== target) continue;
      const instructions = message.params.instructions ?? [];
      const name = instructions.findLast((entry: any) => entry.content?.imageNames)?.content?.imageNames;
      if (!name && instructions.length > 0) continue;
      for (const id of message.params.elements ?? ids) seen.set(id, name ?? "");
    }
    return ids.map((id) => seen.get(id) ?? "");
  };

  test("a condition one class of a name tests releases only that class's script picture, through a reconnect", async () => {
    const source = `replace layout main {
  box.left { image }
  box.right { image }
}

layout hud { side { text "HUD" } }

override style.main {
  (>> left) {
    image = "resting"
  }
  (@showing(hud)) { (>> left) { image = "resting" } }
  (>> right) {
    image = "resting"
  }
}

scene start
  [[show box scripted]] First.
  [[open hud]] Open the HUD.
end
`;
    const h = createHarness(source, 0, options);
    await h.ready;
    await flushMicrotasks(25);
    expect(h.game.program?.styleImages).toEqual({ "main left": { showing: ["hud"], always: true }, "main right": { always: true } });
    const ids = idsOf(h, "box");
    const [left, right] = ids;
    await report(h, "resting", left);
    await report(h, "resting", right);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
    expect(drawn(h, "box", ids)).toEqual(["scripted", "scripted"]);
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
    expect(h.game.module.ui.showingNames()).toContain("hud");
    await report(h, "resting", left);
    await report(h, "resting", right);
    expect(drawn(h, "box", ids)).toEqual(["resting", "scripted"]);
    h.reset();
    await h.reconnect();
    await flushMicrotasks(30);
    await report(h, "resting", left);
    await report(h, "resting", right);
    expect(drawn(h, "box", ids)).toEqual(["resting", "scripted"]);
  });

  test("a preview counts an element whose style always sets a picture as showing while its layout is open", async () => {
    const source = `replace layout main {
  box { image }
}

layout hud {
  ribbon { image }
}

define style.box {
  image = "resting"
  (@showing(ribbon)) { image = "raised" }
}

define style.hud {
  (>> ribbon) {
    image = "resting"
  }
}

scene start
  [[show box scripted]] First.
  [[open hud]] Open the HUD.
  [[close hud]] Close the HUD.
  Last cue.
end
`;
    const line = source.split("\n").findIndex((row) => row.includes("Last cue."));
    const h = createHarness(source, line, { ...options, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.preview(line);
    await flushMicrotasks(25);
    const [box] = idsOf(h, "box");
    h.reset();
    await report(h, "resting", box);
    expect(drawn(h, "box", [box!])).toEqual(["resting"]);
  });

  test("an element a `> *` block reaches is watched and drawn, and its siblings elsewhere are not", async () => {
    const source = `replace layout main {
  frame {
    box { image }
  }
  tray { image }
}

override style.main {
  (>> frame) {
    (> *) { image = "resting" }
  }
}

scene start
  Hello.
end
`;
    const h = createHarness(source, 0, options);
    await h.ready;
    await flushMicrotasks(25);
    expect(h.game.program?.styleImages).toEqual({ "main frame > *": { always: true } });
    const [box] = idsOf(h, "box");
    const [tray] = idsOf(h, "tray");
    const created = (id: string) =>
      wire(h.messages).find((m: any) => m?.method === "ui/create" && m.params.element === id)?.params.attributes ?? {};
    expect(created(box!)).toHaveProperty("data-style-image");
    expect(created(tray!)).not.toHaveProperty("data-style-image");
    h.reset();
    await report(h, "resting", box);
    expect(drawn(h, "box", [box!])).toEqual(["resting"]);
  });
});

describe("a style's `image` matched by its whole selector and kept with its element's place (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted"].map((name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data: svg })) as any[];
  const options = { assets, reactive: true, autoOpenAll: false };

  const drawnOn = (h: UIHarness, ids: readonly string[], target = "box"): string[] => {
    const seen = new Map<string, string>();
    for (const message of wire(h.messages)) {
      if (message?.method !== "ui/write-image" || message.params.target !== target) continue;
      const instructions = message.params.instructions ?? [];
      const name = instructions.findLast((entry: any) => entry.content?.imageNames)?.content?.imageNames;
      if (!name && instructions.length > 0) continue;
      for (const id of message.params.elements ?? ids) seen.set(id, name ?? "");
    }
    return ids.map((id) => seen.get(id) ?? "");
  };

  const createdIds = (h: UIHarness, name: string): string[] =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/create" && m.params.name.split(" ")[0] === name)
      .map((m: any) => m.params.element);

  const beat = async (h: UIHarness) => {
    const next = h.nextBeat();
    expect(next).toBeDefined();
    await h.display(next!, true);
    await flushMicrotasks(25);
  };

  test("a load keeps an unstyled element blank when a same-name element a `> *` block reaches draws a picture", async () => {
    const source = `replace layout main {
  frame { box { image } }
  box { image }
}
override style.main { (>> frame) { (> *) { image = "raised" } } }
scene start
  Hello there.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const boxes = createdIds(play, "box");
    expect(boxes).toHaveLength(2);
    await report(play, "raised", boxes[0]);
    expect(drawnOn(play, boxes)).toEqual(["raised", ""]);
    const loaded = createHarness(source, 0, { ...options, loadCheckpoint: play.game.save() });
    await loaded.ready;
    expect(createdIds(loaded, "box")).toEqual(boxes);
    expect(drawnOn(loaded, boxes)).toEqual(["raised", ""]);
  });

  test("a script line holds only the elements its picture reaches", async () => {
    const source = `replace layout main {
  box { image }
  box.left { image }
}
define style.box { image = "resting" }
override style.main { (>> left) { image = "raised" } }
scene start
  [[show box scripted]] First cue.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const boxes = createdIds(play, "box");
    expect(boxes).toHaveLength(2);
    await report(play, "resting", boxes[0]);
    await report(play, "raised", boxes[1]);
    play.jumpToFlow("start");
    await beat(play);
    const cue = wire(play.messages).findLast(
      (m: any) => m?.method === "ui/write-image" && m.params.instructions.some((entry: any) => entry.content?.imageNames === "scripted"),
    );
    expect(cue).toBeDefined();
    expect(cue.params.elements ?? play.game.module.ui.textElements("box").map((el) => el.id)).toEqual([boxes[0]]);
    const loaded = createHarness(source, 0, { ...options, loadCheckpoint: play.game.save() });
    await loaded.ready;
    expect(drawnOn(loaded, boxes)).toEqual(["scripted", "raised"]);
  });

  test("a load restores each picture after a branch removes and builds its elements again", async () => {
    const source = `store shown = true
replace layout main {
  frame {
    if shown then
      box { image }
      box { image }
    end
  }
}
define style.box { image = "resting", (@hovered) { image = "raised" } }
scene start
  First cue.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const firstIds = createdIds(play, "box");
    expect(firstIds).toHaveLength(2);
    for (const showing of [false, true]) {
      setGlobal(play.game.vm, "shown", showing);
      play.game.module.ui.refreshLayouts();
      await flushMicrotasks(25);
    }
    const rebuilt = createdIds(play, "box").slice(2);
    expect(rebuilt).toHaveLength(2);
    expect(rebuilt).not.toEqual(firstIds);
    await report(play, "raised", rebuilt[0]);
    await report(play, "resting", rebuilt[1]);
    expect(drawnOn(play, rebuilt)).toEqual(["raised", "resting"]);
    const loaded = createHarness(source, 0, { ...options, loadCheckpoint: play.game.save() });
    await loaded.ready;
    const restored = createdIds(loaded, "box");
    expect(restored).toHaveLength(2);
    expect(drawnOn(loaded, restored)).toEqual(["raised", "resting"]);
  });

  test("a closed element's picture leaves the pictures a load waits for", async () => {
    const source = `replace layout main { box { image } }
layout hud { ribbon { image } }
define style.hud { (>> ribbon) { image = "raised" } }
scene start
  [[open hud]] Open it.
  [[close hud]] Close it.
  Finished.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    play.jumpToFlow("start");
    await beat(play);
    const ribbons = createdIds(play, "ribbon");
    expect(ribbons).toHaveLength(1);
    await report(play, "raised", ribbons[0]);
    expect(play.game.module.ui.restoredPictureNames()).toContain("raised");
    await beat(play);
    expect(play.game.module.ui.findIds("ribbon")).toEqual([]);
    expect(play.game.module.ui.restoredPictureNames()).not.toContain("raised");
  });

  test("a condition a block tests inside one element leaves a same-name element outside it held", async () => {
    const source = `replace layout main {
  frame { box { image } }
  box { image }
}
layout hud { ribbon { text "HUD" } }
define style.box { image = "resting" }
override style.main { (@showing(hud)) { (>> frame > box) { image = "raised" } } }
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const boxes = createdIds(play, "box");
    expect(boxes).toHaveLength(2);
    await report(play, "resting", boxes[0]);
    await report(play, "resting", boxes[1]);
    play.jumpToFlow("start");
    await beat(play);
    expect(drawnOn(play, boxes)).toEqual(["scripted", "scripted"]);
    await beat(play);
    expect(play.game.module.ui.showingNames()).toContain("hud");
    await report(play, "raised", boxes[0]);
    await report(play, "resting", boxes[1]);
    expect(drawnOn(play, boxes)).toEqual(["raised", "scripted"]);
  });

  test("a preview puts the style picture back only in the element whose own block tests the condition", async () => {
    const source = `replace layout main {
  frame { box { image } }
  side { box { image } }
}
layout hud { ribbon { text "HUD" } }
define style.box { image = "resting" }
override style.main { (@showing(hud)) { (>> frame > box) { image = "raised" } } }
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
  Last cue.
end
`;
    const line = source.split("\n").findIndex((row) => row.includes("Last cue."));
    const preview = createHarness(source, line, { ...options, connect: false });
    preview.game.setStartFrom({ file: MAIN_URI, line });
    preview.game.simulate();
    expect(preview.game.simulation).toBe("success");
    await preview.reconnect();
    const boxes = preview.game.module.ui.findIds("box");
    expect(boxes).toHaveLength(2);
    await preview.preview(line);
    await flushMicrotasks(25);
    await report(preview, "raised", boxes[0]);
    await report(preview, "resting", boxes[1]);
    expect(drawnOn(preview, boxes)).toEqual(["raised", "scripted"]);
  });

  test("a preview keeps a script picture held for a class-only style that tests nothing", async () => {
    const source = `replace layout main {
  box.left { image }
}
override style.main { (>> left) { image = "resting" } }
scene start
  [[show box scripted]] First cue.
  Later cue.
end
`;
    const line = source.split("\n").findIndex((row) => row.includes("Later cue."));
    const preview = createHarness(source, line, { ...options, connect: false });
    preview.game.setStartFrom({ file: MAIN_URI, line });
    preview.game.simulate();
    expect(preview.game.simulation).toBe("success");
    await preview.reconnect();
    const box = preview.game.module.ui.findIds("box")[0]!;
    expect(box).toBeDefined();
    await preview.preview(line);
    await flushMicrotasks(25);
    preview.reset();
    await report(preview, "resting", box);
    expect(drawnOn(preview, [box])).toEqual([""]);
  });

  test.each([
    { name: "an ordinary holder", layout: "ribbon { image }", style: "define style.hud { (>> ribbon) { image = \"raised\" } }", expires: true },
    { name: "a holder a `> *` block reaches", layout: "frame { ribbon { image } }", style: "define style.hud { (>> frame) { (> *) { image = \"raised\" } } }", expires: true },
    { name: "a holder a branch never builds", layout: "if false then\n    ribbon { image }\n  end", style: "define style.hud { (>> ribbon) { image = \"raised\" } }", expires: false },
    { name: "a holder with an inline `#image=none`", layout: "ribbon #image=none { image }", style: "", expires: false },
  ])("a preview counts toward `@showing` only a holder that is built and always shows a picture: $name", async ({ layout, style, expires }) => {
    const source = `replace layout main { box { image } }
layout hud {
  ${layout}
}
define style.box {
  image = "resting"
  (@showing(ribbon)) { image = "raised" }
}
${style}
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
  [[close hud]] Close it.
  Last cue.
end
`;
    const line = source.split("\n").findIndex((row) => row.includes("Last cue."));
    const preview = createHarness(source, line, { ...options, connect: false });
    preview.game.setStartFrom({ file: MAIN_URI, line });
    preview.game.simulate();
    expect(preview.game.simulation).toBe("success");
    await preview.reconnect();
    const box = preview.game.module.ui.findIds("box")[0]!;
    expect(box).toBeDefined();
    await preview.preview(line);
    await flushMicrotasks(25);
    preview.reset();
    await report(preview, "resting", box);
    expect(drawnOn(preview, [box])).toEqual([expires ? "resting" : ""]);
  });
});

describe("a style's `image` beside cast cues, moves, sibling selectors and the preview's open tree (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted", "mia@seed", "mia@scripted"].map((name) => ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    data: svg,
  })) as any[];
  const options = { assets, reactive: true, autoOpenAll: false };

  const named = (h: UIHarness, target: string): string[] =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-image" && m.params.target === target)
      .flatMap((m: any) => m.params.instructions.map((entry: any) => entry.content?.imageNames).filter(Boolean));

  const createdId = (h: UIHarness, name: string): string => {
    const id = wire(h.messages).find((m: any) => m?.method === "ui/create" && m.params.name.split(" ")[0] === name)?.params.element;
    expect(id).toBeDefined();
    return id;
  };

  const sampleOn = async (h: UIHarness, element: string, image: string) => {
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
    await flushMicrotasks(30);
  };

  const sampleFirst = async (h: UIHarness, name: string, image: string) => {
    const [element] = h.game.module.ui.findIds(name);
    expect(element).toBeDefined();
    await sampleOn(h, element!, image);
  };

  const castLine = async (h: UIHarness) => {
    const next = h.nextBeat();
    expect(next).toBeDefined();
    const coordinator = new Coordinator(h.game, next!);
    for (let i = 0; i < 10; i++) {
      await flushMicrotasks(25);
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
  };

  const previewLast = async (source: string): Promise<string[]> => {
    const line = source.split("\n").findIndex((row) => row.includes("Last cue."));
    expect(line).toBeGreaterThan(-1);
    const h = createHarness(source, line, { ...options, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.preview(line);
    await flushMicrotasks(25);
    expect(named(h, "box")).toContain("scripted");
    h.reset();
    await sampleFirst(h, "box", "resting");
    return named(h, "box");
  };

  const showingStory = (hud: string, style: string, showing: string, extra = "") => `replace layout main {
  box { image }
}
layout hud { ${hud} }
${extra}
define style.box {
  image = "resting"
  (@showing(${showing})) { image = "raised" }
}
${style}
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
  [[close hud]] Close it.
  Last cue.
end
`;

  const castSource = `define character.mia {
  name = "MIA"
}
replace layout stage {
  cast {
    template.actor { portrait { image } }
  }
}
override style.stage { (>> portrait) { image = "resting", (@hovered) { image = "raised" } } }
scene start
  [[mia@seed]] First cue.
  [[mia@scripted]] Second cue.
end
`;

  test("a cast cue holds its new portrait through the first style sample", async () => {
    const play = createHarness(castSource, 0, { assets, reactive: true });
    await play.ready;
    play.jumpToFlow("start");
    await castLine(play);
    const portrait = createdId(play, "portrait");
    expect(named(play, "portrait").at(-1)).toBe("mia@seed");
    await sampleOn(play, portrait, "resting");
    expect(named(play, "portrait").at(-1)).toBe("mia@seed");
  });

  test("a load restores a later cast cue over an earlier style picture", async () => {
    const play = createHarness(castSource, 0, { assets, reactive: true });
    await play.ready;
    play.jumpToFlow("start");
    await castLine(play);
    const portrait = createdId(play, "portrait");
    await sampleOn(play, portrait, "resting");
    await sampleOn(play, portrait, "raised");
    expect(named(play, "portrait").at(-1)).toBe("raised");
    await castLine(play);
    expect(named(play, "portrait").at(-1)).toBe("mia@scripted");
    const loaded = createHarness(castSource, 0, { assets, reactive: true, loadCheckpoint: play.game.save() });
    await loaded.ready;
    expect(named(loaded, "portrait").at(-1)).toBe("mia@scripted");
  });

  test("a line that only moves style pictures sends each element its own travel", async () => {
    const source = `replace layout main {
  box #image=resting { image }
  box #image=raised { image }
}
scene start
  [[animate box to left over 1s]] Move.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const elements = play.game.module.ui.findIds("box");
    expect(elements).toHaveLength(2);
    await sampleOn(play, elements[0]!, "resting");
    await sampleOn(play, elements[1]!, "raised");
    play.jumpToFlow("start");
    const next = play.nextBeat();
    expect(next).toBeDefined();
    await play.display(next!, true);
    const destination = play.game.module.ui.getFraming("left");
    expect(destination).toBeDefined();
    const travels = wire(play.messages)
      .filter((m: any) => m?.method === "ui/write-image" && m.params.target === "box")
      .flatMap((m: any) =>
        withTravels(m.params as any).instructions.filter((entry: any) => entry.control === "animate").map((entry: any) => [m.params.elements, entry.travel?.framing]),
      );
    expect(travels).toEqual([
      [[elements[0]], destination],
      [[elements[1]], destination],
    ]);
  });

  test("a preview counts the elements an always-shown picture sits in as showing, as play does", async () => {
    const source = showingStory("frame { ribbon { image } }", "define style.hud { (>> ribbon) { image = \"raised\" } }", "frame");
    const play = createHarness(source, 0, options);
    await play.ready;
    play.jumpToFlow("start");
    for (let i = 0; i < 2; i++) {
      const next = play.nextBeat();
      expect(next).toBeDefined();
      await play.display(next!, true);
    }
    await sampleFirst(play, "ribbon", "raised");
    expect(play.game.module.ui.showingNames()).toContain("frame");
    expect(await previewLast(source)).toEqual(["resting"]);
  });

  test("a preview counts an always-shown picture a component places in an open layout", async () => {
    const source = showingStory("emblem", "define style.emblem { image = \"raised\" }", "ribbon", "component emblem {\n  ribbon { image }\n}");
    expect(await previewLast(source)).toEqual(["resting"]);
  });

  test("a preview reads each element's own inline picture, not another same-name element's", async () => {
    const source = showingStory("ribbon #image=none { image }", "", "ribbon", "layout never { ribbon #image=raised { image } }");
    expect(await previewLast(source)).toEqual([]);
  });

  test("a holder starts being watched when a sibling its selector needs is built before it", async () => {
    const source = `store occupied = false
replace layout main {
  frame {
    if occupied then
      lead { text "Lead" }
    end
    box { image }
  }
}
override style.main { (>> frame) { (> lead + box) { image = "raised" } } }
scene start
  First cue.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const [box] = play.game.module.ui.findIds("box");
    expect(box).toBeDefined();
    play.reset();
    setGlobal(play.game.vm, "occupied", true);
    play.game.module.ui.refreshLayouts();
    await flushMicrotasks(25);
    expect(play.game.module.ui.findIds("lead")).toHaveLength(1);
    expect(play.game.module.ui.findIds("box")).toEqual([box]);
    expect(
      wire(play.messages).some(
        (m: any) =>
          (m?.method === "ui/update" || m?.method === "ui/create") &&
          m.params.element === box &&
          m.params.attributes?.["data-style-image"] === "",
      ),
    ).toBe(true);
    await sampleOn(play, box!, "raised");
    expect(named(play, "box")).toContain("raised");
  });

  test("a holder's style picture is cleared when a sibling its selector needs is removed", async () => {
    const source = `store occupied = true
replace layout main {
  frame {
    if occupied then
      lead { text "Lead" }
    end
    box { image }
  }
}
override style.main { (>> frame) { (> lead + box) { image = "raised" } } }
scene start
  First cue.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const [box] = play.game.module.ui.findIds("box");
    await sampleOn(play, box!, "raised");
    expect(named(play, "box")).toContain("raised");
    play.reset();
    setGlobal(play.game.vm, "occupied", false);
    play.game.module.ui.refreshLayouts();
    await flushMicrotasks(25);
    expect(play.game.module.ui.findIds("lead")).toEqual([]);
    expect(play.game.module.ui.findIds("box")).toEqual([box]);
    await sampleOn(play, box!, "");
    expect(
      wire(play.messages).some(
        (m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length === 0,
      ),
    ).toBe(true);
  });

  test("a descendant written between two names in one selector is watched", async () => {
    const source = `replace layout main {
  frame { cluster { box { image } } }
}
override style.main { (>> frame) { (cluster >> box) { image = "raised" } } }
scene start
  First cue.
end
`;
    const play = createHarness(source, 0, options);
    await play.ready;
    const [box] = play.game.module.ui.findIds("box");
    expect(box).toBeDefined();
    expect(play.game.program?.styleImages).toHaveProperty(["main frame cluster box"]);
    expect(
      wire(play.messages).find((m: any) => m?.method === "ui/create" && m.params.element === box)?.params.attributes,
    ).toHaveProperty("data-style-image");
  });
});

describe("a style's `image` through reordered siblings, cast moves, component bodies and inline `none` (#3062)", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted", "mia@seed"].map((name) => ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    data: svg,
  })) as any[];
  const options = { assets, autoOpenAll: false, reactive: true };

  const sampleOn = async (h: UIHarness, element: string | undefined, image: string) => {
    expect(element).toBeDefined();
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
    await flushMicrotasks(30);
  };

  const written = (h: UIHarness, target: string): string[] =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-image" && m.params.target === target)
      .flatMap((m: any) => m.params.instructions.map((entry: any) => entry.content?.imageNames).filter(Boolean));

  const previewFirstSample = async (story: string): Promise<string[]> => {
    const line = story.split("\n").findIndex((row) => row.includes("Last cue."));
    const preview = createHarness(story, line, { ...options, connect: false });
    preview.game.setStartFrom({ file: MAIN_URI, line });
    preview.game.simulate();
    expect(preview.game.simulation).toBe("success");
    await preview.reconnect();
    await preview.preview(line);
    await flushMicrotasks(30);
    expect(written(preview, "box")).toContain("scripted");
    preview.reset();
    const [box] = preview.game.module.ui.findIds("box");
    await sampleOn(preview, box, "resting");
    return written(preview, "box");
  };

  test("a preview counts an always-shown picture a component mounts straight into the element that uses it", async () => {
    const story = `replace layout main { box { image } }
layout hud { frame { emblem } }
component emblem { ribbon { image } }
define style.hud { (>> frame) { (> ribbon) { image = "raised" } } }
define style.box {
  image = "resting"
  (@showing(ribbon)) { image = "raised" }
}
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
  [[close hud]] Close it.
  Last cue.
end
`;
    const play = createHarness(story, 0, options);
    await play.ready;
    play.jumpToFlow("start");
    for (let i = 0; i < 2; i++) {
      const next = play.nextBeat();
      expect(next).toBeDefined();
      await play.display(next!, true);
    }
    const [ribbon] = play.game.module.ui.findIds("ribbon");
    expect(wire(play.messages).find((m: any) => m?.method === "ui/create" && m.params.element === ribbon)?.params.attributes).toHaveProperty(
      "data-style-image",
    );
    expect(await previewFirstSample(story)).toEqual(["resting"]);
  });

  test("a preview lets an inline `none` win over a style that always sets a picture", async () => {
    const story = `replace layout main { box { image } }
layout hud { ribbon #image=none { image } }
define style.hud { (>> ribbon) { image = "raised" } }
define style.box {
  image = "resting"
  (@showing(ribbon)) { image = "raised" }
}
scene start
  [[show box scripted]] First cue.
  [[open hud]] Open it.
  [[close hud]] Close it.
  Last cue.
end
`;
    expect(await previewFirstSample(story)).toEqual([]);
  });

  test("reordering siblings stops a sibling selector's match on the element that stays, and clears its picture", async () => {
    const story = `store items = { {n = 1}, {n = 2} }
function reverse()
  items = { items[2], items[1] }
end
replace layout main {
  frame {
    for it in items do
      if it.n == 1 then
        lead { text "Lead" }
      else
        box { image }
      end
    end
  }
}
override style.main { (>> frame) { (> lead + box) { image = "raised" } } }
scene start
  First cue.
end
`;
    const play = createHarness(story, 0, options);
    await play.ready;
    const [box] = play.game.module.ui.findIds("box");
    await sampleOn(play, box, "raised");
    expect(written(play, "box")).toContain("raised");
    play.reset();
    callInStory(play.game, "reverse");
    play.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    expect(play.game.module.ui.findIds("box")).toEqual([box]);
    const messages = wire(play.messages);
    expect(messages.some((m: any) => m?.method === "ui/move")).toBe(true);
    expect(messages.some((m: any) => m?.method === "ui/destroy" && m.params.element === box)).toBe(false);
    expect(
      messages.some((m: any) => m?.method === "ui/write-image" && m.params.target === "box" && m.params.instructions.length === 0),
    ).toBe(true);
    expect(
      messages.some((m: any) => m?.method === "ui/update" && m.params.element === box && m.params.attributes?.["data-style-image"] === null),
    ).toBe(true);
  });

  test("a cast cue that only moves the portrait keeps the style's picture, through a load", async () => {
    const story = `define character.mia {
  name = "MIA"
}
replace layout stage {
  cast {
    template.actor { portrait { image } }
  }
}
override style.stage { (>> portrait) { image = "resting", (@hovered) { image = "raised" } } }
scene start
  [[mia@seed]] First cue.
  [[animate mia to left over 1s]] Move.
end
`;
    const castOptions = { ...options, autoOpenAll: true };
    const play = createHarness(story, 0, castOptions);
    await play.ready;
    play.jumpToFlow("start");
    const advance = async () => {
      const next = play.nextBeat();
      expect(next).toBeDefined();
      const coordinator = new Coordinator(play.game, next!);
      for (let i = 0; i < 15; i++) {
        await flushMicrotasks(25);
        coordinator.onUpdate({ deltaMS: 100 } as Clock);
      }
    };
    await advance();
    const portrait = wire(play.messages).find((m: any) => m?.method === "ui/create" && m.params.name.split(" ")[0] === "portrait")
      ?.params.element;
    expect(written(play, "portrait").at(-1)).toBe("mia@seed");
    await sampleOn(play, portrait, "resting");
    await sampleOn(play, portrait, "raised");
    expect(written(play, "portrait").at(-1)).toBe("raised");
    play.reset();
    await advance();
    expect(
      wire(play.messages).find(
        (m: any) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.instructions.some((e: any) => e.control === "animate"),
      ),
    ).toBeDefined();
    const loaded = createHarness(story, 0, { ...castOptions, loadCheckpoint: play.game.save() });
    await loaded.ready;
    expect(written(loaded, "portrait").at(-1)).toBe("raised");
  });
});
