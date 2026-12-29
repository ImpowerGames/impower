import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
  MAIN_URI,
} from "./harness/uiTestHarness";
import { beatText } from "@impower/sparkdown/test/vmReads";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { callInStory, gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///local/main.sd";

const LAYOUT = `define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

layout phone {
  thread {
    stream {
      template.bubble.said #kind=dialogue { text }
    }
  }
}
`;

const STORY = `${LAYOUT}
scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  The street is empty.
  BUNNY: Anything you can do about it?
  [[clear phone]]
  RAFFLES: maybe
  [[close phone]]
  The door creaks.
  [[open phone]]
  BUNNY: Hello?
end
`;

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
}

function play(source = STORY) {
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(source),
  } as never);
  const text = () => beatText(game.vm).trim();
  const entries = () => game.module.ui.streams.entries("phone") as StreamEntry[];
  const tapTo = (shown: string) => {
    for (let i = 0; i < 12 && text() !== shown; i += 1) {
      game.clickedToContinue();
    }
    expect(text()).toBe(shown);
  };
  return { game, text, entries, tapTo };
}

const said = (entry: StreamEntry) =>
  (entry.text["dialogue"] ?? []).map((event) => event.text).join("");

describe("a stream adds an entry for each line that goes to it (#2738)", () => {
  test("three dialogue lines make three entries in order, and an action line makes none", () => {
    const h = play();
    h.game.start();
    h.tapTo("slight problem");
    expect(h.entries().map(said)).toEqual(["slight problem"]);
    h.tapTo("doors locked");
    h.tapTo("The street is empty.");
    expect(h.entries().map(said)).toEqual(["slight problem", "doors locked"]);
    h.tapTo("Anything you can do about it?");
    expect(h.entries().map(said)).toEqual([
      "slight problem",
      "doors locked",
      "Anything you can do about it?",
    ]);
    expect(h.entries().every((entry) => entry.template === 0)).toBe(true);
    expect(h.entries()[0]!.text["speakername"]?.map((e) => e.text).join("")).toBe("RAFFLES");
  });

  test("clear removes every entry and the next line is the first; close then open starts empty", () => {
    const h = play();
    h.game.start();
    h.tapTo("maybe");
    expect(h.entries().map(said)).toEqual(["maybe"]);
    h.tapTo("The door creaks.");
    expect(h.entries()).toEqual([]);
    h.tapTo("Hello?");
    expect(h.entries().map(said)).toEqual(["Hello?"]);
  });

  test("a click that finishes a line's typing keeps one entry for it, and the next click moves on", async () => {
    const source = `${LAYOUT}
scene start
  [[open phone]] RAFFLES: slight problem
  RAFFLES: doors locked
end
`;
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    (h.game.context.system as any).previewing = undefined;
    let advanced = 0;
    (h.game as any).clickedToContinue = () => {
      advanced += 1;
    };
    const entries = () =>
      (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map(said);
    const click = () =>
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never);
    h.jumpToFlow("start");
    let beat = h.nextBeat();
    while (beat && !beat.text?.["dialogue"]) {
      beat = h.nextBeat();
    }
    const coordinator = new Coordinator(h.game, beat!);
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(10);
    expect(entries()).toEqual(["slight problem"]);

    coordinator.onMessage(click());
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(10);
    expect(advanced).toBe(0);
    expect(entries()).toEqual(["slight problem"]);

    coordinator.onMessage(click());
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    expect(advanced).toBe(1);
    expect(entries()).toEqual(["slight problem"]);
  });
});

describe("an entry reads the values around its stream (#2738)", () => {
  test("a component parameter used inside an entry follows its argument, as one beside the stream does", async () => {
    const h = createHarness(
      `define character.RAFFLES {
  name = "RAFFLES"
}

store score = 0

function inc()
  score = score + 1
end

component feed(n) {
  label "outside {n}"
  stream {
    template.bubble.said #kind=dialogue {
      text
      label "inside {n}"
    }
  }
}

layout main {
  feed(score)
}

scene start
  RAFFLES: slight problem
end
`,
      0,
      { reactive: true },
    );
    await h.ready;
    (h.game.context.system as any).previewing = undefined;
    h.jumpToFlow("start");
    let beat = h.nextBeat();
    while (beat && !beat.text?.["dialogue"]) {
      beat = h.nextBeat();
    }
    const coordinator = new Coordinator(h.game, beat!);
    for (let i = 0; i < 5; i += 1) {
      coordinator.onUpdate({ deltaMS: 0 } as Clock);
      await flushMicrotasks(10);
    }
    expect(h.game.module.ui.streams.entries("main")).toHaveLength(1);
    const texts = (value: unknown, found: string[] = []): string[] => {
      if (Array.isArray(value)) {
        value.forEach((v) => texts(v, found));
      } else if (value && typeof value === "object") {
        const text = (value as any).content?.text;
        if (typeof text === "string") {
          found.push(text);
        }
        Object.values(value).forEach((v) => texts(v, found));
      }
      return found;
    };
    expect(texts(h.messages)).toContain("inside 0");

    h.reset();
    callInStory(h.game, "inc");
    (h.game.module.ui as any).refreshLayouts();
    const updated = texts(h.messages);
    expect(updated).toContain("outside 1");
    expect(updated).toContain("inside 1");
  });
});

describe("a layout's font plan includes its streams (#2738)", () => {
  test("a font chosen through style stream is loaded with the layout", async () => {
    const h = createHarness(
      `${LAYOUT}
define style.stream {
  font_family = "Fancy"
}

scene start
  [[open phone]] RAFFLES: slight problem
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        assets: [
          { uri: "inmemory:///Fancy.ttf", type: "font", name: "Fancy", ext: "ttf", src: "/file:/proj/Fancy.ttf?v=1" },
        ],
      } as never,
    );
    await h.ready;
    expect(h.game.module.ui.getFontNamesForLayout("phone")).toEqual(["Fancy"]);
  });
});

describe("saves, checkpoints and the preview keep a stream's entries (#2738)", () => {
  test("a checkpoint restores the entries up to its line, and a save loads with them", () => {
    const h = play();
    h.game.start();
    h.tapTo("doors locked");
    const checkpointAt = h.game.checkpoints.length - 1;
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    h.tapTo("Anything you can do about it?");
    expect(h.entries()).toHaveLength(3);

    expect(h.game.restoreCheckpoint(checkpointAt)).toBe(true);
    expect(h.entries().map(said)).toEqual(["slight problem", "doors locked"]);

    const loaded = play();
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    expect(loaded.entries().map(said)).toEqual(["slight problem", "doors locked"]);
    loaded.tapTo("Anything you can do about it?");
    expect(loaded.entries().map(said)).toEqual([
      "slight problem",
      "doors locked",
      "Anything you can do about it?",
    ]);
  });

  test("rolling back a line shows the entries the game had at that line", async () => {
    const h = play();
    h.game.start();
    h.tapTo("Anything you can do about it?");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    expect(h.text()).toBe("The street is empty.");
    expect(h.entries().map(said)).toEqual(["slight problem", "doors locked"]);
  });

  test("the preview of the second line shows two entries", async () => {
    const second = STORY.split("\n").findIndex((line) => line.includes("doors locked"));
    const h = createHarness(STORY, second, {
      reactive: true,
      autoOpenAll: false,
      connect: false,
    });
    h.game.setStartFrom({ file: MAIN_URI, line: second });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(second);
    await flushMicrotasks(30);
    expect(
      (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map(said),
    ).toEqual(["slight problem", "doors locked"]);
    const entryWrites = flattenMessages(h.messages).filter(
      (m: any) =>
        m.method === "ui/write-text" &&
        m.params.elements?.length === 1 &&
        ["slight problem", "doors locked"].includes(
          m.params.instructions.map((e: any) => e.text).join(""),
        ),
    );
    expect(entryWrites.length).toBeGreaterThanOrEqual(2);
  });
});

describe("an entry that arrives or leaves plays its presence (#2738)", () => {
  const FADING = `${LAYOUT}
define style.bubble {
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`;

  const wire = (messages: any[]): any[] =>
    messages.flatMap((m: any) =>
      m?.method === "ui/batch" &&
      Array.isArray(m.params?.messages)
        ? wire(m.params.messages)
        : [m],
    );

  const motions = (h: ReturnType<typeof createHarness>) =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/presence")
      .flatMap((m: any) => m.params.effects);

  const destroyed = (h: ReturnType<typeof createHarness>, id: string) =>
    wire(h.messages).filter(
      (m: any) => m?.method === "ui/destroy" && m.params?.element === id,
    );

  const line = (text: string, extra: Record<string, unknown> = {}) => ({
    text: {
      speakername: [{ text: "RAFFLES" }],
      dialogue: [{ text }],
    },
    ...extra,
  });

  async function show(
    h: ReturnType<typeof createHarness>,
    beat: Record<string, unknown>,
    settled?: "presented",
  ) {
    const coordinator = new Coordinator(h.game, { end: 0, ...beat } as never, { settled });
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(10);
      (coordinator as any)._onTick?.(100);
    }
    await flushMicrotasks(20);
  }

  const bubbles = (h: ReturnType<typeof createHarness>): string[] => {
    const ui = h.game.module.ui as any;
    return (ui.streams._mounted.get("phone/0")?.[0]?.entries ?? []).flatMap(
      (view: any) => collectNodes(view.group).map((el: any) => el.id),
    );
  };

  async function settle(h: ReturnType<typeof createHarness>) {
    h.releasePresence();
    await flushMicrotasks(30);
  }

  const harness = (source: string) =>
    createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: (game: Game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });

  test("only the new entry arrives, and a cleared one is removed by the swap the player lands when its @hide ends", async () => {
    const h = harness(FADING);
    await h.ready;
    await show(h, line("slight problem", { layout: [{ control: "open", name: "phone" }] }));
    await settle(h);
    const [first] = bubbles(h);
    h.reset();
    await show(h, line("doors locked"));
    const added = bubbles(h).filter((id) => id !== first);
    expect(added).toHaveLength(1);
    expect(motions(h)).toEqual([{ element: added[0], presence: "show" }]);
    await settle(h);
    h.reset();
    await show(h, line("maybe", { layout: [{ control: "clear", name: "phone" }] }));
    expect(motions(h)).toEqual(
      expect.arrayContaining([
        { element: first, presence: "hide" },
        { element: added[0], presence: "hide" },
      ]),
    );
    expect(motions(h)).toHaveLength(2);
    const swap = h.messages.find((m: any) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true);
    expect(swap?.params.after).toEqual(expect.arrayContaining([first, added[0]]));
    const swapped = (swap?.params.messages ?? []).flatMap((m: any) => (m?.method === "ui/batch" ? m.params.messages : [m]));
    expect(swapped.filter((m: any) => m?.method === "ui/destroy").map((m: any) => m.params.element)).toEqual(
      expect.arrayContaining([first, added[0]]),
    );
    await settle(h);
    expect(destroyed(h, first!)).toHaveLength(1);
    expect(destroyed(h, added[0]!)).toHaveLength(1);
    const fresh = bubbles(h);
    expect(fresh).toHaveLength(1);
    expect(motions(h).at(-1)).toEqual({ element: fresh[0], presence: "show" });
    expect(motions(h)).toHaveLength(3);
  });

  test("a line that extends its entry keeps the entry on screen without arriving again", async () => {
    const h = harness(FADING);
    await h.ready;
    await show(h, line("slight problem", { layout: [{ control: "open", name: "phone" }] }));
    await settle(h);
    h.reset();
    await show(h, line("slight problem, doors locked", { extended: { dialogue: 14 } }));
    expect(
      (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map(said),
    ).toEqual(["slight problem, doors locked"]);
    expect(motions(h)).toEqual([]);
  });

  const NESTED = `${LAYOUT.replace(
    "content.bubble.said #kind=dialogue { text }",
    `content.bubble.said #kind=dialogue {
        speakername { text }
        content.said #kind=dialogue { text }
      }`,
  )}
define style.bubble {
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
define style.said {
  (@initial) { opacity = 0 }
}
define style.speakername {
  (@initial) { opacity = 0 }
}
`;

  test("an entry whose line targets sit inside it arrives as one", async () => {
    const h = harness(NESTED);
    await h.ready;
    await show(h, line("slight problem", { layout: [{ control: "open", name: "phone" }] }));
    await settle(h);
    h.reset();
    await show(h, line("doors locked"));
    const added = bubbles(h)[1];
    expect(added).toBeDefined();
    expect(motions(h)).toEqual([{ element: added, presence: "show" }]);
  });

  test("extending an entry whose line targets sit inside it plays no arrival", async () => {
    const h = harness(NESTED);
    await h.ready;
    await show(h, line("slight problem", { layout: [{ control: "open", name: "phone" }] }));
    await settle(h);
    h.reset();
    await show(h, line("slight problem, doors locked", { extended: { dialogue: 14 } }));
    expect(
      (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map(said),
    ).toEqual(["slight problem, doors locked"]);
    expect(motions(h)).toEqual([]);
  });

  test("an entry shown at once plays no presence", async () => {
    const h = harness(FADING);
    await h.ready;
    await show(h, line("slight problem", { layout: [{ control: "open", name: "phone" }] }));
    await settle(h);
    h.reset();
    await show(h, line("doors locked"), "presented");
    expect(bubbles(h)).toHaveLength(2);
    expect(motions(h)).toEqual([]);
  });
});
