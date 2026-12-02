import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SOURCE = `define ui as config with
  layouts_initial = { "textbox" }
end

define ada as character with
  name = "ADA"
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

scene start
  ADA: hello
  ADA [receive]: one
  ADA [receive]: two
  ADA [receive]: three
end
`;

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const said = (h: Harness): string =>
  Object.values(coordinator(h)?._instructions?.text ?? {})
    .flatMap((events: any) => events.map((e: any) => e.text))
    .join("");

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const BUBBLE = /dialogue_bubble-(\d+)$/;

const bubbleWrites = (h: Harness) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && BUBBLE.test(m.params?.target ?? ""),
  );

const bubbles = (h: Harness): ({ text: string; instant: boolean } | undefined)[] => {
  const last = new Map<number, any>();
  for (const m of bubbleWrites(h)) {
    if (!m.params.held) {
      last.set(Number(BUBBLE.exec(m.params.target)![1]), m.params);
    }
  }
  return Array.from({ length: Math.max(-1, ...last.keys()) + 1 }, (_, index) => {
    const params = last.get(index);
    return (
      params && {
        text: params.instructions.map((i: any) => i.text).join(""),
        instant: Boolean(params.instant),
      }
    );
  });
};

async function tick(h: Harness, ms: number) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(10);
}

async function press(h: Harness) {
  coordinator(h)?.onMessage(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await tick(h, 0);
}

async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

async function firstLineOfRun(): Promise<Harness> {
  const h = createHarness(SOURCE, 0, {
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
  await flushMicrotasks(10);
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    await release(h);
    await tick(h, 100);
  }
  expect(said(h)).toContain("hello");
  await press(h);
  for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; i += 1) {
    await tick(h, 0);
  }
  expect(said(h)).toContain("one");
  expect(coordinator(h)._startedExecution).toBe(true);
  expect(coordinator(h)._finishedExecution).toBe(false);
  return h;
}

async function settleRun(h: Harness) {
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
  await release(h);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

const WHOLE = [
  { text: "one", instant: true },
  { text: "two", instant: true },
  { text: "three", instant: true },
];

describe("one click during the first line of a gathered stream run (I-3066)", () => {
  test("while the line waits for the motion it caused shows the first line whole with the rest", async () => {
    const h = await firstLineOfRun();
    expect(h.heldLayout().length).toBeGreaterThan(0);
    const [held] = bubbleWrites(h);
    expect(held?.params).toMatchObject({ held: true });
    expect(bubbles(h)[0]).toBeUndefined();

    await press(h);
    await settleRun(h);

    expect(said(h)).toContain("three");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(bubbles(h)).toEqual(WHOLE);
  });

  test("while the line is typing shows the first line whole with the rest", async () => {
    const h = await firstLineOfRun();
    for (let i = 0; i < 10 && !bubbles(h)[0]; i += 1) {
      await release(h);
      await tick(h, 10);
    }
    expect(said(h)).toContain("one");
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(bubbles(h)[0]).toEqual({ text: "one", instant: false });

    await press(h);
    await settleRun(h);

    expect(said(h)).toContain("three");
    expect(bubbles(h)).toEqual(WHOLE);
  });
});
