import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFINITIONS = `define ada as character with
  name = "ADA"
end

define picture as image with
  src = "https://example.com/picture.png"
end

layout main {
  illustration { image }
  character_name #clear { text }
  dialogue #clear { text }
}`;

const readText = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("").trim();

const effects = (beat: Instructions | undefined) => [
  (beat?.image?.["illustration"] ?? []).flatMap((entry) => entry.assets ?? []),
  (beat?.audio?.["music"] ?? []).map((entry) => entry.control),
];

async function play(body: string, count: number) {
  const harness = createHarness(`${DEFINITIONS}\n\nscene start\n${body}\nend\n`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return Array.from({ length: count }, () => harness.nextBeat());
}

describe("each line's leading cue directives run on the beat that line owns (#3179)", () => {
  test("a joined explicit cue runs the second line's directives", async () => {
    const [beat] = await play(`  ADA: First ..\n  [[show illustration picture]] ADA: .. again. >`, 1);
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(beat?.speaker?.character).toBe("ada");
    expect(effects(beat)).toEqual([["picture"], []]);
  });

  test("a joined explicit cue runs the directives of both lines once each", async () => {
    const [beat] = await play(
      `  ((stop music)) ADA: First ..\n  [[show illustration picture]] ADA: .. again. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(effects(beat)).toEqual([["picture"], ["stop"]]);
  });

  test("a cue whose body has no text runs its directives beside the body's", async () => {
    const [beat] = await play(`  [[show illustration picture]] ADA: ((stop music))`, 1);
    expect(effects(beat)).toEqual([["picture"], ["stop"]]);
  });

  test("a line after an action carry runs its own cue's directives", async () => {
    const beats = await play(`  Hold on .. >\n  [[show illustration picture]] ADA: .. tight.`, 2);
    expect(beats.map(effects)).toEqual([[[], []], [["picture"], []]]);
  });
});
