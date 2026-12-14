import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const MIA = `define mia as character with
  name = "MIA"
end
`;

const LINE = "Hello *there* my friend";

const SCRIPT = `${MIA}
scene start
  MIA:
    Hi.
  MIA:
    ${LINE}
end
`;

function bendsOf(beat: Instructions | undefined): number[] {
  const event = (beat?.audio?.["typewriter"] ?? []).find(
    (e) => e.assets![0]!.split("~")[0]!.endsWith("character"),
  );
  expect(event).toBeTruthy();
  return event!.assets![0]!
    .split("~")
    .slice(1)
    .map((tone) => Number(/b(.*)$/.exec(tone)![1]));
}

async function firstBeatBends(): Promise<number[]> {
  const h = createHarness(`${MIA}\nscene start\n  MIA:\n    ${LINE}\nend\n`);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  return bendsOf(h.nextBeat());
}

describe("the first beat played from the cursor keeps its stress (#3334)", () => {
  test("playing from a stressed line gives it the bends it has when the story starts on it", async () => {
    const expected = await firstBeatBends();
    expect(Math.max(...expected)).toBeGreaterThan(0);

    const h = createHarness(SCRIPT);
    await h.ready;
    const line = SCRIPT.split("\n").findIndex((l) => l.includes(LINE));
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    expect(bendsOf(h.nextBeat())).toEqual(expected);
  });

  test("a presented beat split by a load keeps its stress while simulating", async () => {
    const expected = await firstBeatBends();
    const h = createHarness(`${MIA}\nscene start\n  MIA:\n    ${LINE}\nend\n`);
    await h.ready;
    const interpreter = h.game.module.interpreter;
    const calls: Parameters<typeof interpreter.queue>[] = [];
    const queue = interpreter.queue.bind(interpreter);
    interpreter.queue = (...args) => {
      calls.push(args);
      queue(...args);
    };
    h.jumpToFlow("start");
    await flushMicrotasks(10);
    h.nextBeat();
    interpreter.queue = queue;
    const [tables, , content, source] = calls.at(-1)!;
    interpreter.clearQueuedBeats();
    h.game.context.system.simulating = "start";
    try {
      interpreter.queue([...tables, { load: "mia" }], [], content, source, true);
    } finally {
      h.game.context.system.simulating = undefined;
    }
    expect(bendsOf(interpreter.nextBeat)).toEqual(expected);
  });
});
