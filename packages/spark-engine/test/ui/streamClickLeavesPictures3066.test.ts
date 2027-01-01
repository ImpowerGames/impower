import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { click, coordinator, firstBubble, release, startHeld, updateGame } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const PICTURES = `override config.ui {
  layouts_initial = { }
}

define character.jo {
  name = "JO"
}

define image.painting {
  src = "https://example.com/painting.png"
}

define image.script_picture {
  src = "https://example.com/script-picture.png"
}

define image.hover_picture {
  src = "https://example.com/hover-picture.png"
}
`;

const TEXTBOX = `replace layout textbox {
  panel {
    illustration { image }
    slot { dialogue | action | title | heading | transitional | exchange | handset }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

layout handset {
  thread {
    stream #advance=auto {
      template.bubble #kind=dialogue #variant=message { text }
    }
  }
}

override style.textbox {
  (>> panel) {
    min_height = "160px"
  }
}
`;

const LONG = "The first message has plenty of words to type slowly.";

const story = (directive: string) => `
scene start
  JO: Ready to go.
  ${directive} JO [message]: ${LONG}
  JO [message]: The following message.
  JO [message]: The final message.
end
`;

type Harness = ReturnType<typeof createHarness>;

async function typeFirstMessage(h: Harness) {
  await click(h);
  for (let count = 0; count < 12 && !coordinator(h)?._startedExecution; count++) {
    await updateGame(h);
  }
  for (let count = 0; count < 12 && coordinator(h)._beatStartedMS == null; count++) {
    await release(h);
    await updateGame(h, 10);
  }
  expect(coordinator(h)?._startedExecution).toBe(true);
  expect(coordinator(h)?._finishedExecution).toBe(false);
}

async function finishRun(h: Harness) {
  await click(h);
  for (let count = 0; count < 12; count++) {
    await release(h);
    await updateGame(h);
  }
}

async function report(h: Harness, element: string, image: string) {
  h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as never);
  await flushMicrotasks(20);
}

const shownIn = (h: Harness, element: string) =>
  (h.game.module.ui.state.styleImage?.[element]?.shows ?? []).findLast(
    (state) => state.control === "show" && state.assets?.length,
  )?.assets;

const pictureWrites = (h: Harness, target: string, src: string) =>
  wire(h.messages).filter(
    (message: any) =>
      message?.method === "ui/write-image" &&
      message.params?.target === target &&
      !message.params.held &&
      JSON.stringify(message.params.instructions).includes(src),
  );

const expectFirstMessageWhole = (h: Harness) => {
  const first = firstBubble(h);
  expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
  expect(first?.instant).toBe(true);
};

describe("one click that finishes a gathered stream run leaves its pictures as they were (#3066)", () => {
  test("a picture a style chose after the line's script picture", async () => {
    const h = await startHeld(
      `${PICTURES}${TEXTBOX}
override style.textbox {
  (>> illustration) {
    image = "painting"
    (@hovered) { image = "hover_picture" }
  }
}
${story("[[show illustration script_picture]]")}`,
    );
    const [element] = h.game.module.ui.findIds("illustration");
    await report(h, element!, "painting");
    await typeFirstMessage(h);
    expect(shownIn(h, element!)).toEqual(["script_picture"]);
    await report(h, element!, "hover_picture");
    expect(shownIn(h, element!)).toEqual(["hover_picture"]);
    h.reset();
    await finishRun(h);
    expectFirstMessageWhole(h);
    expect(shownIn(h, element!)).toEqual(["hover_picture"]);
    expect(pictureWrites(h, "illustration", "script-picture.png")).toEqual([]);
  });

  test("a cast portrait whose style picture changed after the line showed it", async () => {
    const h = await startHeld(
      `${PICTURES}${TEXTBOX}
replace layout stage {
  cast {
    template.actor { portrait { image } }
  }
}

override style.stage {
  (>> portrait) {
    image = "painting"
    (@hovered) { image = "hover_picture" }
  }
}
${story("[[show portrait script_picture]]")}`,
    );
    await typeFirstMessage(h);
    const shown = pictureWrites(h, "portrait", "script-picture.png").at(-1);
    const element = shown?.params.elements?.[0] ?? h.game.module.ui.findIds("portrait")[0];
    expect(element).toBeDefined();
    await report(h, element!, "painting");
    await report(h, element!, "hover_picture");
    expect(shownIn(h, element!)).toEqual(["hover_picture"]);
    h.reset();
    await finishRun(h);
    expectFirstMessageWhole(h);
    expect(shownIn(h, element!)).toEqual(["hover_picture"]);
    expect(pictureWrites(h, "portrait", "script-picture.png")).toEqual([]);
  });

  test("an animation on the line is saved once", async () => {
    const h = await startHeld(`${PICTURES}${TEXTBOX}
scene start
  [[show backdrop painting]]
  JO: Ready to go.
  [[animate backdrop with shake]] JO [message]: ${LONG}
  JO [message]: The following message.
  JO [message]: The final message.
end
`);
    const animations = () =>
      (h.game.module.ui.state.image?.["backdrop"] ?? []).filter((state) => state.control === "animate");
    await typeFirstMessage(h);
    expect(animations()).toHaveLength(1);
    await finishRun(h);
    expectFirstMessageWhole(h);
    expect(animations()).toHaveLength(1);
  });
});
