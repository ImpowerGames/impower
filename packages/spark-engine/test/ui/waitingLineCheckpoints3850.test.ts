import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, MAIN_URI } from "./harness/uiTestHarness";

const LINES = [
  "MIA: one",
  "MIA: two",
  "[[open aside wait]]",
  "MIA: three",
  "[[close aside wait]]",
  "MIA: four",
  "MIA: five",
];

const STORY = `store mode = "auto"
store gap = "0.6s"

define character.MIA {
  name = "MIA"
}

layout aside {
  text
}

layout phone {
  stream.thread #advance={mode} #pause={gap} { template.bubble #kind=dialogue { text } }
}

scene start
  [[open phone]]
${LINES.map((line) => `  ${line}`).join("\n")}
end
`;

const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));

interface Captured {
  ui: { streamAhead?: unknown };
  interpreter: { buffer?: Instructions[] };
}

describe("the checkpoints of a stream run whose waiting lines wait for a layout (#3850)", () => {
  test("each hold the waiting lines as they stood, though later beats take and hold those lines", () => {
    const h = createHarness(STORY, 0, { reactive: true, connect: false });
    expect(h.errors).toEqual([]);
    h.game.setStartFrom({
      file: MAIN_URI,
      line: STORY.split("\n").findIndex((row) => row.includes("MIA: five")),
    });
    const store = h.game.checkpoints;
    const capture = store.capture.bind(store);
    const states: Captured[] = [];
    store.capture = () => {
      const { ui, interpreter } = h.game.module;
      states.push(copyOf({ ui: ui.state, interpreter: interpreter.state }) as Captured);
      capture();
    };
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    expect(states.length).toBeGreaterThan(5);
    const waiting = states.flatMap(({ ui, interpreter }) => (ui.streamAhead ? (interpreter.buffer ?? []) : []));
    expect(waiting.some(({ text, layout }) => text && layout?.some((event) => event.wait))).toBe(true);
    states.forEach((state, index) => {
      const { ui, interpreter } = store.snapshotAt(index)!.save["modules"];
      expect({ ui, interpreter }, `checkpoint ${index}`).toEqual(state);
    });
  });
});
