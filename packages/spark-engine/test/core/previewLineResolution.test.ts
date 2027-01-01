import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { createHarness, MAIN_URI } from "../ui/harness/uiTestHarness";

const SOURCE = `scene start
  RAFFLES:
    Wow.

  With an indignant pivot, Raffles glides briskly ahead.

  BUNNY:
    Okay, okay!
end
`;

const lineOf = (needle: string): number => {
  const line = SOURCE.split("\n").findIndex((l) => l.includes(needle));
  if (line < 0) {
    throw new Error(`fixture has no line containing ${JSON.stringify(needle)}`);
  }
  return line;
};

const writtenText = (harness: any): string =>
  harness
    .snapshotFiltered("ui/write-text")
    .map((m: any) =>
      (m?.params?.instructions ?? []).map((i: any) => i.text ?? "").join(""),
    )
    .join(" ");

async function scrubTo(
  line: number,
  source = SOURCE,
): Promise<{ address: ProgramAddress | null; text: string }> {
  const simulator = createHarness(source, 0, { connect: false });
  const simulated: any = simulator.game;
  simulated.setStartFrom({ file: MAIN_URI, line });
  simulated.simulate();
  expect(simulated.simulation).toBe("success");
  const checkpoint = simulated.save();

  const player = createHarness(source, line, { loadCheckpoint: checkpoint });
  await player.ready;
  player.reset();
  const address = await player.preview(line);
  return { address, text: writtenText(player) };
}

describe("preview point resolution (#490)", () => {
  test("an action line after a dialogue block displays its own text", async () => {
    const { text } = await scrubTo(lineOf("indignant"));
    expect(text).toContain("With an indignant pivot, Raffles glides briskly ahead.");
    expect(text).not.toContain("Wow.");
  });

  test("the dialogue line above it still displays the dialogue", async () => {
    const { text } = await scrubTo(lineOf("Wow."));
    expect(text).toContain("Wow.");
    expect(text).toContain("RAFFLES");
    expect(text).not.toContain("indignant");
  });

  test("each content line resolves to a different beat", async () => {
    const dialogue = await scrubTo(lineOf("Wow."));
    const action = await scrubTo(lineOf("indignant"));
    expect(dialogue.address).toBeTruthy();
    expect(action.address).toBeTruthy();
    expect(action.address).not.toBe(dialogue.address);
  });
});

describe("a line whose braces call a closure written in them (I-4284)", () => {
  const CLOSURE = "Closure {(function() return 7 end)()}.";

  test.each([
    ["between two lines", ["First line.", CLOSURE, "Last line."]],
    ["as the first line", [CLOSURE, "Last line."]],
    ["as the last line", ["First line.", CLOSURE]],
  ])("previews its own text %s", async (_, lines) => {
    const source = ["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");
    const { text } = await scrubTo(1 + lines.indexOf(CLOSURE), source);
    expect(text.trim()).toBe("Closure 7.");
  });
});
