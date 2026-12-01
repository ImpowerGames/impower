import { describe, expect, test } from "vitest";
import { createHarness } from "../ui/harness/uiTestHarness";

const source = (timing: string) => `morph talk {
  blend = cut
  timing {
    duration = 0.04
    easing = linear
${timing}  }
  keyframes {
    from {
      mouth {
        state = closed
      }
    }
    to {
      mouth {
        state = open
      }
    }
  }
}

scene start
  Hello.
end
`;

const timingOf = async (text: string) => {
  const harness = createHarness(text);
  await harness.ready;
  const ui: any = harness.game.module.ui;
  return ui.morphTiming("talk");
};

describe("a morph's `frame_rate` reaches the timing the engine sends the player (#3095)", () => {
  test("a written `frame_rate` is sent as written", async () => {
    expect((await timingOf(source("    frame_rate = 120\n"))).frame_rate).toBe(120);
  });

  test("a morph that does not write it is sent 60", async () => {
    expect((await timingOf(source(""))).frame_rate).toBe(60);
  });
});
