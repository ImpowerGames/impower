import { describe, expect, it } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, describeRoot, errorsOf, programSession, storyBeats } from "./programHarness";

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
  expect(errorsOf(s.program)).toEqual(errorsOf(program));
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

describe("an edit of what a constant's library name means", () => {
  const edited = (from: string, steps: [string, string[], string[]][]) => {
    const lines = (top: string) => `${top}\nconst half = -math.pi\nscene start\n  Got {half} {math.pi}.\nend\n`;
    const s = programSession(lines(from));
    let previous = from;
    for (const [top, beats, errors] of steps) {
      s.edit(previous, top);
      previous = top;
      sameAsCold(s);
      expect(shown(s)).toEqual(beats);
      expect(errorsOf(s.program).map(([, message]) => message)).toEqual(errors);
    }
  };
  const LIBRARY = [`Got ${-Math.PI} ${Math.PI}.`];
  const STORE_READ = ["A const must be initialized to a constant expression; `math.pi` is not a const."];

  it("follows a constant that takes the name, and one that gives it back", () => {
    edited("const other = { pi = 3 }", [
      ["const math = { pi = 3 }", ["Got -3 3."], []],
      ["const math = { pi = 4 }", ["Got -4 4."], []],
      ["const other = { pi = 4 }", LIBRARY, []],
    ]);
  });

  it("reports a constant's read of a store that takes the name, and clears it", () => {
    edited("store other = { pi = 3 }", [
      ["store math = { pi = 3 }", [`Got ${-Math.PI} 3.`], STORE_READ],
      ["const math = { pi = 3 }", ["Got -3 3."], []],
      ["store math = { pi = 3 }", [`Got ${-Math.PI} 3.`], STORE_READ],
      ["store other = { pi = 3 }", LIBRARY, []],
    ]);
  });

  it.each(["const math = { pi = a }\nconst a = math.pi", "const a = math.pi\nconst math = { pi = a }"])(
    "reports constants that read each other through the name: %s",
    (constants) => {
      const { program } = compileScript(`${constants}\nscene start\n  Got {a}.\nend\n`);
      expect(errorsOf(program).map(([, message]) => message)).toContainEqual(
        expect.stringContaining("Circular constant definition"),
      );
    },
  );

  it("compiles a read as a cold compile does when a local takes the name, and when an assignment becomes a local's", () => {
    const s = programSession(
      "function f()\n  local other = { pi = 3 }\n  math = { pi = 4 }\n  return math.pi\nend\nscene start\n  Got {f()} {math.pi}.\nend\n",
    );
    expect(shown(s)).toEqual(["Got 4 4."]);
    s.edit("local other", "local math");
    sameAsCold(s);
    expect(shown(s)).toEqual([`Got 4 ${Math.PI}.`]);
    s.edit("local math", "local other");
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 4 4."]);
  });
});

describe("a constant's compiled read", () => {
  const compiled = (write: string) => JSON.stringify(describeRoot(compileScript(script(write)).program.chunks!));

  it("names the library only in a script that writes the library's name", () => {
    expect(compiled(NOTHING)).not.toContain("math.pi");
    expect(compiled("math = { pi = 3 }")).toContain("math.pi");
  });
});
