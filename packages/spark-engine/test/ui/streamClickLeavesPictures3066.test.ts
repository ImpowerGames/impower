import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PICTURES = `define ui as config with
  layouts_initial = { "textbox" }
end

define jo as character with
  name = "JO"
end

define painting as image with
  src = "https://example.com/painting.png"
end

define script_picture as image with
  src = "https://example.com/script-picture.png"
end

define hover_picture as image with
  src = "https://example.com/hover-picture.png"
end
`;

const TEXTBOX = `screen textbox {
  panel {
    illustration { image }
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

layout handset in textbox {
  thread {
    stream {
      dialogue.bubble #variant=message { text }
    }
  }
}

stream handset {
  advance = auto
}

style panel {
  min-height = 160px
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

const current = (h: Harness) => (h.game as any)._coordinator;

async function tick(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

async function click(h: Harness) {
  await h.game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await tick(h);
}

async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

async function start(source: string) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(20);
  for (let count = 0; count < 80 && !current(h)?._finishedExecution; count++) {
    await release(h);
    await tick(h, 100);
  }
  expect(current(h)?._finishedExecution).toBe(true);
  return h;
}

async function typeFirstMessage(h: Harness) {
  await click(h);
  for (let count = 0; count < 12 && !current(h)?._startedExecution; count++) {
    await tick(h);
  }
  for (let count = 0; count < 12 && current(h)._lineStartedMS == null; count++) {
    await release(h);
    await tick(h, 10);
  }
  expect(current(h)?._startedExecution).toBe(true);
  expect(current(h)?._finishedExecution).toBe(false);
}

async function finishRun(h: Harness) {
  await click(h);
  for (let count = 0; count < 12; count++) {
    await release(h);
    await tick(h);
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

const firstBubble = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-text" && /dialogue_bubble-0$/.test(m.params?.target ?? "") && !m.params.held)
    .at(-1)?.params;

const expectFirstMessageWhole = (h: Harness) => {
  const first = firstBubble(h);
  expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
  expect(first?.instant).toBe(true);
};

describe("one click that finishes a gathered stream run leaves its pictures as they were (#3066)", () => {
  test("a picture a style chose after the line's script picture", async () => {
    const h = await start(
      `${PICTURES}${TEXTBOX}
style illustration {
  image = painting
  @hovered { image = hover_picture }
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
    const h = await start(
      `${PICTURES}${TEXTBOX}
layout main {
  stage {
    cast {
      actor { portrait { image } }
    }
  }
}

style portrait {
  image = painting
  @hovered { image = hover_picture }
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
    const h = await start(`${PICTURES}${TEXTBOX}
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
