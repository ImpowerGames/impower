import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const LAYOUT = `replace layout main {
  content #kind=dialogue #clear {
    text
  }
  choice.0 #clear {
    text
  }
  choice.1 #clear {
    text
  }
  choice.2 #clear {
    text
  }
}
`;

const CHOICE_STORY = `${LAYOUT}


scene start
  choose
    Pick a fruit:
    + label a
      Apple
      You chose apple.
      -> DONE
    + label b
      Banana
      You chose banana.
      -> DONE
    + label c
      Cherry
      You chose cherry.
      -> DONE
  end
end
`;

describe("choices", () => {
  test("N choices render (text + per-choice observe)", async () => {
    const harness = createHarness(CHOICE_STORY);
    await harness.ready;
    harness.jumpToFlow("start");
    harness.reset();
    const beat = harness.nextBeat();
    expect(beat?.choices).toEqual(["choice 0", "choice 1", "choice 2"]);
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(harness.snapshotWire("ui/")).toMatchSnapshot();
  });

  test("click first choice → clear + advance round-trip", async () => {
    const harness = createHarness(CHOICE_STORY);
    await harness.ready;
    harness.jumpToFlow("start");
    harness.reset();
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();

    const observed = harness.observedElementIds();
    expect(observed.length).toBe(3);

    harness.reset();
    harness.emitEvent("click", observed[0]!, { button: 0 });
    await flushMicrotasks();
    expect(harness.snapshotWire("ui/")).toMatchSnapshot("ui-after-click");
    expect(
      harness.messages.some((m) => m.method === "game/chosePathToContinue"),
    ).toBe(true);
  });
});
