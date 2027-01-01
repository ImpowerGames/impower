import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";

const SOURCE = `define image.SPRITE {
  src = "https://example.com/hero.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  content.said #kind=dialogue #clear {
    text
  }
  content.told #kind=action #clear {
    text
  }
}

override style.main {
  (>> said) {
    (@hide) { opacity = 0 }
  }
  (@showing(portrait)) {
    (>> frame) {
      opacity = 1
    }
  }
}

scene start
  HERO: Hello. [[show portrait SPRITE]]
  [[hide portrait with fadeout over 0.5s]] Bye.
  The wind blows.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const marked = (h: UIHarness): string[] => {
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

const claims = (h: UIHarness): number => (h.game.module.ui as any).timeline._exits._exits.size;

const reportedHides = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.reportsExit,
  );

const portraitHides = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) =>
      m?.method === "ui/write-image" &&
      m.params.target === "portrait" &&
      m.params.instructions.some((i: any) => i.control === "hide"),
  );

const live = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function tick(coordinator: Coordinator<Game>, times = 10) {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(20);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(30);
}

const HIDES_AFTER_WORDS = `override style.main {
  (>> told) {
    transition = "layout 0.2s"
  }
}

${SOURCE.replace(
  "[[hide portrait with fadeout over 0.5s]] Bye.",
  "Bye. [[hide portrait with fadeout over 0.5s]]",
)}`;

async function exiting(opts: { holdWords?: boolean } = {}, source = SOURCE) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdExits: true,
    beforeConnect: live,
    ...opts,
  });
  await h.ready;
  await flushMicrotasks(10);
  h.jumpToFlow("start");
  await tick(new Coordinator(h.game, h.nextBeat()!));
  h.releaseWords();
  await flushMicrotasks(20);
  const save = h.game.save();
  expect(marked(h)).toEqual(["portrait"]);
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  await tick(coordinator, 2);
  return { h, coordinator, save };
}

describe("a picture's exit claim ends however its exit ends (#2777)", () => {
  test("while the exit plays the picture is marked and one claim waits for the player's report", async () => {
    const { h } = await exiting();
    expect(reportedHides(h)).toHaveLength(1);
    expect(marked(h)).toEqual(["portrait"]);
    expect(claims(h)).toBe(1);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a click that settles the line during the exit shows the picture gone and leaves no claim", async () => {
    const { h, coordinator } = await exiting();
    (coordinator as any).showWhole();
    await flushMicrotasks(40);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
  });

  test("a settled line that held the exit's write gives it up and releases its claim", async () => {
    const { h, coordinator } = await exiting({ holdWords: true }, HIDES_AFTER_WORDS);
    const ui = h.game.module.ui as any;
    expect(ui.motions._beat?.held.some((m: any) => m.method === "ui/write-image" && m.params.reportsExit)).toBe(true);
    expect(reportedHides(h)).toEqual([]);
    expect(claims(h)).toBe(1);
    (coordinator as any).showWhole();
    h.releaseWords();
    await flushMicrotasks(60);
    expect(reportedHides(h)).toEqual([]);
    expect(portraitHides(h).every((m: any) => m.params.instant)).toBe(true);
    expect(portraitHides(h).length).toBeGreaterThan(0);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("an abandoned line that held the exit's write gives it up, releases its claim and the next line hides the picture", async () => {
    const { h } = await exiting({ holdWords: true }, HIDES_AFTER_WORDS);
    expect(claims(h)).toBe(1);
    await tick(new Coordinator(h.game, h.nextBeat()!));
    h.releaseWords();
    await flushMicrotasks(60);
    expect(reportedHides(h)).toEqual([]);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a new line replacing the one that started the exit leaves no claim behind", async () => {
    const { h } = await exiting();
    await tick(new Coordinator(h.game, h.nextBeat()!));
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
  });

  test("a reset during the exit leaves no claim", async () => {
    const { h } = await exiting();
    h.game.reset();
    await flushMicrotasks(40);
    expect(claims(h)).toBe(0);
  });

  test("a loaded save during the exit leaves no claim, and the mark follows the loaded screen", async () => {
    const { h, save } = await exiting();
    expect(h.game.load(save)).toBe(true);
    await h.reconnect();
    await flushMicrotasks(40);
    expect(claims(h)).toBe(0);
    expect(marked(h)).toEqual(h.game.module.ui.showingNames());
    h.releaseExits();
    await flushMicrotasks(20);
    expect(claims(h)).toBe(0);
    expect(marked(h)).toEqual(h.game.module.ui.showingNames());
  });

  test("a reconnect during the exit, with a player that never answers the write, leaves no claim", async () => {
    const { h } = await exiting();
    await h.reconnect();
    await flushMicrotasks(40);
    expect(claims(h)).toBe(0);
    expect(marked(h)).toEqual([]);
  });

  test("a player that never answers the write keeps the claim only until the next line clears the picture", async () => {
    const { h } = await exiting();
    await flushMicrotasks(200);
    expect(marked(h)).toEqual(["portrait"]);
    await tick(new Coordinator(h.game, h.nextBeat()!));
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a paused game keeps the picture marked until the player reports the exit", async () => {
    const { h } = await exiting();
    h.game.pause();
    await flushMicrotasks(40);
    expect(marked(h)).toEqual(["portrait"]);
    h.game.unpause();
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("an instant display of the hide asks for no report and leaves no claim", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, holdExits: true, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(20);
    expect(marked(h)).toEqual(["portrait"]);
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(20);
    expect(reportedHides(h)).toEqual([]);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a preview of the hide's line asks for no report and leaves no claim", async () => {
    const line = SOURCE.split("\n").findIndex((l) => l.includes("fadeout"));
    const h = createHarness(SOURCE, line, { reactive: true, autoOpenAll: false, holdExits: true });
    await h.ready;
    await h.preview(line);
    await flushMicrotasks(40);
    expect(reportedHides(h)).toEqual([]);
    expect(claims(h)).toBe(0);
    expect(marked(h)).not.toContain("portrait");
  });

  const PAIR = `define image.SPRITE {
  src = "https://example.com/hero.png"
}

replace layout stage {
  left {
    portrait #clear {
      image
    }
  }
  right {
    portrait #clear {
      image
    }
  }
}

override style.main {
  (@showing(left)) {
    (>> frame) {
      opacity = 1
    }
  }
  (@showing(right)) {
    (>> frame) {
      opacity = 1
    }
  }
}

scene start
  [[show portrait SPRITE]] Hello.
  [[hide portrait with fadeout over 5s]] Bye.
end
`;

  async function pairExiting() {
    const h = createHarness(PAIR, 0, { reactive: true, autoOpenAll: false, holdExits: true, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await tick(new Coordinator(h.game, h.nextBeat()!));
    expect(h.game.module.ui.findIds("portrait")).toHaveLength(2);
    expect(marked(h)).toEqual(["left", "right"]);
    await tick(new Coordinator(h.game, h.nextBeat()!), 2);
    expect(h.heldExits()).toHaveLength(1);
    expect(marked(h)).toEqual(["left", "right"]);
    return h;
  }

  test("clearing one of a target's pictures at once keeps the other's exit claim (#2777 round 2)", async () => {
    const h = await pairExiting();
    await h.game.module.ui.image.clear("portrait#0");
    await flushMicrotasks(20);
    expect(marked(h)).toEqual(["right"]);
    expect(claims(h)).toBe(1);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("closing the layout that holds an exiting picture releases its claim without a report (#2777 round 2)", async () => {
    const h = await pairExiting();
    await h.game.module.ui.closeLayout("stage", undefined, true);
    await flushMicrotasks(20);
    expect(h.game.module.ui.findIds("portrait")).toEqual([]);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a report that arrives after its picture's layout was closed changes nothing (#2777 round 3)", async () => {
    const h = await pairExiting();
    await h.game.module.ui.closeLayout("stage", undefined, true);
    await flushMicrotasks(20);
    expect(claims(h)).toBe(0);
    const before = wire(h.messages).filter((m: any) => m?.method === "ui/showing").length;
    expect(h.releaseExits()).toBe(1);
    await flushMicrotasks(20);
    expect(wire(h.messages).filter((m: any) => m?.method === "ui/showing").length).toBe(before);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  const claimed = (h: UIHarness): Element[] =>
    [...(h.game.module.ui as any).timeline._exits._exits].flatMap((exit: any) => exit.elements);

  const attached = (h: UIHarness, el: any): boolean => {
    const root = (h.game.module.ui as any)._root;
    for (let node = el; node; node = node.parent) {
      if (node === root) {
        return true;
      }
    }
    return false;
  };

  async function hideOutsideALine(h: UIHarness, target: string) {
    const ui = h.game.module.ui;
    await ui.image.write(target, [{ control: "show", assets: ["SPRITE"] }] as any, true);
    await flushMicrotasks(20);
    void ui.image.write(target, [{ control: "hide", with: [{ name: "fadeout", over: 5 }], over: 5 }] as any, false);
    await flushMicrotasks(20);
    expect(h.heldExits()).toHaveLength(1);
  }

  test("a for loop's iteration that leaves during the exit takes only its own picture out of the claim (#2777 round 3)", async () => {
    const h = createHarness(
      `define image.SPRITE {
  src = "https://example.com/hero.png"
}

store items = {1, 2}

function shrink()
  items = {1}
end

layout gallery {
  for n in items do
    face #clear {
      image
    }
  end
}

override style.main {
  (@showing(face)) {
    (>> frame) {
      opacity = 1
    }
  }
}
`,
      0,
      { reactive: true, autoOpenAll: false, holdExits: true },
    );
    await h.ready;
    const ui = h.game.module.ui as any;
    await ui.openLayout("gallery", undefined, true);
    await flushMicrotasks(20);
    expect(ui.findIds("face")).toHaveLength(2);
    await hideOutsideALine(h, "face");
    expect(claimed(h)).toHaveLength(2);
    expect(marked(h)).toEqual(["face"]);
    callInStory(h.game, "shrink");
    ui.refreshLayouts();
    await flushMicrotasks(20);
    expect(ui.findIds("face")).toHaveLength(1);
    expect(claimed(h)).toHaveLength(1);
    expect(claimed(h).every((el) => attached(h, el))).toBe(true);
    expect(marked(h)).toEqual(["face"]);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a picture inside a stream entry is never written by a picture target, so it never holds a claim (#2777 round 3)", async () => {
    const h = createHarness(
      `define image.SPRITE {
  src = "https://example.com/hero.png"
}

define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream {
      template.bubble.said #kind=dialogue {
        face {
          image
        }
        text
      }
    }
  }
}

override style.main {
  (@showing(face)) {
    (>> frame) {
      opacity = 1
    }
  }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  [[clear phone]]
  RAFFLES: maybe
end
`,
      0,
      { reactive: true, autoOpenAll: false, holdExits: true, holdAnimations: true, beforeConnect: live },
    );
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await tick(new Coordinator(h.game, h.nextBeat()!));
    await tick(new Coordinator(h.game, h.nextBeat()!));
    const ui = h.game.module.ui as any;
    expect(ui.searchForAll(ui._root, "face", []).length).toBeGreaterThan(0);
    expect(ui.findElements("face", true)).toEqual([]);
    const ui2 = h.game.module.ui;
    await ui2.image.write("face", [{ control: "show", assets: ["SPRITE"] }] as any, true);
    await flushMicrotasks(20);
    void ui2.image.write("face", [{ control: "hide", with: [{ name: "fadeout", over: 5 }], over: 5 }] as any, false);
    await flushMicrotasks(20);
    expect(h.heldExits()).toEqual([]);
    expect(claims(h)).toBe(0);
    await tick(new Coordinator(h.game, h.nextBeat()!));
    await flushMicrotasks(20);
    expect(claims(h)).toBe(0);
  });

  test("a layout its outer layout moves to another slot during the exit leaves no claim on its old elements (#2777 round 3)", async () => {
    const h = createHarness(
      `define image.SPRITE {
  src = "https://example.com/hero.png"
}

store left = true

component sides {
  if left then
    left_panel { slot }
  else
    right_panel { slot }
  end
}

layout menu {
  sides { slot { home } }
}

layout home {
  face #clear {
    image
  }
}

override style.main {
  (@showing(face)) {
    (>> frame) {
      opacity = 1
    }
  }
}
`,
      0,
      { reactive: true, autoOpenAll: false, holdExits: true },
    );
    await h.ready;
    const ui = h.game.module.ui as any;
    await ui.openLayout("home", undefined, true);
    await flushMicrotasks(20);
    expect(ui.findIds("face")).toHaveLength(1);
    await hideOutsideALine(h, "face");
    expect(marked(h)).toEqual(["face"]);
    setGlobal(h.game.vm, "left", false);
    ui.refreshLayouts();
    await flushMicrotasks(20);
    expect(ui.searchForAll(ui._root, "home", []).map((el: any) => el.parent?.name)).toEqual(["right_panel sides"]);
    expect(claims(h)).toBe(0);
    expect(marked(h)).toEqual([]);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
  });

  test("two targets shown and hidden with exits in one line keep their marks until their own reports", async () => {
    const source = `define image.SPRITE {
  src = "https://example.com/hero.png"
}

replace layout main {
  first #clear {
    image
  }
  second #clear {
    image
  }
}

override style.main {
  (@showing(first)) {
    (>> frame) {
      opacity = 1
    }
  }
  (@showing(second)) {
    (>> frame) {
      opacity = 1
    }
  }
}

scene start
  [[show first SPRITE]] [[hide first with fadeout over 5s]] [[show second SPRITE]] [[hide second with fadeout over 5s]] Bye.
end
`;
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, holdExits: true, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await tick(new Coordinator(h.game, h.nextBeat()!), 2);
    expect(h.heldExits()).toHaveLength(2);
    expect(marked(h)).toEqual(["first", "second"]);
    expect(
      wire(h.messages).filter(
        (m: any) => m?.method === "ui/showing" && Object.values(m.params.changes).some((n: any) => n < 0),
      ),
    ).toEqual([]);
    expect(h.releaseExits(1)).toBe(1);
    await flushMicrotasks(20);
    expect(marked(h)).toHaveLength(1);
    expect(h.releaseExits()).toBe(1);
    await flushMicrotasks(20);
    expect(marked(h)).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a claim from a superseded stream no longer counts", async () => {
    const { h } = await exiting();
    h.game.connection.beginEpoch();
    expect(h.game.module.ui.showingNames()).toEqual([]);
    expect(claims(h)).toBe(0);
  });

  test("a step back during the exit restores the shown picture and leaves no claim", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, holdExits: true, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    const game = h.game as any;
    const run = async () => {
      for (let i = 0; i < 10; i += 1) {
        await flushMicrotasks(20);
        game._coordinator?.onUpdate({ deltaMS: 100 } as Clock);
      }
      await flushMicrotasks(30);
    };
    game.start();
    await run();
    expect(marked(h)).toEqual(["portrait"]);
    game.clickedToContinue();
    await run();
    expect(reportedHides(h)).toHaveLength(1);
    expect(claims(h)).toBe(1);
    const back = await game.rollBack("beat");
    await flushMicrotasks(40);
    expect(back.moved).toBe(true);
    expect(claims(h)).toBe(0);
    expect(marked(h)).toEqual(["portrait"]);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(marked(h)).toEqual(["portrait"]);
  });
});
