import { describe, expect, test } from "vitest";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";

const story = (count: number, settings: string) => {
  const lines = Array.from(
    { length: count },
    (_, i) => `  RAFFLES: l${i + 1}${i === count - 1 ? " >" : ""}`,
  ).join("\n");
  return `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  thread {
    stream {
      dialogue.bubble { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0
${settings}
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
    ["stack = bottom", "a bottom-stacking thread"],
    ["", "a top-stacking thread"],
  ])("%s: lines 101 to 110 follow line 100 with no click (%s)", async (settings) => {
    const h = await play(story(110, settings));
    const { seen, clicks } = await walk(h, "l110");
    expect(clicks).toEqual([]);
    expect(seen.map((s) => s.line)).toEqual(
      Array.from({ length: 110 }, (_, i) => `l${i + 1}`),
    );
    expect(entries(h)).toEqual(Array.from({ length: 110 }, (_, i) => `l${i + 1}`));
  });
});
