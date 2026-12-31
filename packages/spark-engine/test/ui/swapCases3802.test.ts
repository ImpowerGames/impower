import { describe, expect, test } from "vitest";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import {
  atRest,
  branchSource,
  click,
  destroyed,
  fadesIn,
  finish,
  ids,
  letters,
  lineBatches,
  looks,
  marked,
  NO_BOX,
  openStage,
  play,
  settle,
  written,
  wire,
} from "./harness/swapStage";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const caption = { text: { caption: letters("Out.") } };

const notices = (h: UIHarness): any[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params);

const begin = async (source: string, options: Parameters<typeof openStage>[1] = {}) => {
  const h = await openStage(source, options);
  await play(h, caption);
  await settle(h);
  h.reset();
  return h;
};

const turn = async (h: UIHarness, shown: boolean, line: Record<string, unknown> = caption) => {
  setGlobal(h.game.vm, "shown", shown);
  return play(h, line);
};

const waits = (h: UIHarness) => marked(h.messages).some(([, state]) => state === "waiting");

const showing = (h: UIHarness): string[] => {
  const counts = new Map<string, number>();
  for (const { params } of wire(h.messages).filter((m: any) => m?.method === "ui/showing")) {
    if (params.reset) {
      counts.clear();
    }
    for (const [name, change] of Object.entries(params.changes as Record<string, number>)) {
      counts.set(name, (counts.get(name) ?? 0) + change);
    }
  }
  return [...counts].filter(([, count]) => count > 0).map(([name]) => name).sort();
};

const NAMES = `
override style.caption {
  (@showing(emblem)) { opacity = 1 }
  (@showing(plate)) { opacity = 1 }
}
`;

describe("the value of a live `#swap` (#3802)", () => {
  test("follows the variable from one swap to the next, and nil or empty text reads as not written", async () => {
    const h = await begin(branchSource("#swap={mode}"));
    const swaps: [unknown, boolean][] = [];
    let shown = false;
    for (const mode of [null, "wait", "", "wait", "together"]) {
      setGlobal(h.game.vm, "mode", mode as never);
      h.reset();
      await turn(h, (shown = !shown));
      swaps.push([mode, waits(h)]);
      await settle(h);
      expect(atRest(h)).toEqual([]);
    }
    expect(swaps).toEqual([
      [null, false],
      ["wait", true],
      ["", false],
      ["wait", true],
      ["together", false],
    ]);
    expect(notices(h)).toEqual([]);
  });

  test("counts at the moment something leaves, not after", async () => {
    const h = await begin(branchSource("#swap={mode}"));
    setGlobal(h.game.vm, "mode", "wait");
    await turn(h, true);
    setGlobal(h.game.vm, "mode", "together");
    await play(h, caption);
    const [emblem] = ids(h, "emblem");
    expect(looks(h.messages)).not.toContainEqual([emblem, "show"]);
    await finish(h, "hide");
    expect(looks(h.messages)).toContainEqual([emblem, "show"]);
  });

  test("that is neither value is reported once for its element, with the two it takes, and play goes on together", async () => {
    const h = await begin(branchSource("#swap={mode}"));
    setGlobal(h.game.vm, "mode", "sideways");
    await turn(h, true);
    expect(waits(h)).toBe(false);
    expect(looks([lineBatches(h)[0]])).toContainEqual([ids(h, "emblem")[0], "show"]);
    await settle(h);
    await turn(h, false);
    await settle(h);
    const told = notices(h).map((notice) => JSON.stringify(notice));
    expect(told).toHaveLength(1);
    for (const word of ["#swap", "sideways", "together", "wait"]) {
      expect(told[0]).toContain(`\`${word}\``);
    }
  });
});

describe("while a group waits (#3802)", () => {
  test("`@showing` holds for the old one and not for the new one", async () => {
    const h = createHarness(`${branchSource()}${NAMES}
scene start
  Begin.
end
`, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    await play(h, caption);
    await settle(h);
    expect(showing(h)).toEqual(["plate"]);
    await turn(h, true, { text: { said: letters("In."), caption: letters("Out.") } });
    expect(showing(h)).toEqual(["plate"]);
    await finish(h, "hide");
    expect(showing(h)).toEqual(["emblem"]);
  });

  test("the words and sounds of a line inside it start together, once the new one is on screen", async () => {
    const h = await begin(branchSource());
    const clock = { now: 0 };
    h.game.context.system.now = () => clock.now;
    const audio = h.game.module.audio as any;
    const sounds: number[] = [];
    let next = 0;
    audio.schedule = () => (next += 1);
    audio.isReady = () => true;
    audio.triggerAll = (triggers: number[], time: number) => {
      if (triggers.length > 0) {
        sounds.push(time);
      }
    };
    const coordinator = await turn(h, true, {
      text: { said: letters("In.") },
      audio: { sound: [{ control: "play", assets: ["beep"] }] },
    });
    expect(written(h.messages, "said")).toEqual([]);
    expect(sounds).toEqual([]);
    clock.now = 900;
    await finish(h, "hide");
    h.releaseWords();
    await flushMicrotasks(60);
    coordinator.onUpdate({ deltaMS: 16 } as never);
    await flushMicrotasks(20);
    const [started] = h.startedTexts("said").length > 0 ? h.startedTexts("said") : h.startedTexts();
    const said = h.startedTexts().find(({ text }) => text === "In.");
    expect(said ?? started).toMatchObject({ text: "In." });
    expect(said!.at).toBeGreaterThanOrEqual(900);
    expect(sounds).toEqual([said!.at]);
  });

  test("a second turn before the old one has gone leaves only the last one, and it waits too", async () => {
    const h = await begin(branchSource().replace("else\n", "elseif mode == \"third\" then\n      ribbon { text \"!\" }\n    else\n") + fadesIn("override style.main", "ribbon"));
    const [plate] = ids(h, "plate");
    await turn(h, true);
    const [emblem] = ids(h, "emblem");
    setGlobal(h.game.vm, "mode", "third");
    await turn(h, false);
    const [ribbon] = ids(h, "ribbon");
    expect(ribbon).toBeDefined();
    expect(destroyed(h.messages)).toEqual([emblem]);
    expect(looks(h.messages)).not.toContainEqual([emblem, "show"]);
    expect(looks(h.messages)).not.toContainEqual([ribbon, "show"]);
    await finish(h, "hide");
    await settle(h);
    expect(destroyed(h.messages)).toEqual([emblem, plate]);
    expect(looks(h.messages)).toContainEqual([ribbon, "show"]);
    expect(atRest(h)).toEqual([]);
  });

  test("a turn back to what is leaving shows one of them, once", async () => {
    const h = await begin(branchSource());
    const [plate] = ids(h, "plate");
    await turn(h, true);
    const [emblem] = ids(h, "emblem");
    await turn(h, false);
    const [back] = ids(h, "plate").filter((id) => id !== plate);
    expect(destroyed(h.messages)).toEqual([emblem, plate]);
    await settle(h);
    expect(destroyed(h.messages)).toEqual([emblem, plate]);
    expect(looks(h.messages).filter(([id, look]) => id === back && look === "show")).toHaveLength(1);
    expect(ids(h, "plate")).toEqual([back]);
    expect(atRest(h)).toEqual([]);
  });

  test("a save loads as the settled line", async () => {
    const h = await begin(branchSource());
    await turn(h, true);
    expect(waits(h)).toBe(true);
    const saved = h.game.save();
    const loaded = createHarness(`${branchSource()}
scene start
  Begin.
end
`, 0, {
      reactive: true,
      autoOpenAll: false,
      loadCheckpoint: saved,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await loaded.ready;
    await flushMicrotasks(60);
    expect(ids(loaded, "emblem")).toHaveLength(1);
    expect(ids(loaded, "plate")).toEqual([]);
    expect(marked(loaded.messages)).toEqual([]);
    expect(atRest(loaded)).toEqual([]);
  });

  test("a page that connects again shows the settled line", async () => {
    const h = await begin(branchSource());
    await turn(h, true);
    h.reset();
    await h.reconnect();
    await flushMicrotasks(80);
    expect(ids(h, "emblem")).toHaveLength(1);
    expect(ids(h, "plate")).toEqual([]);
    expect(marked(h.messages).filter(([, state]) => state !== null)).toEqual([]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a late, repeated answer about what left changes nothing", async () => {
    const h = await begin(branchSource());
    const coordinator = await turn(h, true, { ...caption, end: 5 });
    const old = h.heldPresence().map((request) => ({ ...request }));
    await click(coordinator);
    await turn(h, false);
    h.reset();
    for (const request of [...old, ...old]) {
      h.game.connection.receive({
        jsonrpc: "2.0",
        id: request.id,
        method: request.method,
        result: request.params.effects.map((effect: any) => effect.element),
      } as never);
    }
    await flushMicrotasks(80);
    expect(wire(h.messages).filter((m: any) => m.method?.startsWith("ui/"))).toEqual([]);
    await settle(h);
    expect(ids(h, "plate")).toHaveLength(1);
    expect(ids(h, "emblem")).toEqual([]);
    expect(atRest(h)).toEqual([]);
  });
});

const GROUPS = (inside: string) => `${NO_BOX}
store shown = false

${fadesIn("override style.main", "emblem", "plate", "lamp", "moon")}

replace layout main {
  ${inside}
  caption #clear { text }
}
`;

const SPOT = (first: string, second: string) => `spot #swap=wait {
    if shown then
      ${first}
    else
      ${second}
    end
  }`;

describe("more than one waiting group (#3802)", () => {
  test("two groups on one line each keep their own time", async () => {
    const h = await begin(
      GROUPS(`${SPOT('emblem { text "!" }', 'plate { text "?" }')}
  ${SPOT('moon { text "Moon" }', 'lamp { text "Lamp" }')}`),
    );
    const [plate] = ids(h, "plate");
    const [lamp] = ids(h, "lamp");
    await turn(h, true);
    const [emblem] = ids(h, "emblem");
    const [moon] = ids(h, "moon");
    h.reset();
    await finish(h, "hide", lamp);
    expect(destroyed(h.messages)).toEqual([lamp]);
    expect(looks(h.messages)).toEqual([[moon, "show"]]);
    await finish(h, "hide", plate);
    expect(destroyed(h.messages)).toEqual([lamp, plate]);
    expect(looks(h.messages)).toEqual([[moon, "show"], [emblem, "show"]]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("everything that leaves directly inside the element is waited for, and what is gone first keeps its room", async () => {
    const h = await begin(GROUPS(SPOT('emblem { text "!" }', 'plate { text "?" }\n      lamp { text "Lamp" }')));
    const [plate] = ids(h, "plate");
    const [lamp] = ids(h, "lamp");
    await turn(h, true);
    const [emblem] = ids(h, "emblem");
    h.reset();
    await finish(h, "hide", plate);
    expect(destroyed(h.messages)).toEqual([]);
    expect(marked(h.messages)).toEqual([[plate, "gone"]]);
    expect(looks(h.messages)).toEqual([]);
    await finish(h, "hide", lamp);
    expect(destroyed(h.messages).sort()).toEqual([lamp, plate].sort());
    expect(looks(h.messages)).toEqual([[emblem, "show"]]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a waiting group inside a waiting group keeps its own time once it is on screen", async () => {
    const h = await begin(
      GROUPS(`shell #swap=wait {
    if shown then
      emblem { text "!" }
    else
      plate {
        ${SPOT('moon { text "Moon" }', 'lamp { text "Lamp" }')}
      }
    end
  }`).replace("store shown = false", "store shown = false\nstore night = false").replace("if shown then\n      moon", "if night then\n      moon"),
    );
    const [lamp] = ids(h, "lamp");
    setGlobal(h.game.vm, "night", true);
    await play(h, caption);
    const [moon] = ids(h, "moon");
    expect(looks(h.messages)).toEqual(expect.arrayContaining([[lamp, "hide"]]));
    expect(looks(h.messages)).not.toContainEqual([moon, "show"]);
    const [plate] = ids(h, "plate");
    await turn(h, true);
    const [emblem] = ids(h, "emblem");
    expect(looks(h.messages)).toContainEqual([plate, "hide"]);
    expect(looks(h.messages)).not.toContainEqual([emblem, "show"]);
    await finish(h, "hide", plate);
    expect(looks(h.messages)).toContainEqual([emblem, "show"]);
    await settle(h);
    expect(ids(h, "plate")).toEqual([]);
    expect(ids(h, "emblem")).toEqual([emblem]);
    expect(atRest(h)).toEqual([]);
  });
});

describe("`#swap` on a component's use (#3802)", () => {
  test("reaches the one element the component draws around its `if`", async () => {
    const h = await begin(`${NO_BOX}
store shown = false

${fadesIn("define style.Panel", "emblem", "plate")}

component Panel {
  spot {
    if shown then
      emblem { said #clear { text } }
    else
      plate { text "?" }
    end
  }
}

replace layout main {
  Panel #swap=wait
  caption #clear { text }
}
`);
    const [plate] = ids(h, "plate");
    await turn(h, true, { text: { said: letters("In."), caption: letters("Out.") } });
    const [emblem] = ids(h, "emblem");
    expect(looks(h.messages)).toContainEqual([plate, "hide"]);
    expect(looks(h.messages)).not.toContainEqual([emblem, "show"]);
    expect(written(h.messages, "caption").length).toBeGreaterThan(0);
    expect(written(h.messages, "said")).toEqual([]);
    h.reset();
    await finish(h, "hide");
    expect(looks(h.messages)).toContainEqual([emblem, "show"]);
    expect(written(h.messages, "said")).toHaveLength(1);
  });
});

describe("the built-in text box with `#swap=wait` around its `slot` (#3802)", () => {
  const FADE = `opacity = 1
  transition = "opacity 0.3s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }`;

  const story = (swap: string) => `define character.MARA {
  name = "MARA"
}

define image.sky {
  src = "https://example.com/sky.png"
}

override style.action {
  (> content) {
    ${FADE}
  }
}

override style.dialogue {
  (> content) {
    ${FADE}
  }
}

replace layout textbox {
  talkbox ${swap} {
    slot { dialogue | action }
  }
}

scene start
  They walk on.
  [[show backdrop sky]] MARA: Hello there.
  They rest.
end
`;

  const speaks = async (swap: string) => {
    const h = createHarness(story(swap), 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(80);
    h.releaseWords();
    await typed(h);
    await settle(h);
    const root = (name: string) => (h.game.module.ui as any)._mountedLayouts.named(name)[0]?.element.id as string;
    const narration = root("action");
    h.reset();
    await clickToContinue(h);
    await flushMicrotasks(80);
    return { h, narration, speech: root("dialogue") };
  };

  const pictured = (batch: any) => wire([batch]).some((m: any) => m.method === "ui/write-image" && m.params.target === "backdrop" && m.params.instructions.length > 0);

  test("narration leaves first, and speech then arrives with its words, while the rest of the line starts at once", async () => {
    const { h, narration, speech } = await speaks("#swap=wait");
    const [first] = lineBatches(h);
    expect(looks([first])).toContainEqual([narration, "hide"]);
    expect(looks(h.messages)).not.toContainEqual([speech, "show"]);
    expect(pictured(first)).toBe(true);
    expect(written(h.messages, "dialogue")).toEqual([]);
    h.reset();
    await finish(h, "hide");
    expect(destroyed(h.messages)).toEqual([narration]);
    expect(looks(h.messages)).toContainEqual([speech, "show"]);
    expect(written(h.messages, "dialogue").map(({ params }) => params.target)).toEqual(["speakername", "dialogue"]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("without the prop both play in the line's first batch", async () => {
    const { h, narration, speech } = await speaks("");
    expect(looks([lineBatches(h)[0]])).toEqual(expect.arrayContaining([[narration, "hide"], [speech, "show"]]));
  });
});
