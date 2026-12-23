import { describe, expect, it } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, describeRoot, programSession, storyBeats } from "./programHarness";

const script = (write: string) =>
  [
    "function change()",
    `  ${write}`,
    "end",
    "function kind() return type(1) end",
    "function area() return math.pi end",
    "function opposite() return -math.pi end",
    "scene start",
    "  & change()",
    "  Got {kind()} {area()} {opposite()}.",
    "end",
    "",
  ].join("\n");

const NOTHING = "local unused = 0";
const BUILTIN = `Got number ${Math.PI} ${-Math.PI}.`;

type Session = ReturnType<typeof programSession>;

const shown = (s: Session): string[] => {
  const { beats, errors } = storyBeats(new ProgramStory(s.program.chunks!));
  return [...beats.map((beat) => beat.text.trim()), ...errors];
};

const sameAsCold = (s: Session) => {
  const { program } = compileScript(s.text);
  expect(describeRoot(s.program.chunks!)).toEqual(describeRoot(program.chunks!));
};

describe("an edit of the only write to a builtin's name", () => {
  it.each([
    ["an assignment of a function", "type = function() return 'new' end", `Got new ${Math.PI} ${-Math.PI}.`],
    ["a store of a function in the globals table", "_G.type = function() return 'new' end", `Got new ${Math.PI} ${-Math.PI}.`],
    ["an assignment of a library", "math = { pi = 3 }", "Got number 3 -3."],
    ["a store of a library in the globals table", "_G.math = { pi = 3 }", "Got number 3 -3."],
  ])("compiles the reads of the name as a cold compile does: %s", (_, write, result) => {
    const s = programSession(script(NOTHING));
    expect(shown(s)).toEqual([BUILTIN]);
    s.edit(NOTHING, write);
    sameAsCold(s);
    expect(shown(s)).toEqual([result]);
    s.edit(write, NOTHING);
    sameAsCold(s);
    expect(shown(s)).toEqual([BUILTIN]);
  });

  it("compiles a constant's reads as a cold compile does when a declaration takes the library's name", () => {
    const s = programSession(`store other = { pi = 3 }\n${script(NOTHING)}`);
    s.edit("store other", "store math");
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got number 3 -3."]);
    s.edit("store math", "store other");
    sameAsCold(s);
    expect(shown(s)).toEqual([BUILTIN]);
  });
});

describe("a constant's compiled read", () => {
  const compiled = (write: string) => JSON.stringify(describeRoot(compileScript(script(write)).program.chunks!));

  it("names the library only in a script that writes the library's name", () => {
    expect(compiled(NOTHING)).not.toContain("math.pi");
    expect(compiled("math = { pi = 3 }")).toContain("math.pi");
  });
});
