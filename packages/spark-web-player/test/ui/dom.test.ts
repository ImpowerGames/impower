import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const LAYOUT = `define character.HERO {
  name = "HERO"
}

define image.BG {
  src = "https://example.com/bg.png"
}

replace layout stage {
  backdrop #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

function story(body: string) {
  return `${LAYOUT}\n\n\nscene start\n${body}\nend\n`;
}

describe("dom render", () => {
  test("layout tree renders into overlay", async () => {
    const harness = createDOMHarness(story(`  Hi.`));
    await harness.ready;
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("dialogue line renders per-glyph text spans", async () => {
    const harness = createDOMHarness(story(`  HERO: Hi.`));
    await harness.ready;
    harness.jumpTo("start");
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("image show renders background span + img", async () => {
    const harness = createDOMHarness(story(`  [[show backdrop BG]]`));
    await harness.ready;
    harness.jumpTo("start");
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("inline-styled dialogue (bold) sets font-weight on the styled span", async () => {
    const harness = createDOMHarness(story(`  HERO: This is **bold**.`));
    await harness.ready;
    harness.jumpTo("start");
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });
});

const IMAGE_LAYOUT = `define image.BG {
  src = "https://example.com/bg.png"
}

define image.BG2 {
  src = "https://example.com/bg2.png"
}

define image.SPRITE {
  src = "https://example.com/hero.png"
}

define image.SHADOW {
  src = "https://example.com/shadow.png"
}

replace layout stage {
  backdrop #clear {
    image
  }
  portrait #clear {
    image
  }
}
`;

function imageStory(body: string) {
  return `${IMAGE_LAYOUT}\n\n\nscene start\n${body}\nend\n`;
}

async function runImageBeats(body: string) {
  const harness = createDOMHarness(imageStory(body));
  await harness.ready;
  harness.jumpTo("start");
  let beat = harness.nextBeat();
  while (beat) {
    await harness.display(beat, true);
    await flushMicrotasks();
    beat = harness.nextBeat();
  }
  return harness;
}

describe("dom render · image lifecycle", () => {
  test("image hide clears the backdrop layer", async () => {
    const harness = await runImageBeats(
      `  [[show backdrop BG]]\n  [[hide backdrop]]`,
    );
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("crossfade: show BG then BG2 leaves only the new layer", async () => {
    const harness = await runImageBeats(
      `  [[show backdrop BG]]\n  [[show backdrop BG2]]`,
    );
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("layered images stack background-image on one span", async () => {
    const harness = await runImageBeats(`  [[show portrait SPRITE+SHADOW]]`);
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("image animate keeps the shown layer", async () => {
    const harness = await runImageBeats(
      `  [[show portrait SPRITE]]\n  [[animate portrait with shake]]`,
    );
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("asset-bearing hide destroys its transient layer (no leak)", async () => {
    const shown = await runImageBeats(`  [[show backdrop BG]]`);
    const shownCount =
      shown.overlay.querySelectorAll(".backdrop .instance").length;
    const hidden = await runImageBeats(
      `  [[show backdrop BG]]\n  [[hide backdrop BG]]`,
    );
    expect(
      hidden.overlay.querySelectorAll(".backdrop .instance").length,
    ).toBe(shownCount);
    expect(hidden.snapshotDOM()).toMatchSnapshot();
  });
});

const CHOICE_LAYOUT = `replace layout main {
  content #kind=dialogue #clear {
    text
  }
  choice.0 #clear {
    text
  }
  choice.1 #clear {
    text
  }
}
`;

const CHOICE_STORY = `${CHOICE_LAYOUT}


scene start
  Pick:
  choose
    + label a
      Apple
      Chose apple.
      -> DONE
    + label b
      Banana
      Chose banana.
      -> DONE
  end
end
`;

describe("dom render · choices + real click", () => {
  test("choices render into overlay", async () => {
    const harness = createDOMHarness(CHOICE_STORY);
    await harness.ready;
    harness.jumpTo("start");
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });

  test("a real DOM click on a choice clears the choices", async () => {
    const harness = createDOMHarness(CHOICE_STORY);
    await harness.ready;
    harness.jumpTo("start");
    const beat = harness.nextBeat();
    await harness.display(beat!, true);
    await flushMicrotasks();

    const choiceEl = harness.overlay.querySelector(
      "[image], .choice, [class*='choice']",
    ) as HTMLElement | null;
    const clickable =
      choiceEl ??
      (Array.from(harness.overlay.querySelectorAll("*")).find((el) =>
        (el as HTMLElement).className?.split(" ").includes("choice"),
      ) as HTMLElement | undefined);
    expect(clickable).toBeTruthy();
    const win = harness.overlay.ownerDocument.defaultView!;
    clickable!.dispatchEvent(
      new win.MouseEvent("click", { bubbles: true, button: 0 }),
    );
    await flushMicrotasks();
    expect(harness.snapshotDOM()).toMatchSnapshot();
  });
});
