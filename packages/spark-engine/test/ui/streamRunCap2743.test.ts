import { describe, expect, test } from "vitest";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";

const story = (count: number, after?: string) => {
  const lines = [
    ...Array.from({ length: count }, (_, i) => `  RAFFLES: l${i + 1}${i === count - 1 ? " >" : ""}`),
    ...(after ? [`  RAFFLES: ${after} >`] : []),
  ].join("\n");
  return `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream {
      template.dialogue.bubble { text }
    }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0"
}

scene start
  [[open phone]]
${lines}
end
`;
};

type Harness = ReturnType<typeof createHarness>;

const shown = (h: Harness): string =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? [])
    .map((event: any) => event.text)
    .join("");

const entries = (h: Harness): number =>
  (h.game.module.ui.streams.entries("phone") as StreamEntry[]).length;

const reserved = (h: Harness): number =>
  (h.game.module.ui as any)._state.streams?.["phone/0"]?.reserved ?? 0;

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  return h;
}

interface Seen {
  line: string;
  entries: number;
  waits: boolean;
}

async function walk(h: Harness, last: string): Promise<Seen[]> {
  const seen: Seen[] = [];
  for (let i = 0; i < 20000; i += 1) {
    const line = shown(h);
    const current = coordinator(h);
    if (seen.at(-1)?.line !== line) {
      seen.push({ line, entries: entries(h), waits: !current._instructions.auto });
    }
    if (line === last && current._finishedExecution) {
      break;
    }
    if (!current._instructions.auto && current._finishedExecution) {
      await press(h);
      continue;
    }
    await tick(h, 200);
  }
  expect(seen.at(-1)?.line).toBe(last);
  return seen;
}

const waitsOf = (seen: Seen[]) => seen.filter((s) => s.waits).map((s) => s.line);

const sizesOf = (seen: Seen[]) => [...new Set(seen.map((s) => s.entries))];

const runOf = (seen: Seen[], from: number, to: number) =>
  seen.slice(from - 1, to).map((s) => s.entries);

describe("a stream run longer than 100 lines (I-2743)", () => {
  test("a run of exactly 100 lines is one run sized once, waiting only at its last line", async () => {
    const h = await play(story(100));
    const seen = await walk(h, "l100");
    expect(seen).toHaveLength(100);
    expect(waitsOf(seen)).toEqual(["l100"]);
    expect(sizesOf(seen)).toEqual([100]);
  });

  test("a run of 101 lines waits only at its last, sized 100 then 101", async () => {
    const h = await play(story(101));
    const seen = await walk(h, "l101");
    expect(waitsOf(seen)).toEqual(["l101"]);
    expect(sizesOf(runOf(seen, 1, 100).map((entries) => ({ entries } as Seen)))).toEqual([100]);
    expect(seen[100]!.entries).toBe(101);
  });

  test("a run of 250 lines waits only at its last, sized once for each part of 100", async () => {
    const h = await play(story(250));
    const seen = await walk(h, "l250");
    expect(waitsOf(seen)).toEqual(["l250"]);
    expect([...new Set(runOf(seen, 1, 100))]).toEqual([100]);
    expect([...new Set(runOf(seen, 101, 200))]).toEqual([200]);
    expect([...new Set(runOf(seen, 201, 250))]).toEqual([250]);
  });
});

describe("the wait after a run longer than 100 lines (I-2743)", () => {
  test("a save at the wait loads with all 101 lines shown and the next line still to read", async () => {
    const source = story(101, "after");
    const h = await play(source);
    await walk(h, "l101");
    expect(coordinator(h)._instructions.auto).toBeUndefined();
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = createHarness(source, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    expect(shown(loaded)).toBe("l101");
    expect(entries(loaded)).toBe(101);
    expect(reserved(loaded)).toBe(0);
    await walk(loaded, "after");
    expect(entries(loaded)).toBe(102);
  });

  test("a step back from the line after the wait returns to the wait with all 101 lines", async () => {
    const h = await play(story(101, "after"));
    await walk(h, "after");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("l101");
    expect(entries(h)).toBe(101);
    expect(reserved(h)).toBe(0);
  });

  test.each([
    [50, 100, 50],
    [100, 100, 0],
    [101, 101, 0],
  ])("the preview of line %i shows the room the game has there", async (line, total, room) => {
    const source = story(101);
    const at = source.split("\n").findIndex((text) => text.trim().startsWith(`RAFFLES: l${line}`));
    const h = createHarness(source, at, { autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line: at });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(at);
    await flushMicrotasks(30);
    expect([entries(h), reserved(h)]).toEqual([total, room]);
  });
});

const TWO_STREAMS = `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream { template.dialogue.bubble { text } }
    stream { template.action.memo { text } }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0"
}
`;

const alternating = (count: number) =>
  `${TWO_STREAMS}
scene start
  [[open phone]]
${Array.from(
  { length: count },
  (_, i) => `  ${i % 2 ? "" : "RAFFLES: "}l${i + 1}${i === count - 1 ? " >" : ""}`,
).join("\n")}
end
`;

const lineOf = (h: Harness): string =>
  Object.entries(coordinator(h)?._instructions?.text ?? {})
    .filter(([target]) => target === "dialogue" || target === "action")
    .flatMap(([, events]: [string, any]) => events.map((event: any) => event.text))
    .join("");

const sizes = (h: Harness) =>
  [0, 1].map((index) => h.game.module.ui.streams.entries("phone", index).length);

describe("a run that two open layouts receive (I-2743)", () => {
  const twoLayouts = `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread { stream { template.dialogue { text } } }
}

layout log {
  thread { stream { template.dialogue { text } } }
}

define stream.phone {
  advance = "auto"
  pause = "0.6s"
}

define stream.log {
  advance = "auto"
  pause = "0.6s"
}

scene start
  [[open phone]]
  [[open log]]
  RAFFLES: one
  RAFFLES: two
  RAFFLES: three >
end
`;

  const both = (h: Harness) =>
    ["phone", "log"].map((name) => [
      h.game.module.ui.streams.entries(name).length,
      (h.game.module.ui as any)._state.streams?.[`${name}/0`]?.reserved ?? 0,
    ]);

  test("each layout makes room for the whole run before its first line", async () => {
    const h = await play(twoLayouts);
    expect(shown(h)).toBe("one");
    expect(both(h)).toEqual([
      [3, 2],
      [3, 2],
    ]);
    for (let i = 0; i < 50 && shown(h) !== "two"; i += 1) {
      await tick(h, 200);
    }
    expect(shown(h)).toBe("two");
    expect(both(h)).toEqual([
      [3, 1],
      [3, 1],
    ]);
  });
});

describe("a run across the streams of one layout (I-2743)", () => {
  test("every stream reserves the lines it takes, whichever stream the current line goes to", async () => {
    const h = await play(alternating(101));
    for (let i = 0; i < 10 && !lineOf(h); i += 1) {
      await tick(h, 0);
    }
    expect(lineOf(h)).toBe("l1");
    expect(sizes(h)).toEqual([50, 50]);
    for (let i = 0; i < 50 && lineOf(h) !== "l2"; i += 1) {
      await tick(h, 200);
    }
    expect(lineOf(h)).toBe("l2");
    expect(sizes(h)).toEqual([50, 50]);
  });

  test("the layout's run goes past its hundredth line with no click when its lines alternate between streams", async () => {
    const h = await play(alternating(101));
    const waits: string[] = [];
    let last = "";
    for (let i = 0; i < 5000; i += 1) {
      const line = lineOf(h);
      const current = coordinator(h);
      if (line !== last) {
        last = line;
        if (!current._instructions.auto) {
          waits.push(line);
        }
        expect(sizes(h).reduce((a, b) => a + b, 0)).toBe(line === "l101" ? 101 : 100);
      }
      if (line === "l101" && current._finishedExecution) {
        break;
      }
      if (!current._instructions.auto && current._finishedExecution) {
        await press(h);
      } else {
        await tick(h, 200);
      }
    }
    expect(waits).toEqual(["l101"]);
  });

  test("a clear starts a fresh run rather than counting on from the run before it", async () => {
    const h = await play(`define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream { template.dialogue.bubble { text } }
  }
}

define stream.phone {
  advance = "auto"
  pause = "0"
}

scene start
  [[open phone]]
${Array.from({ length: 99 }, (_, i) => `  RAFFLES: l${i + 1}`).join("\n")}
  [[clear phone]]
  RAFFLES: new1
  RAFFLES: new2
  RAFFLES: new3 >
end
`);
    await press(h);
    for (let i = 0; i < 10 && shown(h) !== "l99"; i += 1) {
      await tick(h, 0);
    }
    expect(shown(h)).toBe("l99");
    for (let i = 0; i < 10 && !coordinator(h)._finishedExecution; i += 1) {
      await tick(h, 200);
    }
    await press(h);
    expect(shown(h)).toBe("new1");
    expect(coordinator(h)._instructions.auto).toBe(true);
    expect([entries(h), reserved(h)]).toEqual([3, 2]);
  });
});
