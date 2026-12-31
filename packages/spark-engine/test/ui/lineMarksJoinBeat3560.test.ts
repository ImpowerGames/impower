import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define character.mia {
  name = "MIA"
}

override config.ui {
  layouts_initial = { "main" }
}

replace layout main {
  box {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
}

define style.box {
  (@variant(left)) { translate = "-6px 0" }
  (@variant(right)) { translate = "6px 0" }
}

scene start
  MIA [right]: Wait.
  The doors hiss shut behind her.
  MIA [left]: Don't.
end
`;

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function displayLive(h: UIHarness, beat: any) {
  const coordinator = new Coordinator(h.game, beat);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
}

const lineMarksOutsideBeats = (messages: any[]): unknown[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" && m?.params?.beat !== undefined)
      ? []
      : m?.method === "ui/batch" && Array.isArray(m.params?.messages)
        ? lineMarksOutsideBeats(m.params.messages)
        : m?.method === "ui/showing" && m.params?.line
          ? [m.params.line]
          : [],
  );

const lineMarks = (messages: any[]): unknown[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? lineMarks(m.params.messages)
      : m?.method === "ui/showing" && m.params?.line
        ? [m.params.line]
        : [],
  );

const lineMarksInBeats = (messages: any[]): unknown[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" && m?.params?.beat !== undefined) && Array.isArray(m.params?.messages)
      ? lineMarks(m.params.messages)
      : m?.method === "ui/batch" && Array.isArray(m.params?.messages)
        ? lineMarksInBeats(m.params.messages)
        : [],
  );

describe("a line's variant joins the beat that shows the line (#3560)", () => {
  test("the next line's variant is sent inside its beat's batch, never in a plain batch ahead of it", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    await displayLive(h, h.nextBeat());
    h.messages.length = 0;
    await displayLive(h, h.nextBeat());
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
    expect(lineMarksInBeats(h.messages)).toEqual([{ variant: "left" }]);
  });

  test("a line that starts while the previous beat is still ending sends its variant in its own beat, not the ending one", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    await displayLive(h, h.nextBeat());
    const ui: any = h.game.module.ui;
    expect(ui.beginCompose("beat")).toBe(true);
    ui.composer._compose.ending = true;
    ui.line({ text: { dialogue: [{ text: "Don't." }] }, variant: "left", speaker: { name: "MIA", character: "mia" } });
    h.messages.length = 0;
    expect(ui.beginCompose("beat")).toBe(true);
    await ui.endCompose();
    await flushMicrotasks(10);
    const batches = h.messages.filter((m: any) => (m?.method === "ui/batch" && m?.params?.beat !== undefined));
    expect(batches.map((batch: any) => lineMarks(batch.params.messages))).toEqual([[], [{ variant: "left" }]]);
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });
});
