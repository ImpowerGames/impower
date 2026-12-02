import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const HEAD = `define ui as config with
  layouts_initial = { "textbox" }
end

define ada as character with
  name = "ADA"
end

define sky as image with
  src = "https://example.com/sky.png"
end

screen textbox {
  frame {
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

layout phone in textbox {
  thread {
    stream {
      dialogue.bubble #variant=receive { text }
    }
  }
}

stream phone {
  advance = auto
}

style frame {
  min-height = 160px
  transition = layout 0.2s
  @showing(phone) { min-height = 340px }
}
`;

const PLAIN = `${HEAD}
scene start
  [[show backdrop sky]]
  ADA: Ready.
  [[animate backdrop with shake]] ADA: A plain line with quite a few words to type out slowly.
  ADA: Next line.
end
`;

const THREAD = `${HEAD}
scene start
  [[show backdrop sky]]
  ADA: Ready.
  [[animate backdrop with shake]] ADA [receive]: First message has several words.
  ADA [receive]: Second message has several words.
  ADA [receive]: Stop here. >
  ADA [receive]: Still waiting.
end
`;

const STYLED = `${HEAD.replace("    slot\n", "    box { image }\n    slot\n")}
style box {
  image = sky
}

scene start
  [[show box sky]]
  ADA: Ready.
  [[animate box with shake]] ADA: A plain line with quite a few words to type out slowly.
  ADA: Next line.
end
`;

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const animations = (h: Harness) =>
  (h.game.module.ui.state.image?.["backdrop"] ?? []).filter((state) => state.control === "animate");

async function tick(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

async function tap(h: Harness) {
  await h.game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await tick(h);
}

async function settle(h: Harness) {
  for (let i = 0; i < 80 && !coordinator(h)?._finishedExecution; ++i) {
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(20);
    await tick(h, 50);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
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
  await settle(h);
  return h;
}

async function reachAnimatedLine(h: Harness) {
  await tap(h);
  for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; ++i) {
    await tick(h);
  }
  expect(coordinator(h)?._instructions.image?.backdrop).toHaveLength(1);
  expect(coordinator(h)?._finishedExecution).toBe(false);
  expect(animations(h)).toHaveLength(1);
}

describe("one click that shows a line whole records its picture animation once (#3066)", () => {
  test("a plain line clicked while it types", async () => {
    const h = await start(PLAIN);
    await reachAnimatedLine(h);
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(20);
    await tick(h, 16);
    await tap(h);
    for (let i = 0; i < 5; ++i) {
      await tick(h);
    }
    expect(coordinator(h)?._finishedExecution).toBe(true);
    expect(animations(h)).toHaveLength(1);
  });

  test("the first line of a gathered stream run clicked while it waits", async () => {
    const h = await start(THREAD);
    await reachAnimatedLine(h);
    await tap(h);
    for (let i = 0; i < 5; ++i) {
      await tick(h);
    }
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(20);
    for (let i = 0; i < 5; ++i) {
      await tick(h);
    }
    expect(animations(h)).toHaveLength(1);
    const first = wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-text" && /dialogue_bubble-0$/.test(m.params?.target ?? "") && !m.params.held)
      .at(-1)?.params;
    expect(first?.instructions.map((i: any) => i.text).join("")).toBe("First message has several words.");
    expect(first?.instant).toBe(true);
  });

  test("a line clicked while it types, whose picture a script line put in a styled element", async () => {
    const h = await start(STYLED);
    const [box] = h.game.module.ui.findIds("box");
    const shown = () =>
      (h.game.module.ui.state.styleImage?.[box!]?.shows ?? []).filter((state) => state.control === "animate");
    await tap(h);
    for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; ++i) {
      await tick(h);
    }
    expect(coordinator(h)?._finishedExecution).toBe(false);
    expect(shown()).toHaveLength(1);
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(20);
    await tick(h, 16);
    await tap(h);
    expect(coordinator(h)?._finishedExecution).toBe(true);
    expect(shown()).toHaveLength(1);
  });
});
