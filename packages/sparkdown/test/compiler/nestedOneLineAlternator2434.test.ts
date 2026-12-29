import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { getParser } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences, vscodeScopeStacksPerChar } from "./scopeEquality";

const ONE_LINE_BLOCKS = new Set(["LuauSparkdownSingleLineSequentialAlternatorBlock", "LuauSparkdownSingleLineConditionalAlternatorBlock"]);

const looped = (line: string) => ["scene start", "  for i = 1, 4 do", `    ${line}`, "  end", "  After.", "end", ""].join("\n");

const loopedCycle = (...arms: string[]) => looped(["cycle", ...arms.map((arm) => `  | ${arm}`), "end"].join("\n    "));

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, warnings: ctx.warningMessages, out: ctx.story.ContinueMaximally() };
};

const nestedInArms = (text: string): string[] => {
  const found: string[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: (ref) => {
        const outer = ref.node.parent?.parent;
        if (ONE_LINE_BLOCKS.has(ref.name) && outer && ONE_LINE_BLOCKS.has(outer.name)) found.push(text.slice(ref.from, ref.to).trim());
      },
    });
  return found;
};

const TICKET = "scene start\n  Before.\n  queue | queue | In A. | In B. end | Out. end queue | Three. | Four. end\n  After.\nend\n";

describe("a one-line alternator block inside an arm of another one-line block", () => {
  test.each([
    ["the ticket's line", TICKET, ["queue | In A. | In B. end"]],
    ["a sequential block in the first arm", looped("queue | cycle | In A. | In B. end | Out. end"), ["cycle | In A. | In B. end"]],
    ["a sequential block in the last arm", looped("cycle | One. | queue | In A. | In B. end end"), ["queue | In A. | In B. end"]],
    ["a conditional block in an arm", looped("cycle | match(1) | 1 => Small. | other => Big. end | Two. end"), ["match(1) | 1 => Small. | other => Big. end"]],
    [
      "blocks nested two deep",
      looped("cycle | cycle | cycle | D1. | D2. end | I2. end | O2. end"),
      ["cycle | cycle | D1. | D2. end | I2. end", "cycle | D1. | D2. end"],
    ],
  ])("the grammar reads %s as a block in the outer arm", (_, text, blocks) => {
    expect(nestedInArms(text)).toEqual(blocks);
  });

  test("the editor and the tree give the nested line the same scopes, with the inner keyword a keyword", async () => {
    const result = await compareEnginesFull(TICKET);
    expect(result.divergences, formatDivergences(TICKET, result.divergences)).toEqual([]);
    const scopes = await vscodeScopeStacksPerChar(TICKET);
    const inner = TICKET.indexOf("| queue") + 2;
    expect(scopes[inner]!.some((scope) => scope.startsWith("keyword.control"))).toBe(true);
  });

  test("a backslash keeps a keyword in an arm a word", (context) => {
    expect(nestedInArms(looped("cycle | \\queue | shuffle end"))).toEqual([]);
    expect(play(loopedCycle("\\queue", "Walk."), context)).toEqual({ errors: [], warnings: [], out: "queue\nWalk.\nqueue\nWalk.\nAfter.\n" });
  });

  test("a keyword later in an arm's words stays a word", (context) => {
    expect(nestedInArms(looped("cycle | Ride the cycle | Walk the chain end"))).toEqual([]);
    expect(play(loopedCycle("Ride the cycle", "Walk the chain"), context)).toEqual({ errors: [], warnings: [], out: "Ride the cycle\nWalk the chain\nRide the cycle\nWalk the chain\nAfter.\n" });
  });
});
