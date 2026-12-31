import { describe, expect, test } from "vitest";
import { faultsIn, generatedNamesIn, SCRIPT_URI, ScriptSweeper, type Diagnostics, type ScriptReports } from "./diagnosticFaults";
import { SWEEP_SHARD_COUNT, shardScripts, sweepFileIndices } from "./sweepShards";
import { coded, reportText } from "../reportText";
import { duplicateIdentifierMessage } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/DuplicateIdentifier";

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
    ["the local that holds `...`", [1, 2, 1, 7], "Not found: `__varargs$`", "generated name __varargs$: 1:2-1:7 Not found: `__varargs$`"],
    ["a type the checker had not solved", [1, 2, 1, 7], "*blocked-1* *blocked-tp-2* *pending-expansion-3*", "generated name *blocked-1*, *blocked-tp-2*, *pending-expansion-3*: 1:2-1:7 *blocked-1* *blocked-tp-2* *pending-expansion-3*"],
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
    expect(generatedNamesIn("No image: `__proto__`", "  [[show portrait __proto__]]\n")).toEqual([]);
    expect(generatedNamesIn("No image: `__proto__`", SCRIPT)).toEqual(["__proto__"]);
    expect(generatedNamesIn("write it as `#__enabled`", SCRIPT)).toEqual([]);
  });
});

const written = ({ diagnostics }: ScriptReports): string[] =>
  (diagnostics[SCRIPT_URI] ?? []).map(({ code, data, range: { start, end }, message }) => {
    const text = reportText({ code, message, data });
    return `${start.line}:${start.character}-${end.line}:${end.character} ${text}`;
  });

describe.each([
  ["unseeded", false],
  ["seeded", true],
])("an %s compile of a script that can hold each fault", (_mode, seeded) => {
  test.each([
    [
      "no scene named start, under blank lines",
      lines("", "", "store a = 1"),
      [`2:0-2:11 ${coded("no-start-scene")}`],
    ],
    [
      "a label repeated in a choice",
      lines("scene start", "  label extra", "  choose", "    * [Pick]", "      label extra", "      Picked.", "  end", "end"),
      ["4:12-4:17 A label with the same label name `extra` already exists on line 2 of 'main'"],
    ],
    [
      "a define repeated in its type",
      lines("define character.thing {", "}", "define character.thing {", "}", "scene start", "  Hi.", "end"),
      [`2:7-2:22 ${coded("redefinition", { definition: "character `thing`", line: 1, form: "override character.thing { … }" })}`],
    ],
    [
      "a scene that holds a loop, repeated",
      lines("scene start", "  for i = 1, 2 do", "    x", "  end", "end", "scene start", "  y", "end"),
      [`5:6-5:11 ${duplicateIdentifierMessage("start", "scene", "line 1 of 'main'")}`],
    ],
    [
      "`...` read where nothing passes it",
      lines("scene start", "  & print(...)", "end"),
      ["1:10-1:13 Cannot use '...' outside of a vararg function"],
    ],
  ])("%s", async (_name, script, expected) => {
    const reports = await new ScriptSweeper(seeded).reports(script);
    expect(faultsIn(script, reports)).toEqual([]);
    expect(written(reports)).toEqual(expected);
  });

  const HANG_GUARD_MS = 600_000;
  const STRICT = ["---", "typecheck: strict", "---"];
  const inScene = (body: string[]) => lines(...STRICT, "scene start", ...body, "end");
  const inFunction = (body: string[]) => lines(...STRICT, "function _f()", ...body, "end", "scene start", "end");
  const ITER = ["  local t = setmetatable({}, { __iter = function(o) end })", "  for k: number, v: string in t do", "  end"];
  const ITER_UNDER_ANOTHER = ["  local _n: number = 'x'", ...ITER];
  const ITER_WARNING = "__iter must return at least one value";
  const OTHER_WARNING = "4:21-4:24 Expected this to be 'number', but got 'string'";

  test.each([
    ["in a scene", inScene(ITER), [`5:30-5:31 ${ITER_WARNING}`]],
    ["in a function", inFunction(ITER), [`5:30-5:31 ${ITER_WARNING}`]],
    ["in a scene, under an unrelated warning", inScene(ITER_UNDER_ANOTHER), [OTHER_WARNING, `6:30-6:31 ${ITER_WARNING}`]],
    ["in a function, under an unrelated warning", inFunction(ITER_UNDER_ANOTHER), [OTHER_WARNING, `6:30-6:31 ${ITER_WARNING}`]],
  ])(
    "an inference that stops with every type it shows finished adds no warning to the one that names its cause, %s (I-4177)",
    async (_name, script, expected) => {
      const reports = await new ScriptSweeper(seeded).reports(script);
      expect(faultsIn(script, reports)).toEqual([]);
      expect(written(reports)).toEqual(expected);
    },
    HANG_GUARD_MS,
  );

  const loops = (mark: string) => ["  local t = { 1 }", ...Array.from({ length: 500 }, () => `  ${mark}for k, v in pairs(t) do end`)];

  test.each([
    ["in a scene", inScene(loops("& ")), "5:11-5:12", "504:16-504:24"],
    ["in a function", inFunction(loops("")), "5:14-5:22", "504:14-504:22"],
  ])(
    "an inference that stops at its size limit warns where it stopped and shows no unfinished type, %s (I-4177)",
    async (_name, script, at, last) => {
      const reports = await new ScriptSweeper(seeded).reports(script);
      expect(faultsIn(script, reports)).toEqual([]);
      expect(written(reports)).toEqual([
        `${at} Type inference failed to complete, you may see some confusing types and type errors.`,
        `${last} Code is too complex to typecheck! Consider simplifying the code around this area`,
      ]);
    },
    HANG_GUARD_MS,
  );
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
