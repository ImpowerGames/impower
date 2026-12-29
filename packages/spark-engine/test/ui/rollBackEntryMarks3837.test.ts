import { describe, expect, test } from "vitest";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, finishThenPress, tick, typed } from "./harness/reactiveDrivers";

const SOURCE = `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  continuemark { text "▼" }
  thread {
    stream #advance=auto #pause=0.3s {
      template.bubble #kind=dialogue {
        text
        continuemark { text "▼" }
      }
    }
  }
}

scene start
  [[open phone]]
  RAFFLES: one
  RAFFLES: two
  RAFFLES: three >
  RAFFLES: four >
  RAFFLES: five >
end
`;

type Harness = ReturnType<typeof createHarness>;

const shown = (h: Harness): string =>
  (coordinator(h)?._instructions.text?.["dialogue"] ?? []).map((event: any) => event.text).join("");

const stream = (h: Harness): any => (h.game.module.ui as any)._state.streams["phone/0"];

const savedDisplays = (h: Harness): (string | undefined)[] =>
  stream(h).entries.map((entry: any) => stream(h).styles?.[entry.id]?.["continuemark"]?.["display"] || undefined);

const painted = (h: Harness): { outside: unknown[]; entries: unknown[] } => {
  const marks = (h.game.module.ui as any).findElements("continuemark");
  const read = (el: any) => {
    const paint: { display: unknown; presence: unknown } = { display: null, presence: null };
    for (const message of flattenMessages(h.messages)) {
      const params = message?.params;
      if (message?.method === "ui/create" && params?.element === el.id) {
        paint.display = params.style?.["display"] ?? null;
        paint.presence = params.attributes?.["data-presence"] ?? null;
      }
      for (const effect of message?.method === "ui/presence" ? params.effects : []) {
        if (effect.element === el.id && effect.presence === "show") {
          paint.presence = null;
        }
      }
      if (message?.method === "ui/update" && params?.element === el.id) {
        if (params.style && "display" in params.style) {
          paint.display = params.style["display"] || null;
        }
        if (params.attributes && "data-presence" in params.attributes) {
          paint.presence = params.attributes["data-presence"] || null;
        }
      }
    }
    return paint;
  };
  const inside = (el: any) => (h.game.module.ui as any).elementTree.insideStream(el);
  return {
    outside: marks.filter((el: any) => !inside(el)).map(read),
    entries: marks.filter(inside).map(read),
  };
};

async function start(saved?: string): Promise<Harness> {
  const h = createHarness(SOURCE, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  if (saved) {
    expect(h.game.loadToResume(saved)).toBe(true);
    await h.reconnect();
  }
  h.game.start();
  await flushMicrotasks(10);
  return h;
}

async function playToFour(): Promise<Harness> {
  const h = await start();
  for (let i = 0; i < 400 && shown(h) !== "three"; i += 1) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe("three");
  await finishThenPress(h);
  expect(shown(h)).toBe("four");
  await typed(h);
  return h;
}

async function skipBackFromEnding(h: Harness): Promise<void> {
  await finishThenPress(h);
  expect(shown(h)).toBe("five");
  await finishThenPress(h);
  await flushMicrotasks(20);
  expect((h.game.module.ui.state as any).style.continuemark.display).toBe("none");
  expect((await h.game.rollBack("beat")).moved).toBe(true);
  await flushMicrotasks(20);
  expect(shown(h)).toBe("four");
}

const HIDDEN = { display: "none", presence: "initial" };
const SHOWN = { display: null, presence: null };

describe("a step back from the ending keeps each entry's own continuemark (I-3837)", () => {
  test("lines that advanced by themselves keep their mark hidden, and the ending's hide is cleared everywhere else", async () => {
    const h = await playToFour();
    const forward = painted(h);
    expect(forward).toEqual({ outside: [SHOWN], entries: [HIDDEN, HIDDEN, SHOWN, SHOWN] });
    expect(savedDisplays(h)).toEqual(["none", "none", undefined, undefined]);

    await skipBackFromEnding(h);
    expect(savedDisplays(h)).toEqual(["none", "none", undefined, undefined]);
    expect(painted(h)).toEqual(forward);
  });

  test("a save made after the step back loads with those marks hidden", async () => {
    const h = await playToFour();
    await skipBackFromEnding(h);
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();

    const loaded = await start(saved!.data);
    await flushMicrotasks(20);
    expect(shown(loaded)).toBe("four");
    expect(savedDisplays(loaded)).toEqual(["none", "none", undefined, undefined]);
    expect(painted(loaded).entries.slice(0, 2)).toEqual([HIDDEN, HIDDEN]);
  });
});
