import { expect, test } from "vitest";
import { describeRoot, programSession } from "./programHarness";

const script = (speaker: string, option: string) =>
  [
    "scene start",
    `  ${speaker}: First ..`,
    `  .. second .. cycle | ${option} | b .. rest`,
    "end",
    "scene visit",
    "  In visit.",
    "  ->->",
    "end",
    "",
  ].join("\n");

test.each([
  ["the speaker of the line it continues changes", "BUNNY", "ROBIN", "a -> visit ->", "a -> visit ->"],
  ["its option stops returning", "BUNNY", "BUNNY", "a -> visit ->", "a -> visit"],
  ["its option starts returning", "BUNNY", "BUNNY", "a -> visit", "a -> visit ->"],
])("a line that a tunnel returns to is compiled again when %s", (_what, speakerBefore, speaker, optionBefore, option) => {
  const session = programSession(script(speakerBefore, optionBefore));
  const edited = session.edit(
    `${speakerBefore}: First ..\n  .. second .. cycle | ${optionBefore} |`,
    `${speaker}: First ..\n  .. second .. cycle | ${option} |`,
  );
  expect(describeRoot(edited)).toEqual(describeRoot(programSession(script(speaker, option)).root));
});

test("only the speaker's own line is edited and the line after it follows", () => {
  const session = programSession(script("BUNNY", "a -> visit ->"));
  const edited = session.edit("BUNNY", "ROBIN");
  expect(describeRoot(edited)).toEqual(describeRoot(programSession(script("ROBIN", "a -> visit ->")).root));
});
