import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, release, tick } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const SOURCE = `override config.ui {
  layouts_initial = { }
}

define character.ada {
  name = "ADA"
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange | phone }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

layout phone {
  thread {
    stream #advance=auto {
      template.bubble #kind=dialogue #variant=receive { text }
    }
  }
}

override style.textbox {
  (>> frame) {
    min_height = "160px"
    transition = "layout 0.2s"
  }
  (@showing(phone)) { (>> frame) { min_height = "340px" } }
}

scene start
  ADA: hello
  ADA [receive]: one
  ADA [receive]: two
  ADA [receive]: three
end
`;

type Harness = ReturnType<typeof createHarness>;

const said = (h: Harness): string =>
  Object.values(coordinator(h)?._instructions?.text ?? {})
    .flatMap((events: any) => events.map((e: any) => e.text))
    .join("");

const BUBBLE = /template_bubble-(\d+)$/;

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

async function firstLineOfRun(): Promise<Harness> {
  const h = createHarness(SOURCE, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    holdWords: true,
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
    h.releaseWords();
    await tick(h, 100, 10);
  }
  expect(said(h)).toContain("hello");
  await press(h, 10);
  for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; i += 1) {
    await tick(h, 0, 10);
  }
  expect(said(h)).toContain("one");
  expect(coordinator(h)._startedExecution).toBe(true);
  expect(coordinator(h)._finishedExecution).toBe(false);
  return h;
}

async function settleRun(h: Harness) {
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 10);
  }
  await release(h);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 10);
  }
}

const WHOLE = [
  { text: "one", instant: true },
  { text: "two", instant: true },
  { text: "three", instant: true },
];

describe("one click during the first line of a gathered stream run (I-3066)", () => {
  test("while the line's words wait for the thread shows the first line whole with the rest", async () => {
    const h = await firstLineOfRun();
    for (let i = 0; i < 10 && h.heldLayout().length === 0; i += 1) {
      await tick(h, 0, 10);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    const [held] = bubbleWrites(h);
    expect(held?.params).toMatchObject({ held: true });
    expect(bubbles(h)[0]).toBeUndefined();

    await press(h, 10);
    await settleRun(h);

    expect(said(h)).toContain("three");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(bubbles(h)).toEqual(WHOLE);
  });

  test("while the line is typing shows the first line whole with the rest", async () => {
    const h = await firstLineOfRun();
    await release(h);
    h.releaseWords();
    await tick(h, 10, 10);
    expect(said(h)).toContain("one");
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(h.startedTexts().at(-1)?.text).toBe("one");
    expect(bubbles(h)[0]).toBeUndefined();

    await press(h, 10);
    await settleRun(h);

    expect(said(h)).toContain("three");
    expect(bubbles(h)).toEqual(WHOLE);
  });
});
