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

const STORY = (cue: string) => `define ui as config with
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
  [[show illustration picture]] [[animate backdrop with shake]] ${cue}: Hello there. >
end
`;

describe("every directive before a speaker runs when the speaker has a cue (#3144)", () => {
  for (const [cue, variant] of [
    ["ADA", undefined],
    ["ADA [angry]", "angry"],
  ] as const) {
    test(`\`${cue}\` runs both leading directives and keeps its speaker`, async () => {
      const h = createHarness(STORY(cue), 0, {
        reactive: true,
        autoOpenAll: false,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      });
      await h.ready;
      expect(h.errors).toEqual([]);
      h.game.start();
      await flushMicrotasks(20);
      await finishLine(h);
      const image = h.game.module.ui.state.image ?? {};
      expect((image["illustration"] ?? []).some((record: any) => record.assets?.includes("picture"))).toBe(true);
      expect((image["backdrop"] ?? []).filter((record: any) => record.control === "animate")).toHaveLength(1);
      const names = wire(h.messages)
        .filter((message) => message?.method === "ui/write-text" && message.params.target === "character_name")
        .map((message) => message.params.instructions.map((part: { text?: string }) => part.text ?? "").join("").trim());
      expect(names).toContain("ADA");
      const lines = (h.game.module.ui as any)._state.lineText ?? {};
      const variantsOf = (target: string) => (lines[target] ?? []).map((line: any) => line.variant);
      expect(variantsOf("dialogue")).toEqual(variant ? [variant] : []);
      expect(variantsOf("character_name")).toEqual(variant ? [variant] : []);
    });
  }
});
