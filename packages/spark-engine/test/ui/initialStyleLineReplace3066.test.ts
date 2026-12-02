import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SOURCE = (styles: string) => `define ben as character with
  name = "BEN"
end

${styles}

scene start
  BEN: First line.
  BEN: Second line.
  BEN: Third line.
  Action.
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

async function tick(h: Harness, ms: number) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(10);
}

async function finishLine(h: Harness) {
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    h.releasePresence();
    await flushMicrotasks(10);
    await tick(h, 100);
  }
  expect(coordinator(h)._finishedExecution).toBe(true);
}

async function click(h: Harness) {
  coordinator(h)?.onMessage(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await tick(h, 0);
}

const box = (h: Harness, id: string): string => {
  let shown = "";
  for (const m of wire(h.messages)) {
    if (m?.method !== "ui/write-text" || m.params.held) {
      continue;
    }
    const elements: string[] | undefined = m.params.elements;
    if (elements ? !elements.includes(id) : m.params.target !== "dialogue") {
      continue;
    }
    const text = m.params.instructions.map((i: any) => i.text).join("");
    shown = text === "" ? "" : shown === text ? shown : `${shown}${text}`;
  }
  return shown;
};

async function playThree(styles: string): Promise<string[]> {
  const h = createHarness(SOURCE(styles), 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(10);
  const seen: string[] = [];
  for (const line of ["First line.", "Second line.", "Third line."]) {
    if (seen.length > 0) {
      await click(h);
    }
    await finishLine(h);
    expect(said(h)).toContain(line);
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    seen.push(box(h, dialogue!));
  }
  return seen;
}

describe("consecutive lines in PLAY replace the line before (I-3066)", () => {
  test("with no style holding an `@initial` block", async () => {
    expect(await playThree("")).toEqual(["First line.", "Second line.", "Third line."]);
  });

  test("when a style that styles no element holds an `@initial` block", async () => {
    expect(
      await playThree("style nothing_here {\n  @initial { opacity = 0 }\n}"),
    ).toEqual(["First line.", "Second line.", "Third line."]);
  });

  test("when the line's own element is styled with `@initial`", async () => {
    expect(
      await playThree(
        "style dialogue {\n  opacity = 1\n  transition = opacity 0.1s\n  @initial { opacity = 0 }\n}",
      ),
    ).toEqual(["First line.", "Second line.", "Third line."]);
  });
});
