import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const LAYOUT = `replace layout stage {
  backdrop #clear {
    image
  }
  portrait #clear {
    mask.shadow_1
    image
  }
}
replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      stroke
      text
    }
    continuemark
  }
}
`;

const STORY = `${LAYOUT}\n-> start\n\nscene start\n  Hi.\nend\n`;

describe("layout elements", () => {
  test("layout tree construction (full ui/create stream at connect)", async () => {
    const harness = createHarness(STORY);
    await harness.ready;
    expect(harness.snapshotWire("ui/")).toMatchSnapshot();
  });

  test("hide then show an element toggles hidden attribute", async () => {
    const harness = createHarness(STORY);
    await harness.ready;
    harness.reset();
    harness.game.module.ui.hideLayout("main");
    harness.game.module.ui.showLayout("main");
    await flushMicrotasks();
    expect(harness.snapshotWire("ui/")).toMatchSnapshot();
  });
});
