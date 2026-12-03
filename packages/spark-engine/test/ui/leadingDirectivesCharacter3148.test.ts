import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

async function finishLine(h: Harness) {
  for (let i = 0; i < 80 && !coordinator(h)?._finishedExecution; i++) {
    await flushMicrotasks(20);
    h.game.update({ deltaMS: 100 } as never);
    await flushMicrotasks(20);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
}

const STORY = (line: string) => `define ui as config with
  layouts_initial = { "textbox" }
end

define ada as character with
  name = "ADA"
end

define picture as image with
  src = "https://example.com/picture.png"
end

screen textbox {
  frame {
    illustration { image }
    backdrop { image }
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
  dialogue.angry #clear { text }
}

scene start
  ${line}: Hello there. >
end
`;

async function play(line: string) {
  const h = createHarness(STORY(line), 0, {
    reactive: true,
    autoOpenAll: false,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  const interpreter = (h.game.module as any).interpreter;
  const speakers: unknown[] = [];
  const describeBeat = interpreter.describeBeat.bind(interpreter);
  interpreter.describeBeat = (beat: any, ...rest: unknown[]) => {
    describeBeat(beat, ...rest);
    if (beat.speaker) speakers.push({ ...beat.speaker });
  };
  h.game.start();
  await flushMicrotasks(20);
  await finishLine(h);
  const state = h.game.module.ui.state;
  const names = wire(h.messages)
    .filter((message) => message?.method === "ui/write-text" && message.params.target === "character_name")
    .map((message) => message.params.instructions.map((part: { text?: string }) => part.text ?? "").join("").trim());
  return { image: state.image ?? {}, names, speakers };
}

describe("a line that starts with directives keeps its speaker's character (#3148)", () => {
  for (const cue of ["ADA", "ADA [angry]", "ADA (V.O.)", "??? as ada"]) {
    test(`\`[[show illustration picture]] [[animate backdrop with shake]] ${cue}\` runs both directives and speaks as ada`, async () => {
      const { image, names, speakers } = await play(
        `[[show illustration picture]] [[animate backdrop with shake]] ${cue}`,
      );
      expect((image["illustration"] ?? []).some((record) => record.assets?.includes("picture"))).toBe(true);
      expect((image["backdrop"] ?? []).filter((record) => record.control === "animate")).toHaveLength(1);
      expect(speakers).not.toEqual([]);
      for (const speaker of speakers) {
        expect(speaker).toMatchObject({ character: "ada" });
      }
      expect(names).toContain(cue.startsWith("???") ? "???" : "ADA");
    });
  }
});
