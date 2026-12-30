import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { programListing } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const scene = (body: readonly string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end"];

describe("a local of a story alternator's arm, below the alternator (I-4242)", () => {
  test("is an unknown name to the editor's check, as an `if`'s is below the `if`", async () => {
    const unknown = async (...body: string[]) => {
      const { compiler } = programCompiler({ [MAIN_URI]: textOf(scene([...body, "& local below = a", "After {a} {below}."])) });
      const { program } = await compileTyped(compiler, MAIN_URI);
      return (program.diagnostics?.[MAIN_URI] ?? [])
        .map((d) => `${d.range.start.line - body.length}:${d.range.start.character} ${reportText(d)}`)
        .filter((line) => /unresolved-variable|Unknown/.test(line));
    };
    const belowIf = await unknown("if true then", "  & local a = 1", "  Shown {a}.", "end");
    expect(belowIf).toEqual(["1:18", "2:9"].map((place) => `${place} ${coded("unresolved-variable", { name: "a" })}`));
    expect(await unknown("cycle", "| local a = 1", "  Shown {a}.", "| Other.", "end")).toEqual(belowIf);
    expect(await unknown("match 1", "| 1 =>", "  & local a = 1", "  Shown {a}.", "| other => Other.", "end")).toEqual(belowIf);
  });
});

describe("an edit in a story alternator's arm (I-4242)", () => {
  const BODY = textOf([
    "store a = 5",
    ...scene([
      "match 1",
      "| 1 =>",
      "  & local kept = 1",
      "  Shown {kept}.",
      "| other =>",
      "  choose",
      "    + One",
      "      & local a = 1",
      "      Picked {a}.",
      "    + Two",
      "  end",
      "  In {a}.",
      "end",
      "& local f = function() return a end",
      "After {a} {f()}.",
    ]),
  ]);

  const EDITS: [name: string, before: string, after: string][] = [
    ["removes a local a choice in the arm declares", "& local a = 1", "& a = 1"],
    ["removes the arm's own local", "& local kept = 1", "& kept = 1"],
    ["renames the arm's local to the name read below", "& local kept = 1", "& local a = 1"],
    ["adds a local to an arm that has one", "Shown {kept}.", "& local a = 2"],
    ["changes a line of the arm", "Shown {kept}.", "Seen {kept}."],
    [
      "moves the arm's local to the next arm",
      "    & local kept = 1\n    Shown {kept}.\n  | other =>\n",
      "    Shown.\n  | other =>\n    & local kept = 1\n",
    ],
  ];

  test.each(EDITS)("%s: the incremental compile agrees with a cold one, and so does taking it back", (_name, before, after) => {
    const session = programSession(BODY);
    const agrees = () => {
      const cold = compileScript(session.text).program;
      expect(programListing(session.program.chunks!)).toEqual(programListing(cold.chunks!));
      expect(session.program.diagnostics).toEqual(cold.diagnostics);
    };
    session.edit(before, after);
    agrees();
    const at = session.text.indexOf(after);
    expect(BODY.indexOf(before)).toBe(at);
    session.edit(after, before);
    agrees();
    expect(session.text).toBe(BODY);
  });
});

describe("a call of a name nothing declares, on a code line in a story alternator's arm that declares a local (I-4242)", () => {
  const CALLS = ["& nowhere()", "if nowhere() then", "  & nowhere()", "  In {nowhere()}.", "end"];
  const inArm = ["match 1", "| 1 =>", "  & local kept = 1", ...CALLS.map((line) => `  ${line}`), "  Shown {kept}.", "| other => Other.", "end"];
  const textWith = (body: string[]) => textOf([...scene(["First.", ...body, "Last."]), "function other()", "  return 1", "end"]);
  const IN_ARM = textWith(inArm);
  const IN_SCENE = textWith(["& local kept = 1", ...CALLS, "Shown {kept}."]);
  const NO_LOCAL = textWith(inArm.map((line) => line.replace("local kept", "kept")));

  type Program = ReturnType<typeof compileScript>["program"];

  const missing = (program: Program, text: string) =>
    (program.diagnostics?.[MAIN_URI] ?? [])
      .filter(({ code }) => code === "unresolved-variable")
      .sort((a, b) => a.range.start.line - b.range.start.line)
      .map(({ range }) => text.split("\n")[range.start.line]!.trim());

  const sessionOf = (first: string) => {
    const session = programSession(first);
    const read = () => {
      const cold = compileScript(session.text).program;
      expect(session.program.diagnostics).toEqual(cold.diagnostics);
      expect(programListing(session.program.chunks!)).toEqual(programListing(cold.chunks!));
      return missing(session.program, session.text);
    };
    return { session, read };
  };

  const IN_ARM_REPORTS = ["& nowhere()", "if nowhere() then", "& nowhere()", "In {nowhere()}."];

  test.each<[string, string, string, string, string[]]>([
    ["a line is added above the alternator", IN_ARM, "First.", "First.\n  Second.", IN_ARM_REPORTS],
    ["a line of the arm changes", IN_ARM, "Shown {kept}.", "Seen {kept}.", IN_ARM_REPORTS],
    ["a line of the arm's `if` changes", IN_ARM, "In {nowhere()}.", "Within {nowhere()}.", [...IN_ARM_REPORTS.slice(0, 3), "Within {nowhere()}."]],
    ["the arm loses its local", IN_ARM, "& local kept", "& kept", IN_ARM_REPORTS],
    ["the arm gains its local", NO_LOCAL, "& kept", "& local kept", IN_ARM_REPORTS],
    ["the name is declared", IN_ARM, "function other", "function nowhere", []],
    ["the statements move from the arm to the scene", IN_ARM, IN_ARM, IN_SCENE, ["In {nowhere()}."]],
    ["the statements move from the scene to the arm", IN_SCENE, IN_SCENE, IN_ARM, IN_ARM_REPORTS],
  ])("is reported as a cold compile reports it after %s, and after it is taken back", (_name, first, before, after, expected) => {
    const { session, read } = sessionOf(first);
    const reported = read();
    session.edit(before, after);
    expect(read()).toEqual(expected);
    session.edit(after, before);
    expect(read()).toEqual(reported);
    expect(session.text).toBe(first);
  });

  test("is reported as a cold compile reports it while an alternator is written around the scene's lines, line by line", () => {
    const { session, read } = sessionOf(IN_SCENE);
    expect(read()).toEqual(["In {nowhere()}."]);
    const steps: [before: string, after: string][] = [
      ["  Last.\n", "  end\n  Last.\n"],
      ["  First.\n", "  First.\n  match 1\n"],
      ["  match 1\n", "  match 1\n  | 1 =>\n"],
    ];
    for (const [before, after] of steps) {
      session.edit(before, after);
      const cold = compileScript(session.text).program;
      expect(session.program.diagnostics).toEqual(cold.diagnostics);
    }
    expect(read()).toEqual(IN_ARM_REPORTS);
    for (const [before, after] of steps.reverse()) session.edit(after, before);
    expect(read()).toEqual(["In {nowhere()}."]);
    expect(session.text).toBe(IN_SCENE);
  });
});

describe("a local of a function in a story alternator's arm is linted once, as in an `if` (I-4242)", () => {
  const HEADS = [["if true then", ""], ["queue", "|"], ["cycle", "|"], ["chain", "|"], ["shuffle", "|"], ["match 1", "| 1 =>"], ["plural 1", "| one =>"]] as const;
  test.each([
    ["never used", ["local spare = 1", "return x"], ["5:12-17 LocalUnused"]],
    ["that shadows one of the function", ["local y = 1", "do", "  local y = 2", "  print(y)", "end", "return y"], ["7:14-15 LocalShadow"]],
    ["that shadows the arm's", ["local own = 2", "return own"], []],
  ])("%s", (_, body, expected) => {
    for (const [head, bar] of HEADS) {
      const lines = ["& local own = 1", "& local g = function(x)", ...body.map((line) => `  ${line}`), "end", "Shown {g(1)}."];
      const lints = diagnoseDetailed(textOf(scene([head, bar, ...lines.map((line) => `  ${line}`), "end", "After."])));
      expect(lints.map(({ range, code }) => `${range!.start.line}:${range!.start.character}-${range!.end.character} ${code}`), head).toEqual(expected);
    }
  });
});
