import { describe, expect, test } from "vitest";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { programListing } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";

const scene = (body: readonly string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end"];

describe("a local of a story alternator's arm, below the alternator (I-4242)", () => {
  test("is an unknown name to the editor's check, as an `if`'s is below the `if`", async () => {
    const unknown = async (...body: string[]) => {
      const { compiler } = programCompiler({ [MAIN_URI]: textOf(scene([...body, "& local below = a", "After {a} {below}."])) });
      const { program } = await compileTyped(compiler, MAIN_URI);
      return (program.diagnostics?.[MAIN_URI] ?? [])
        .map(({ range, message }) => `${range.start.line - body.length}:${range.start.character} ${typeof message === "string" ? message : message.value}`)
        .filter((line) => /named|Unknown/.test(line));
    };
    const belowIf = await unknown("if true then", "  & local a = 1", "  Shown {a}.", "end");
    expect(belowIf).toEqual(["1:18 Unknown global 'a'; consider assigning to it first"]);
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
