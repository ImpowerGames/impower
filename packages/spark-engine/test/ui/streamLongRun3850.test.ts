import { describe, expect, test, vi } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import { tick } from "./harness/reactiveDrivers";
import { shownLine } from "./harness/storyWays";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const LIVE = "#advance={mode} #pause={gap} #replace={page} #carry={keep} #stack={side}";

const WRITTEN = "#advance=auto #pause=0.6s #replace=run #carry=1 #stack=bottom";

const story = (layout: string, lines: readonly string[]) => `store mode = "auto"
store gap = "0.6s"
store page = "run"
store keep = 1
store side = "bottom"
store add = "after"
store from = "draft"
store wide = true

define character.MIA {
  name = "MIA"
}

layout aside {
  text
}

layout phone {
${layout}
}

scene start
  [[open phone]]
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const TEMPLATE = "{ template.bubble #kind=dialogue { text } }";

const thread = (props: string) => `  stream.thread ${props} ${TEMPLATE}`;

const DRAFTED = `  stream.thread ${LIVE} { template.bubble #kind=dialogue #add={add} #from={from} { text } }`;

const HIDING = `  if wide then
    stream #advance=auto #pause=0.6s ${TEMPLATE}
  else
    stream #advance=auto #pause=0.3s ${TEMPLATE}
  end`;

const messages = (count: number) => Array.from({ length: count }, (_, i) => `MIA: message ${i}`);

const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));

interface Work {
  routes: number;
  copied: number;
  written: number;
}

function counting(game: Game): { work: Work; stop: () => void } {
  const work: Work = { routes: 0, copied: 0, written: 0 };
  const { ui } = game.module;
  const routes = vi.spyOn(ui, "openLayoutsAfter");
  const clone = globalThis.structuredClone;
  const stringify = JSON.stringify;
  const copies = vi.spyOn(globalThis, "structuredClone").mockImplementation(((value: unknown) => {
    work.copied += stringify(value)?.length ?? 0;
    return clone(value);
  }) as typeof structuredClone);
  const store = game.checkpoints;
  const capture = store.capture.bind(store);
  store.capture = () => {
    const writes = vi.spyOn(JSON, "stringify").mockImplementation(((...args: Parameters<typeof stringify>) => {
      const json = stringify(...args);
      work.written += json?.length ?? 0;
      return json;
    }) as typeof stringify);
    capture();
    writes.mockRestore();
  };
  return {
    work,
    stop: () => {
      work.routes = routes.mock.calls.length;
      routes.mockRestore();
      copies.mockRestore();
    },
  };
}

const perLine = ({ routes, copied, written }: Work, lines: number): Work => ({
  routes: routes / lines,
  copied: copied / lines,
  written: written / lines,
});

function previewed(source: string, line: string) {
  const row = source.split("\n").findIndex((text) => text.includes(line));
  const h = createHarness(source, 0, { reactive: true, connect: false });
  expect(h.errors).toEqual([]);
  h.game.setStartFrom({ file: MAIN_URI, line: row });
  return h;
}

function previewWork(layout: string, lines: number): Work {
  const h = previewed(story(layout, messages(lines)), `message ${lines - 5}`);
  const { work, stop } = counting(h.game);
  h.game.simulate();
  stop();
  expect(h.game.simulation).toBe("success");
  return perLine(work, lines);
}

async function playWork(layout: string, lines: number): Promise<Work> {
  const h = createHarness(story(layout, messages(lines)), 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  const { work, stop } = counting(h.game);
  h.game.start();
  await flushMicrotasks(10);
  const last = `message ${lines - 1}`;
  for (let i = 0; i < lines * 60 && shownLine(h) !== last; i += 1) {
    await tick(h, 200, 3);
  }
  stop();
  expect(shownLine(h)).toBe(last);
  return perLine(work, lines);
}

const GROWTH = 1.5;

function expectSteady(short: Work, long: Work) {
  const grew = `a line of the short run ${JSON.stringify(short)}, of the long run ${JSON.stringify(long)}`;
  expect(long.routes, grew).toBeLessThan(short.routes * GROWTH);
  expect(long.copied, grew).toBeLessThan(short.copied * GROWTH);
  expect(long.written, grew).toBeLessThan(short.written * GROWTH);
}

describe("the work for one line of a long stream run (#3850)", () => {
  test.each([
    ["live props", thread(LIVE)],
    ["a stream that can hide", HIDING],
    ["live props and entries added after their words", DRAFTED],
  ])("does not grow with the run when the preview reads ahead for %s", (_, layout) => {
    expectSteady(previewWork(layout, 25), previewWork(layout, 100));
  });

  test.each([
    ["live props", thread(LIVE)],
    ["written props", thread(WRITTEN)],
  ])("does not grow with the run in play with %s", async (_, layout) => {
    expectSteady(await playWork(layout, 25), await playWork(layout, 100));
  });
});

describe("the checkpoints of a long stream run (#3850)", () => {
  test("restore a waiting line that the story then goes on from", () => {
    const h = previewed(story(thread(LIVE), messages(12)), "message 11");
    h.game.simulate();
    const store = h.game.checkpoints;
    expect(h.game.restoreCheckpoint(4)).toBe(true);
    const { interpreter, ui } = store.snapshotAt(4)!.save["modules"];
    expect(copyOf(h.game.module.interpreter.state)).toEqual(interpreter);
    expect(copyOf(h.game.module.ui.state.streamAhead)).toEqual(ui.streamAhead);
    expect(interpreter.buffer.length).toBeGreaterThan(3);
  });
});
