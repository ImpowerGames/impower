import { describe, expect, test } from "vitest";
import { faultsIn, generatedNamesIn, SCRIPT_URI, ScriptSweeper, type Diagnostics } from "./diagnosticFaults";
import { SWEEP_SHARD_COUNT, shardScripts, sweepFileIndices } from "./sweepShards";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const SCRIPT = lines("scene start", "  Hello.", "end");

const report = (at: [number, number, number, number], message: string, uri = SCRIPT_URI): Diagnostics => ({
  [uri]: [
    {
      range: { start: { line: at[0], character: at[1] }, end: { line: at[2], character: at[3] } },
      message: { kind: "markdown", value: message },
    },
  ],
});

const faults = (diagnostics: Diagnostics, script = SCRIPT) => faultsIn(script, { diagnostics, hidden: [] });

describe("the sweep finds each fault", () => {
  test.each([
    ["the empty range at the start of a script with text", [0, 0, 0, 0], "Bad.", "no position: 0:0-0:0 Bad."],
    ["a negative line", [-1, 0, 1, 2], "Bad.", "negative position: -1:0-1:2 Bad."],
    ["a negative character", [1, -1, 1, 2], "Bad.", "negative position: 1:-1-1:2 Bad."],
    ["a define's scoped key", [1, 2, 1, 7], "Duplicate `$character_thing`.", "generated name $character_thing: 1:2-1:7 Duplicate `$character_thing`."],
    ["a synthesized flow", [1, 2, 1, 7], "target not found: `-> __synth$f$4`", "generated name __synth$f$4: 1:2-1:7 target not found: `-> __synth$f$4`"],
    ["the local that holds `...`", [1, 2, 1, 7], "Cannot find `__varargs$`", "generated name __varargs$: 1:2-1:7 Cannot find `__varargs$`"],
    ["a type the checker had not solved", [1, 2, 1, 7], "given a *blocked-110*", "generated name *blocked-110*: 1:2-1:7 given a *blocked-110*"],
  ] as [string, [number, number, number, number], string, string][])("%s", (_name, at, message, fault) => {
    expect(faults(report(at, message))).toEqual([fault]);
  });

  test("a diagnostic the compiler drops because its range is no place in the script", () => {
    expect(faultsIn(SCRIPT, { diagnostics: {}, hidden: ["Bad."] })).toEqual(["dropped for its range: Bad."]);
  });

  test("an empty range at the start of a file that is not the script", () => {
    expect(faults(report([0, 0, 0, 0], "Bad.", "file:///builtins.sd"))).toEqual([
      "no position: file:///builtins.sd 0:0-0:0 Bad.",
    ]);
  });
});

describe("the sweep passes", () => {
  test("a range in the script that starts at its first character", () => {
    expect(faults(report([0, 0, 0, 5], "Bad."))).toEqual([]);
  });

  test("the empty range at the start of a script with no text", () => {
    expect(faults(report([0, 0, 0, 0], "Bad."), "\n  \n")).toEqual([]);
  });

  test("a name the script wrote, and the syntax of a custom prop", () => {
    expect(generatedNamesIn("Cannot find image named `__proto__`", "  [[show portrait __proto__]]\n")).toEqual([]);
    expect(generatedNamesIn("Cannot find image named `__proto__`", SCRIPT)).toEqual(["__proto__"]);
    expect(generatedNamesIn("write it as `#__enabled`", SCRIPT)).toEqual([]);
  });
});

describe("a compile of a script that once had each fault", () => {
  const PLACED: [string, string, string[]][] = [
    [
      "no scene named start, under blank lines",
      "\n\nfunction ring()\nend\n",
      ["2:0-2:15 no scene named start; the story starts in a scene named start"],
    ],
    [
      "an inference that stops before it completes",
      lines("store x = -2", "scene start", "  & x = 1 + math.abs(x) + nothing", "end"),
      [],
    ],
    [
      "a label repeated in a choice",
      lines("scene start", "  label extra", "  choose", "    * [Pick]", "      label extra", "      Picked.", "  end", "end"),
      [],
    ],
    [
      "a define repeated in its type",
      lines("define character.thing {", "}", "define character.thing {", "}", "scene start", "  Hi.", "end"),
      [],
    ],
    [
      "a scene that holds a loop, repeated",
      lines("scene start", "  for i = 1, 2 do", "    x", "  end", "end", "scene start", "  y", "end"),
      [],
    ],
    [
      "`...` where nothing passes it",
      lines("store s = ...", "scene start", "  Hi.", "end"),
      [],
    ],
  ];

  test.each(PLACED)("%s", (_name, script, expected) => {
    for (const seeded of [false, true]) {
      const reports = new ScriptSweeper(seeded).reports(script);
      const found = (reports.diagnostics[SCRIPT_URI] ?? []).map(({ range: { start, end }, message }) =>
        `${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`,
      );
      expect(faultsIn(script, reports)).toEqual([]);
      expect(found).toEqual(expect.arrayContaining(expected));
      expect(found.length).toBeGreaterThan(0);
    }
  });
});

describe("the sweep's shards", () => {
  test("one sweep file exists for each shard", () => {
    expect(sweepFileIndices()).toEqual(Array.from({ length: SWEEP_SHARD_COUNT }, (_, index) => index + 1));
  });

  test("every script is swept by exactly one shard", () => {
    const scripts = Array.from({ length: 50 }, (_, at) => ({ path: `${at}.sd`, text: `${at}` }));
    const swept = sweepFileIndices().flatMap((index) => shardScripts(scripts, index));
    expect(swept.map(({ path }) => path).sort()).toEqual(scripts.map(({ path }) => path).sort());
  });
});
