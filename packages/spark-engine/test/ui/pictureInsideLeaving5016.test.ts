import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const story = (look: string, lines: string, marks: string) => `override config.ui {
  layouts_initial = { }
}

define image.FULL {
  src = "https://example.com/full.png"
}

define image.SMALL {
  src = "https://example.com/small.png"
}

define image.CARD {
  src = "https://example.com/card.png"
}

override style.stage {
  (>> guest) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> plate) {
    opacity = 1
    ${look}
  }
}

replace layout stage {
  guest {
    image
    plate${marks} { image }
  }
}

replace layout main {
  content #kind=action #clear {
    text
  }
}

scene start
  [[show guest CARD]] [[show plate FULL]] <speed=0>One.
  [[hide guest]] <speed=0>Two.
  ${lines}
end
`;

const live = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) => (m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m]));

const drawn = (h: UIHarness): string[] => {
  const [plate] = h.game.module.ui.elementTree.elementsCalled("plate");
  return wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target.split("#")[0] === "plate")
    .filter((m: any) => (m.params.elements ?? [plate!.id]).includes(plate!.id))
    .map((m: any) => m.params.instructions.map((i: any) => i.content?.imageNames ?? i.control).join(" ") || "nothing");
};

const next = async (h: UIHarness) => {
  h.reset();
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  for (let i = 0; i < 6; i += 1) {
    await flushMicrotasks(20);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(30);
};

const settle = async (h: UIHarness) => {
  h.reset();
  while (h.releasePresence() > 0) {
    await flushMicrotasks(40);
  }
};

const fading = async (look: string, lines: string, marks = "") => {
  const h = createHarness(story(look, lines, marks), 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: live,
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.jumpToFlow("start");
  await next(h);
  if (look) {
    const [plate] = h.game.module.ui.elementTree.elementsCalled("plate");
    h.game.module.ui.styleImages.receiveStyleImage({ element: plate!.id, image: "FULL" });
  }
  await settle(h);
  await next(h);
  return h;
};

const STYLED = `image = "FULL"`;

describe.each([
  ["whose style has a picture", STYLED],
  ["whose style has none", ""],
])("a picture inside an element that fades away by its style, on a part %s (I-5016)", (_, look) => {
  test.each([
    ["changed by a line that shows the element again later", "[[show guest after 0.4s]] [[show plate SMALL]]", "SMALL"],
    ["changed before the later show in its line", "[[show plate SMALL]] [[show guest after 0.4s]]", "SMALL"],
    ["changed by its number", "[[show guest after 0.4s]] [[show plate#0 SMALL]]", "SMALL"],
    ["changed by a line that does not show the element", "[[show plate SMALL]]", "SMALL"],
    ["hidden by a line that shows the element again later", "[[show guest after 0.4s]] [[hide plate]]", "nothing"],
  ])("%s, keeps its look while the fade plays and has changed once it has ended", async (_, line, becomes) => {
    const h = await fading(look, `${line} <speed=0>Three.\n  [[show guest]] <speed=0>Four.`);
    await next(h);
    expect(drawn(h)).toEqual([]);
    await settle(h);
    expect(drawn(h).at(-1)).toBe(becomes);
    await next(h);
    await settle(h);
    expect(drawn(h)).toEqual([]);
  });

  test("changed before the line shows the element at once, comes back changed", async () => {
    const h = await fading(look, "[[show plate SMALL]] [[show guest]] <speed=0>Three.");
    await next(h);
    expect(drawn(h).at(-1)).toBe("SMALL");
  });

  test("changed, then cleared by the next line while the fade still plays, has lost the script's picture", async () => {
    const h = await fading(look, "[[show plate SMALL]] <speed=0>Three.\n  <speed=0>Four.", " #clear");
    await next(h);
    await next(h);
    expect(drawn(h)).toEqual([]);
    await settle(h);
    expect(drawn(h).at(-1)).toBe(look ? "FULL" : "nothing");
  });
});

test("an animation of a picture inside an element that fades away plays nothing there (I-5016)", async () => {
  const h = await fading(STYLED, "[[animate plate with shake]] <speed=0>Three.");
  await next(h);
  expect(drawn(h)).toEqual([]);
});

test("a picture changed inside an element that fades away is in a save made during the fade (I-5016)", async () => {
  const play = async (h: UIHarness, act: () => void) => {
    act();
    for (let i = 0; i < 5; i += 1) {
      h.game.update({ deltaMS: 10000 } as any);
      await flushMicrotasks(30);
    }
  };
  const open = async (save?: string) => {
    const h = createHarness(story(STYLED, "[[show plate SMALL]] <speed=0>Three.\n  [[show guest]] <speed=0>Four.", ""), 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: (game) => {
        live(game);
        if (save !== undefined) {
          expect(game.loadToResume(save)).toBe(true);
        }
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    await play(h, () => h.game.start());
    return h;
  };
  const before = await open();
  const [plate] = before.game.module.ui.elementTree.elementsCalled("plate");
  before.game.module.ui.styleImages.receiveStyleImage({ element: plate!.id, image: "FULL" });
  await settle(before);
  await play(before, () => before.game.clickedToContinue());
  await play(before, () => before.game.clickedToContinue());
  expect(before.game.module.ui.elementTree.findElements("plate")).toEqual([]);
  const after = await open(before.game.saveHere()!.data);
  const shown = drawn(after);
  await settle(after);
  shown.push(...drawn(after));
  after.reset();
  await play(after, () => after.game.clickedToContinue());
  shown.push(...drawn(after));
  await settle(after);
  shown.push(...drawn(after));
  expect(shown.at(-1)).toBe("SMALL");
});
