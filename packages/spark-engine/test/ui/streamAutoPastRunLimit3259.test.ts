import { describe, expect, test } from "vitest";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, finishThenPress, press, tick, typed } from "./harness/reactiveDrivers";

const story = (count: number, props: string) => {
  const lines = Array.from(
    { length: count },
    (_, i) => `  RAFFLES: l${i + 1}${i === count - 1 ? " >" : ""}`,
  ).join("\n");
  return `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream #advance=auto #pause=0 ${props} {
      template.bubble #kind=dialogue { text }
    }
  }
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

const said = (entry: StreamEntry): string =>
  (entry.text["dialogue"] ?? []).map((event) => event.text).join("");

const entries = (h: Harness): string[] =>
  (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map(said);

const carried = (h: Harness): string[] =>
  (h.game.module.ui.streams.entries("phone") as StreamEntry[])
    .filter((entry) => entry.carried)
    .map(said);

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
}

async function walk(h: Harness, last: string): Promise<{ seen: Seen[]; clicks: string[] }> {
  const seen: Seen[] = [];
  const clicks: string[] = [];
  for (let i = 0; i < 20000; i += 1) {
    const line = shown(h);
    const current = coordinator(h);
    if (seen.at(-1)?.line !== line) {
      seen.push({ line, entries: entries(h).length });
    }
    if (line === last && current._finishedExecution) {
      break;
    }
    if (!current._instructions.auto && current._finishedExecution) {
      clicks.push(line);
      await press(h);
      continue;
    }
    await tick(h, 200);
  }
  expect(seen.at(-1)?.line).toBe(last);
  return { seen, clicks };
}

describe("a stream that advances by itself past its 100th line (I-3259)", () => {
  test.each([
    ["#stack=bottom", "a bottom-stacking thread"],
    ["", "a top-stacking thread"],
  ])("%s: lines 101 to 110 follow line 100 with no click (%s)", async (props) => {
    const h = await play(story(110, props));
    const { seen, clicks } = await walk(h, "l110");
    expect(clicks).toEqual([]);
    expect(seen.map((s) => s.line)).toEqual(
      Array.from({ length: 110 }, (_, i) => `l${i + 1}`),
    );
    expect(entries(h)).toEqual(Array.from({ length: 110 }, (_, i) => `l${i + 1}`));
  });

  test("a click in an endless loop shows the lines up to the end of the gathered part, and the stream goes on by itself", async () => {
    const h = await play(`define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream #advance=auto #pause=0.6s {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
  -> loop
end

scene loop
  RAFFLES: tick
  -> loop
end
`);
    expect(shown(h)).toBe("tick");
    expect(entries(h)).toHaveLength(100);
    (h.game as any)._runner._executionStepLimit = 3_000;
    await finishThenPress(h);
    expect(h.game.ending).toBeNull();
    expect(entries(h)).toHaveLength(100);
    expect(reserved(h)).toBe(0);
    expect(coordinator(h)._instructions.auto).toBe(true);
    for (let i = 0; i < 50 && entries(h).length === 100; i += 1) {
      await tick(h, 200);
    }
    expect(h.game.ending).toBeNull();
    expect(entries(h)).toHaveLength(200);
  });

  test.each([[""], [" >>"]])(
    "one click in an endless loop of instant lines ending in '%s' stops at the end of the part, and the stream goes on by itself (I-3821)",
    async (mark) => {
      const h = await play(`define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream #advance=auto #pause=1s {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
  RAFFLES: line1
  -> loop
end

scene loop
  RAFFLES: <speed=0>tick${mark}
  -> loop
end
`);
      expect(shown(h)).toBe("line1");
      await typed(h);
      const beats = (h.game as any)._beats;
      const showBeat = beats.showBeat;
      let lines = 0;
      beats.showBeat = function (this: unknown, ...args: unknown[]) {
        lines += 1;
        expect(lines, "lines shown by one press").toBeLessThan(300);
        return showBeat.apply(this, args);
      };
      await press(h);
      expect(lines).toBe(99);
      expect(shown(h)).toBe("tick");
      expect(entries(h)).toHaveLength(100);
      expect(reserved(h)).toBe(0);
      expect(coordinator(h)._instructions.gatherEnds).toBe(true);
      for (let i = 0; i < 10 && entries(h).length === 100; i += 1) {
        lines = 0;
        await tick(h, 200);
      }
      expect(h.game.ending).toBeNull();
      expect(entries(h).length).toBeGreaterThan(100);
    },
  );

  test("a click on the last line of a gathered part moves to the next line, as at a wait", async () => {
    const lines = Array.from(
      { length: 110 },
      (_, i) => `  RAFFLES: l${i + 1}${i === 109 ? " >" : ""}`,
    ).join("\n");
    const h = await play(`define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream #advance=auto #pause=5s {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
${lines}
end
`);
    expect(shown(h)).toBe("l1");
    await finishThenPress(h);
    expect(shown(h)).toBe("l100");
    expect(coordinator(h)._instructions.auto).toBe(true);
    expect(coordinator(h)._instructions.gatherEnds).toBe(true);
    await typed(h);
    expect(shown(h)).toBe("l100");
    await press(h);
    expect(shown(h)).toBe("l101");
    expect(entries(h)).toHaveLength(110);
    expect(reserved(h)).toBe(9);
  });
});

describe("a stream that waits for a click at its 100th line (I-3259)", () => {
  test("with `#replace=run`, the line after the 100th-line wait starts a fresh page", async () => {
    const lines = Array.from({ length: 101 }, (_, i) =>
      i < 100 ? `  RAFFLES: <speed=0>l${i + 1} >>` : "  RAFFLES: l101",
    ).join("\n");
    const h = await play(`define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  thread {
    stream #replace=run #carry=1 {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
${lines}
end
`);
    for (let i = 0; i < 400 && shown(h) !== "l100"; i += 1) {
      await tick(h, 100);
    }
    expect(shown(h)).toBe("l100");
    expect(coordinator(h)._instructions.auto).toBeUndefined();
    await finishThenPress(h);
    expect(shown(h)).toBe("l101");
    expect(entries(h)).toEqual(["l100", "l101"]);
    expect(carried(h)).toEqual(["l100"]);
  });
});
