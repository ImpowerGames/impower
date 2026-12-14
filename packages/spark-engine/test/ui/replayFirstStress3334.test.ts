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
});
