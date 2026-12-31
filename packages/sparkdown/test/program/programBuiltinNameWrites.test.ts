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
    [
      "a store of a function through another name of the globals table",
      "local G = _G; G.type = function() return 'new' end",
      `Got new ${Math.PI} ${-Math.PI}.`,
    ],
    [
      "a store of a library through another name of the globals table",
      "local G = _G; G.math = { pi = 3 }",
      "Got number 3 -3.",
    ],
    [
      "a store of a function under a replaced `_VERSION`",
      "_VERSION = 'type'; _G[_VERSION] = function() return 'new' end",
      `Got new ${Math.PI} ${-Math.PI}.`,
    ],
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
      ["store math = { pi = 3 }", ["Got nil 3."], STORE_READ],
      ["const math = { pi = 3 }", ["Got -3 3."], []],
      ["store math = { pi = 3 }", ["Got nil 3."], STORE_READ],
      ["store other = { pi = 3 }", LIBRARY, []],
    ]);
  });

  it("reports a constant that reads an invalid one through the name, and clears it", () => {
    edited("const math = { pi = 3 }", [
      [
        "store s = 1\nconst math = { pi = s }",
        [`Got nil ${Math.PI}.`],
        [
          "A const must be initialized to a constant expression; `s` is not a const.",
          "A const must be initialized to a constant expression; `math` is not a valid const.",
        ],
      ],
      ["const math = { pi = 3 }", ["Got -3 3."], []],
    ]);
  });

  it("follows the name in a constant that calls the library's function", () => {
    const lines = (top: string) =>
      `${top}\nconst whole = math.floor(1.5)\nscene start\n  Got {whole}.\nend\n`;
    const NOT_CONST = "A const must be initialized to a constant expression; `math.floor` is not a const.";
    let previous = "const other = 1";
    const s = programSession(lines(previous));
    expect(shown(s)).toEqual(["Got 1."]);
    const steps: [string, string, string[]][] = [
      ["const math = { floor = function() return 99 end }", "Got 99.", []],
      ["store math = { floor = function() return 99 end }", "Got nil.", [NOT_CONST]],
      ["function math() return 1 end", "Got nil.", [NOT_CONST]],
      [
        "const math = { floor = missing }",
        "Got nil.",
        [
          "A const must be initialized to a constant expression; `missing` is not a const.",
          "A const must be initialized to a constant expression; `math` is not a valid const.",
        ],
      ],
      ["const other = 1", "Got 1.", []],
    ];
    for (const [top, line, errors] of steps) {
      s.edit(previous, top);
      previous = top;
      sameAsCold(s);
      expect(shown(s)).toEqual([line]);
      expect(errorsOf(s.program).map(([, message]) => message)).toEqual(errors);
    }
  });

  it("reports a constant that reads a function through the name, and one built on it", () => {
    const s = programSession(
      "function other() return 1 end\nconst half = math.pi\nconst double = half * 2\nscene start\n  Got {double}.\nend\n",
    );
    s.edit("function other", "function math");
    sameAsCold(s);
    expect(errorsOf(s.program).map(([, message]) => message)).toEqual([
      ...STORE_READ,
      "A const must be initialized to a constant expression; `half` is not a valid const.",
    ]);
    s.edit("function math", "function other");
    sameAsCold(s);
    expect(errorsOf(s.program)).toEqual([]);
    expect(shown(s)).toEqual([`Got ${2 * Math.PI}.`]);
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

describe("a loop bounded by a library's constant", () => {
  const loop = (top: string) =>
    `${top}\nfunction sum()\n  local n = 0\n  for i = 1, math.pi do n = n + i end\n  return n\nend\nscene start\n  Got {sum()}.\nend\n`;

  it("reads a numeric string of the script's library as a number", () => {
    const { program } = compileScript(loop('store math = { pi = "4" }'));
    expect(storyBeats(new ProgramStory(program.chunks!)).beats.map((beat) => beat.text.trim())).toEqual(["Got 10."]);
  });

  it("reads the constant itself in a script that does not take the library's name", () => {
    const { program } = compileScript(loop('store other = { pi = "4" }'));
    expect(JSON.stringify(describeRoot(program.chunks!))).not.toContain("GetVar math");
    expect(storyBeats(new ProgramStory(program.chunks!)).beats.map((beat) => beat.text.trim())).toEqual(["Got 6."]);
  });
});

describe("a call of a library's function", () => {
  const calls = (write: string) =>
    `function change()\n  ${write}\nend\nscene start\n  & change()\n  Got {math.floor(1.5)} {table.concat({ 1, 2 })} {math.random(1, 1)}.\nend\n`;
  const REPLACED =
    'local own = function() return "own" end; math = { floor = own, random = own }; table = { concat = own }';

  it("calls the builtin directly in a script that does not take the library's name", () => {
    const compiled = JSON.stringify(describeRoot(compileScript(calls("other = {}")).program.chunks!));
    expect(compiled).toContain("Native math.floor/1 flags 1");
    expect(compiled).toContain("CallStd table.concat/1");
    expect(compiled).toContain("CallStd math.random/2");
    expect(compiled).not.toContain("CallValue");
    expect(compiled).not.toContain("GetVar");
  });

  it("reaches the builtin until the assignment runs and nothing after it when the member is missing, through saves", () => {
    const { program } = compileScript(
      [
        "function change()",
        '  math = { abs = function() return "own" end }',
        "end",
        "function floors() return (pcall(function() return math.floor(2.5) end)) end",
        "scene start",
        "  Got {math.floor(2.5)}.",
        "  Before {floors()}.",
        "  & change()",
        "  After {math.abs(1)} {floors()}.",
        "  Later {math.abs(1)} {floors()}.",
        "end",
        "",
      ].join("\n"),
    );
    let story = new ProgramStory(program.chunks!);
    const lines: string[] = [];
    while (story.canContinue) {
      lines.push(story.Continue()!.trim());
      const save = story.state.ToJson();
      story = new ProgramStory(program.chunks!);
      story.state.LoadJson(save);
    }
    expect(lines.filter(Boolean)).toEqual(["Got 2.", "Before true.", "After own false.", "Later own false."]);
  });

  it("compiles as a cold compile does when an edit takes the library's name and gives it back", () => {
    const s = programSession(calls(NOTHING));
    expect(shown(s)).toEqual(["Got 1 12 1."]);
    s.edit(NOTHING, REPLACED);
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got own own own."]);
    s.edit(REPLACED, NOTHING);
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 1 12 1."]);
  });
});

describe("a constant's compiled read", () => {
  const compiled = (write: string) => JSON.stringify(describeRoot(compileScript(script(write)).program.chunks!));

  it("names the library only in a script that writes the library's name", () => {
    expect(compiled(NOTHING)).not.toContain("GetVar math");
    expect(compiled("math = { pi = 3 }")).toContain("GetVar math");
  });
});
