import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const SOURCE = `override style.main {
  (>> said) {
    height = "100%"
    (@screen_size(sm)) {
      width = "100%"
    }
    (> text) {
      color = "black"
      font_size = "3cqh"
    }
  }
  (>> dialogue_background) {
    background_image = image.ui_dialogue_box
    position = "absolute"
    aspect_ratio = "1341/381"
  }
}

define image.ui_dialogue_box {
  src = "https://example.com/box.png"
}

define color.accent {
  value = "rgb(10,20,30)"
}

replace layout main {
  talkbox {
    content.said #kind=dialogue #clear {
      text
    }
  }
}



scene start
  Hi.
end
`;

describe("style", () => {
  test("style + variables construction stream", async () => {
    const harness = createHarness(SOURCE);
    await harness.ready;
    const styleCreates = harness
      .snapshotFiltered("ui/create")
      .filter((m: any) => String(m.params?.name ?? "").startsWith("style-"));
    expect(styleCreates).toMatchSnapshot();
  });

  test("authored style block content payload", async () => {
    const harness = createHarness(SOURCE);
    await harness.ready;
    const stylesEl = harness
      .snapshotFiltered("ui/create")
      .find((m: any) => m.params?.name === "style-styles") as any;
    expect(stylesEl?.params?.content).toMatchSnapshot();
  });
});
