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

const STORY = (line: string) => `override config.ui {
  layouts_initial = { }
}

define character.ada {
  name = "ADA"
}

define image.picture {
  src = "https://example.com/picture.png"
}

replace layout textbox {
  frame {
    illustration { image }
    backdrop { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
  content.angry #clear { text }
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
  h.game.start();
  await flushMicrotasks(20);
  await finishLine(h);
  const state = h.game.module.ui.state;
  const names = wire(h.messages)
    .filter((message) => message?.method === "ui/write-text" && message.params.target === "speakername")
    .map((message) => message.params.instructions.map((part: { text?: string }) => part.text ?? "").join("").trim());
  const variantsOf = (target: string) => (state.lineText?.[target] ?? []).map((line) => line.variant);
  const speakersOf = (target: string) => (state.lineText?.[target] ?? []).map((line) => line.speaker);
  return { image: state.image ?? {}, names, variantsOf, speakersOf };
}

describe("every directive before a speaker runs when the speaker has a cue (#3144)", () => {
  for (const [cue, variant, name] of [
    ["ADA", undefined, "ADA"],
    ["ADA [angry]", "angry", "ADA"],
    ["ADA (V.O.)", undefined, "ADA"],
    ["??? as ada", undefined, "???"],
  ] as const) {
    test(`\`${cue}\` runs both leading directives and keeps its speaker`, async () => {
      const { image, names, variantsOf, speakersOf } = await play(
        `[[show illustration picture]] [[animate backdrop with shake]] ${cue}`,
      );
      expect((image["illustration"] ?? []).some((record) => record.assets?.includes("picture"))).toBe(true);
      expect((image["backdrop"] ?? []).filter((record) => record.control === "animate")).toHaveLength(1);
      expect(names).toContain(name);
      expect(speakersOf("dialogue")).toEqual(["ada"]);
      expect(variantsOf("dialogue")).toEqual([variant]);
      expect(variantsOf("speakername")).toEqual([variant]);
    });
  }

  for (const [first, second, last] of [
    ["[[show illustration picture]]", "[[hide illustration]]", "hide"],
    ["[[hide illustration]]", "[[show illustration picture]]", "show"],
  ] as const) {
    test(`\`${first} ${second} ADA [angry]\` runs its directives in written order`, async () => {
      const { image, variantsOf } = await play(`${first} ${second} ADA [angry]`);
      expect((image["illustration"] ?? []).at(-1)?.control).toBe(last);
      expect(variantsOf("dialogue")).toEqual(["angry"]);
    });
  }
});

describe("a line or paragraph separator between a speaker's directives keeps both directives and the name (I-3159)", () => {
  for (const [label, separator] of [
    ["line", String.fromCharCode(0x2028)],
    ["paragraph", String.fromCharCode(0x2029)],
  ] as const) {
    for (const [cue, variant] of [
      ["ADA", undefined],
      ["ADA [angry]", "angry"],
    ] as const) {
      test(`a ${label} separator before \`${cue}\``, async () => {
        const { image, names, variantsOf, speakersOf } = await play(
          `[[show illustration picture]]${separator}[[animate backdrop with shake]] ${cue}`,
        );
        expect((image["illustration"] ?? []).some((record) => record.assets?.includes("picture"))).toBe(true);
        expect((image["backdrop"] ?? []).filter((record) => record.control === "animate")).toHaveLength(1);
        expect(names).toContain("ADA");
        expect(speakersOf("dialogue")).toEqual(["ada"]);
        expect(variantsOf("dialogue")).toEqual([variant]);
      });
    }
  }
});
