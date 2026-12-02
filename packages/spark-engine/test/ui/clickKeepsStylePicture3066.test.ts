import { expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const header = `define ui as config with
  layouts_initial = { "textbox" }
end

define jo as character with
  name = "JO"
end

define painting as image with
  src = "https://example.com/painting.png"
end

screen textbox {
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
  transition = layout 0.2s
  @showing(handset) { min-height = 340px }
}

style illustration {
  image = painting
}
`;

const longMessage = "The first message has plenty of words to type slowly.";
const nextMessage = "The following message.";
const lastMessage = "The final message.";

const thread = (directive = "") => `${header}
scene start
  JO: Ready to go.
  ${directive} JO [message]: ${longMessage}
  JO [message]: ${nextMessage}
  JO [message]: ${lastMessage}
end
`;

type Harness = ReturnType<typeof createHarness>;
const current = (h: Harness) => (h.game as any)._coordinator;

async function tick(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

async function click(h: Harness) {
  await h.game.onReceive(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await tick(h);
}

async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

async function finish(h: Harness) {
  for (let count = 0; count < 80 && !current(h)?._finishedExecution; count++) {
    await release(h);
    await tick(h, 100);
  }
  expect(current(h)?._finishedExecution).toBe(true);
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
  await finish(h);
  return h;
}

const text = (params: any): string => params.instructions.map((item: any) => item.text).join("");
const writes = (h: Harness) => wire(h.messages).filter((msg) => msg?.method === "ui/write-text");
const bubbles = (h: Harness) => writes(h).filter((msg) => /dialogue_bubble-\d+$/.test(msg.params.target));
const visibleBubbles = (h: Harness) => bubbles(h).filter((msg) => !msg.params.held);

async function reachStartedLine(h: Harness) {
  await click(h);
  for (let count = 0; count < 12 && !current(h)?._startedExecution; count++) {
    await tick(h);
  }
  expect(current(h)?._startedExecution).toBe(true);
  expect(current(h)?._finishedExecution).toBe(false);
}

async function advanceGathering(h: Harness) {
  await click(h);
  for (let count = 0; count < 12; count++) {
    await release(h);
    await tick(h);
  }
  const last = new Map<string, { text: string; instant: boolean }>();
  for (const { params } of visibleBubbles(h)) {
    last.set(params.target, { text: text(params), instant: params.instant });
  }
  return [...last.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry);
}

test("a picture a style chose after a script line survives the click that finishes a gathered run (#3066)", async () => {
  const source = thread("[[show illustration script_picture]]")
    .replace("screen textbox {", `define script_picture as image with
  src = "https://example.com/script-picture.png"
end

define hover_picture as image with
  src = "https://example.com/hover-picture.png"
end

screen textbox {`)
    .replace("  image = painting\n}", "  image = painting\n  @hovered { image = hover_picture }\n}");
  const h = await start(source);
  const ui = h.game.module.ui;
  const [element] = ui.findIds("illustration");
  expect(element).toBeDefined();
  const report = async (image: string) => {
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as never);
    await flushMicrotasks(20);
  };
  const shown = () =>
    (ui.state.styleImage?.[element!]?.shows ?? []).findLast((state) => state.control === "show" && state.assets?.length)
      ?.assets;
  await report("painting");
  expect(shown()).toEqual(["painting"]);
  await reachStartedLine(h);
  expect(shown()).toEqual(["script_picture"]);
  for (let count = 0; count < 12 && current(h)._lineStartedMS == null; count++) {
    await release(h);
    await tick(h, 10);
  }
  expect(current(h)._finishedExecution).toBe(false);
  expect(current(h)._lineStartedMS).not.toBeNull();
  await report("hover_picture");
  expect(shown()).toEqual(["hover_picture"]);
  await advanceGathering(h);
  expect(shown()).toEqual(["hover_picture"]);
});
