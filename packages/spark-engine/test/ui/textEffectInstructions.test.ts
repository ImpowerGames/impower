import { describe, expect, test } from "vitest";
import { WriteTextMessage } from "../../src/game/modules/ui/classes/messages/WriteTextMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const LAYOUT = `replace layout main {
  content #kind=action #clear {
    text
  }
}
`;

function flattenMessages(messages: any[]): any[] {
  return messages.flatMap((m) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? flattenMessages(m.params.messages)
      : [m],
  );
}

async function runFirstBeat(source: string) {
  const harness = createHarness(source);
  if (harness.errors.length > 0) {
    harness.game.destroy();
    throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
  }
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beat = harness.nextBeat()!;
  await harness.display(beat, true);
  await flushMicrotasks();
  const messages = flattenMessages(harness.messages);
  const writeText = messages.find(
    (m) => m?.method === WriteTextMessage.method && (m.params?.instructions?.length ?? 0) > 0,
  );
  harness.game.destroy();
  return { beat, writeText };
}

describe("texteffect instructions on ~~ and :: marks", () => {
  test("letters of ~~ab~~ carry wavy at 0-based positions, spaces count, nested ~~::a::~~ carries both, and no animation_* style prop is written", async () => {
    const { beat } = await runFirstBeat(`${LAYOUT}
scene start
  ~~ab~~ ~~x y~~ ~~::z::~~
end
`);
    const events = beat.text?.["action"] ?? [];
    for (const event of events) {
      const styleKeys = Object.keys(event.style ?? {});
      for (const key of styleKeys) {
        expect(key.startsWith("animation_"), `unexpected style prop ${key}`).toBe(false);
      }
    }

    const byChar = events.filter((e) => e.text !== "\n");
    expect(byChar[0]).toMatchObject({ text: "a", effects: [{ name: "wavy", index: 0 }] });
    expect(byChar[1]).toMatchObject({ text: "b", effects: [{ name: "wavy", index: 1 }] });
    expect(byChar[2]).toMatchObject({ text: " " });
    expect(byChar[2]!.effects).toBeUndefined();

    expect(byChar[3]).toMatchObject({ text: "x", effects: [{ name: "wavy", index: 0 }] });
    expect(byChar[4]).toMatchObject({ text: " ", effects: [{ name: "wavy", index: 1 }] });
    expect(byChar[5]).toMatchObject({ text: "y", effects: [{ name: "wavy", index: 2 }] });

    const nested = byChar.find((e) => e.text === "z");
    expect(nested).toMatchObject({
      text: "z",
      effects: [
        { name: "wavy", index: 0 },
        { name: "shaky", index: 0 },
      ],
    });
  });

  test("author-defined texteffect wavy with a rotate keyframe replaces the built-in wavy for ~~", async () => {
    const { writeText } = await runFirstBeat(`${LAYOUT}
override texteffect.wavy {
  keyframes {
    { rotate = "-12deg" }
    { rotate = "12deg" }
  }
  timing {
    duration = 0.4
    iterations = "infinite"
    stagger_delay = 0.05
  }
}

scene start
  ~~spin~~
end
`);
    expect(writeText).toBeDefined();
    const wavy = writeText.params.textEffects?.wavy;
    expect(wavy).toBeDefined();
    expect(wavy.keyframes).toEqual([{ rotate: -12 }, { rotate: 12 }]);
    expect(wavy.timing.duration).toBe(0.4);
    expect(wavy.timing.stagger_delay).toBe(0.05);
  });
});
