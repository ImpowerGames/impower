import { describe, expect, test, vi } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler, programSession } from "../program/programHarness";

const OTHER_URI = "inmemory:///other.sd";

const START = "scene start\n  Hi.\nend\n";

const listed = (program: SparkProgram): string[] =>
  Object.entries(program.diagnostics ?? {}).flatMap(([uri, diagnostics]) =>
    diagnostics
      .filter((d) => d.severity === 1 || (d.severity === 2 && d.code !== "FunctionUnused"))
      .map((d) => {
        const { start, end } = d.range;
        const script = uri === MAIN_URI ? "" : `${uri.split("/").at(-1)} `;
        const message = typeof d.message === "string" ? d.message : d.message.value;
        return `${script}${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
      }),
  );

const compiled = (texts: string | Record<string, string>, seeded = false): string[] => {
  const files = typeof texts === "string" ? { [MAIN_URI]: texts } : texts;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    return listed(programCompiler(files, { seedBuiltinsIntoStory: seeded }).compile().program);
  } finally {
    warn.mockRestore();
  }
};

const duplicate = (at: string, name: string, kind: string, line: number, script = "main") =>
  `${at} Duplicate identifier \`${name}\`. A ${kind} named \`${name}\` already exists on line ${line} of '${script}'`;

const builtin = (at: string, name: string) =>
  `${at} Duplicate identifier \`${name}\`. A builtin define named \`${name}\` already exists`;

const MODES: [string, boolean][] = [
  ["unseeded", false],
  ["seeded", true],
];

describe.each(MODES)("a builtin's name in an %s compile", (_mode, seeded) => {
  test.each(["main", "red", "title", "assets"])(
    "`%s`, a builtin instance define, is free for a scene, a function and a branch (#313)",
    (name) => {
      expect(compiled(`${START}scene ${name}\n  Hi.\nend\n`, seeded)).toEqual([]);
      expect(compiled(`function ${name}()\n  return 1\nend\n${START}`, seeded)).toEqual([]);
      expect(
        compiled(`scene start\n  -> ${name}\n  branch ${name}\n    Hi.\n  end\nend\n`, seeded),
      ).toEqual([]);
    },
  );

  test.each(["store", "const"])("a %s named after a builtin type root reports once (#314)", (keyword) => {
    for (const name of ["color", "game"]) {
      expect(compiled(`${keyword} ${name} = "red"\n${START}`, seeded)).toEqual([
        builtin(`0:6-0:${6 + name.length}`, name),
      ]);
    }
  });

  test("a store named after a builtin type root the script adds to reports once", () => {
    expect(
      compiled(`define color.slate9 {\n}\nstore color = 1\n${START}`, seeded),
    ).toEqual([builtin("2:6-2:11", "color")]);
  });

  test.each(["store", "const"])("a %s declared twice under a builtin's name reports each once", (keyword) => {
    const second =
      keyword === "store" ? builtin("1:6-1:11", "color") : duplicate("1:6-1:11", "color", "const", 1);
    expect(compiled(`${keyword} color = 1\n${keyword} color = 2\n${START}`, seeded).sort()).toEqual([
      builtin("0:6-0:11", "color"),
      second,
    ]);
  });

  test("a duplicate named after a builtin type that is no global gives no warning beside the error", () => {
    const warning =
      "0:6-0:12 'script' is a reserved builtin type/namespace. The bare name now refers to this variable, which will break 'script.<member>' access — rename this variable.";
    expect(compiled(`const script = 1\nconst script = 2\n${START}`, seeded).sort()).toEqual([
      warning,
      duplicate("1:6-1:12", "script", "const", 1),
    ]);
    expect(compiled(`${START}scene script\nend\nstore script = 1\n`, seeded)).toEqual([
      duplicate("5:6-5:12", "script", "scene", 4),
    ]);
  });

  test("a builtin instance or root may be defined with a warning, and a second define of a root is a duplicate", () => {
    const again = (at: string, shown: string, where: string, target: string) =>
      `${at} Redefinition of ${shown}, previously defined ${where}. Use \`override ${target} { … }\` to change it.`;
    const builtins = "in the built-in definitions";
    expect(compiled(`define color.slate80 {\n}\n${START}`, seeded)).toEqual([
      again("0:7-0:20", "color `slate80`", builtins, "color.slate80"),
    ]);
    const root = "define game {\n  x = 1\n}\n";
    const first = again("0:7-0:11", "`game`", builtins, "game");
    expect(compiled(`${root}${START}`, seeded)).toEqual([first]);
    expect(compiled(`${root}${root}${START}`, seeded)).toEqual([first, again("3:7-3:11", "`game`", "at line 1", "game")]);
  });
});

test("a scene named after a builtin type root is still an error", () => {
  const text = `${START}scene game\n  Hi.\nend\n`;
  expect(compiled(text, true)).toEqual([builtin("3:6-3:10", "game")]);
  expect(compiled(text)).toEqual([
    "3:6-3:10 `game` is a builtin global, so it cannot also be the name of a scene or function",
  ]);
});

describe("a flow declared twice reports once, on the second name (#1871)", () => {
  test("in one script", () => {
    expect(compiled("scene start\n  A.\nend\n\nscene start\n  B.\nend\n")).toEqual([
      duplicate("4:6-4:11", "start", "scene", 1),
    ]);
    expect(compiled(`function f()\n  return 1\nend\nfunction f()\n  return 2\nend\n${START}`)).toEqual([
      duplicate("3:9-3:10", "f", "function", 1),
    ]);
    expect(
      compiled("scene start\n  branch b\n    A.\n  end\n  branch b\n    B.\n  end\nend\n"),
    ).toEqual([duplicate("4:9-4:10", "b", "branch", 2)]);
  });

  test("and each further one against the first", () => {
    expect(compiled("scene start\nend\nscene start\nend\nscene start\nend\n")).toEqual([
      duplicate("2:6-2:11", "start", "scene", 1),
      duplicate("4:6-4:11", "start", "scene", 1),
    ]);
  });

  test("across two scripts", () => {
    const other = `\n${START}`;
    expect(compiled({ [MAIN_URI]: START, [OTHER_URI]: other })).toEqual([
      duplicate("0:6-0:11", "start", "scene", 2, "other"),
    ]);
    const f = "function f()\n  return 1\nend\n";
    expect(compiled({ [MAIN_URI]: `${f}${START}`, [OTHER_URI]: f })).toEqual([
      duplicate("0:9-0:10", "f", "function", 1, "other"),
    ]);
    const scene = "scene s\n  -> b\n  branch b\n    A.\n  end\n  branch b\n    B.\n  end\nend\n";
    expect(compiled({ [MAIN_URI]: START, [OTHER_URI]: scene })).toEqual([
      `other.sd ${duplicate("5:9-5:10", "b", "branch", 3, "other")}`,
    ]);
  });
});

describe("two kinds of declaration share a name", () => {
  const scene = "scene X\n  Hi.\nend\n";
  const fn = "function X()\n  return 1\nend\n";
  const store = "store X = 1\n";
  const constant = "const X = 1\n";
  const define = "define X {\n  a = 1\n}\n";

  test.each<[string, string, string, string]>([
    ["store", store, "scene", scene],
    ["scene", scene, "store", store],
    ["const", constant, "scene", scene],
    ["scene", scene, "const", constant],
    ["define", define, "scene", scene],
    ["scene", scene, "define", define],
    ["scene", scene, "function", fn],
    ["function", fn, "scene", scene],
    ["store", store, "function", fn],
    ["function", fn, "store", store],
    ["store", store, "const", constant],
    ["const", constant, "store", store],
    ["define", define, "const", constant],
    ["const", constant, "define", define],
    ["store", store, "define", define],
    ["define", define, "store", store],
  ])("a %s then %s, %s", (firstKind, first, secondKind, second) => {
    const line = 3 + first.split("\n").length - 1;
    const column = secondKind.length + 1;
    expect(compiled(`${START}${first}${second}`)).toEqual([
      duplicate(`${line}:${column}-${line}:${column + 1}`, "X", firstKind, 4),
    ]);
  });

  test("a branch and a later scene", () => {
    expect(compiled("scene start\n  -> b\n  branch b\n    A.\n  end\nend\nscene b\n  B.\nend\n")).toEqual([
      duplicate("6:6-6:7", "b", "branch", 3),
    ]);
  });

  test.each<[string, string, string]>([
    ["a label, then a scene", "scene start\n  label foo\n  Hi.\nend\nscene foo\n  B.\nend\n", duplicate("4:6-4:9", "foo", "label", 2)],
    ["a scene, then a label", "scene foo\n  B.\nend\nscene start\n  label foo\n  Hi.\nend\n", duplicate("4:8-4:11", "foo", "scene", 1)],
    ["a scene and a label it holds", "scene start\n  label start\n  Hi.\nend\n", duplicate("1:8-1:13", "start", "scene", 1)],
    ["a label, then a store", "scene start\n  label foo\n  Hi.\nend\nstore foo = 1\n", duplicate("4:6-4:9", "foo", "label", 2)],
  ])("%s", (_name, text, expected) => {
    expect(compiled(text)).toEqual([expected]);
  });

  test.each<[string, string, string[]]>([
    ["a store, then two scenes", `store X = 1\n${scene}${scene}`, [duplicate("4:6-4:7", "X", "store", 4), duplicate("7:6-7:7", "X", "scene", 5)]],
    ["two scenes, then a store", `${scene}${scene}store X = 1\n`, [duplicate("6:6-6:7", "X", "scene", 4), duplicate("9:6-9:7", "X", "scene", 4)]],
    ["two functions, then a const", `${fn}${fn}const X = 1\n`, [duplicate("6:9-6:10", "X", "function", 4), duplicate("9:6-9:7", "X", "function", 4)]],
    ["a store, then two consts", `store X = 1\nconst X = 1\nconst X = 2\n`, [duplicate("4:6-4:7", "X", "store", 4), duplicate("5:6-5:7", "X", "const", 5)]],
    ["a const, a define and a function", `const X = 1\n${define}${fn}`, [duplicate("4:7-4:8", "X", "const", 4), duplicate("7:9-7:10", "X", "const", 4)]],
    ["two stores, then a const", "store X = 1\nstore X = 2\nconst X = 3\n", [duplicate("4:6-4:7", "X", "store", 4), duplicate("5:6-5:7", "X", "store", 4)]],
    ["two defines, then a const", `${define}${define}const X = 1\n`, [duplicate("6:7-6:8", "X", "define", 4), duplicate("9:6-9:7", "X", "define", 4)]],
    ["a label, a store and a const", "scene q\n  label X\n  Hi.\nend\nstore X = 1\nconst X = 2\n", [duplicate("7:6-7:7", "X", "label", 5), duplicate("8:6-8:7", "X", "store", 8)]],
    ["a branch, a store and a const", "scene q\n  -> X\n  branch X\n    Hi.\n  end\nend\nstore X = 1\nconst X = 2\n", [duplicate("9:6-9:7", "X", "branch", 6), duplicate("10:6-10:7", "X", "store", 10)]],
    ["a store, a label and a const", "store X = 1\nscene q\n  label X\n  Hi.\nend\nconst X = 2\n", [duplicate("5:8-5:9", "X", "store", 4), duplicate("8:6-8:7", "X", "store", 4)]],
    ["a const, a branch and a scene", `const X = 1\nscene q\n  -> X\n  branch X\n    Hi.\n  end\nend\n${scene}`, [duplicate("6:9-6:10", "X", "const", 4), duplicate("10:6-10:7", "X", "const", 4)]],
    ["a store, a label and a scene", `store X = 1\nscene q\n  label X\n  Hi.\nend\n${scene}`, [duplicate("5:8-5:9", "X", "store", 4), duplicate("8:6-8:7", "X", "store", 4)]],
    ["a label, then two scenes", `scene q\n  label X\n  Hi.\nend\n${scene}${scene}`, [duplicate("7:6-7:7", "X", "label", 5), duplicate("10:6-10:7", "X", "scene", 8)]],
  ])("%s: each later name reports once", (_name, text, expected) => {
    expect(compiled(`${START}${text}`).sort()).toEqual([...expected].sort());
  });

  test("a store after two consts of its name is compared with the first", () => {
    expect(compiled(`const X = 1\nconst X = 2\nstore X = 3\n${START}`)).toEqual([
      duplicate("2:6-2:7", "X", "const", 1),
      duplicate("1:6-1:7", "X", "const", 1),
    ].sort());
  });

  test("a function's parameter and a store it holds", () => {
    expect(compiled(`function f(X)\n  store X = 1\n  return X\nend\n${START}`)).toContain(
      duplicate("1:8-1:9", "X", "parameter", 1),
    );
  });
});

test.each(["1", "2"])("a const declared again with the value %s reports once (#1927)", (value) => {
  expect(compiled(`const X = 1\nconst X = ${value}\nscene start\n  Go {X}.\nend\n`)).toEqual([
    duplicate("1:6-1:7", "X", "const", 1),
  ]);
});

test("a const declared in two scripts reports once", () => {
  expect(compiled({ [MAIN_URI]: `const X = 1\n${START}`, [OTHER_URI]: "\nconst X = 2\n" })).toEqual([
    `other.sd ${duplicate("1:6-1:7", "X", "const", 1)}`,
  ]);
});

describe("a duplicated flow that holds a loop names no hidden label (#1068)", () => {
  const LOOPS: Record<string, string> = {
    "generic for": "  for k, v in {} do\n    print(k)\n  end\n",
    "numeric for": "  for i = 1, 2 do\n    print(i)\n  end\n",
    while: "  while true do\n    print(1)\n  end\n",
    repeat: "  repeat\n    print(1)\n  until true\n",
  };
  const FLOWS: Record<string, (body: string) => string> = {
    function: (body) => `function f()\n${body}end\n`,
    scene: (body) => `scene f\n${body.replaceAll("print", "& print")}end\n`,
    branch: (body) => `branch f\n${body.replaceAll("print", "& print")}end\n`,
  };

  describe.each(Object.keys(FLOWS))("a %s", (kind) => {
    test.each(
      Object.keys(LOOPS).flatMap((loop): [string, string][] => [
        [loop, "first"],
        [loop, "second"],
        [loop, "both"],
      ]),
    )("with a %s in the %s, cold and after an edit", (loop, held) => {
      const flow = FLOWS[kind]!;
      const plain = "  local _a = 1\n";
      const first = flow(held === "second" ? plain : LOOPS[loop]!);
      const second = flow(held === "first" ? plain : LOOPS[loop]!);
      const head = kind === "branch" ? "scene start\n" : "";
      const tail = kind === "branch" ? "end\n" : START;
      const text = `${head}${first}${second}${tail}`;
      const line = `${head}${first}`.split("\n").length - 1;
      const column = kind.length + 1;
      const at = (moved: number) =>
        duplicate(
          `${line + moved}:${column}-${line + moved}:${column + 1}`,
          "f",
          kind,
          (head ? 2 : 1) + moved,
        );
      expect(compiled(text)).toEqual([at(0)]);

      const session = programSession(text);
      session.edit(first, `${first.slice(0, -"end\n".length)}  local _b = 2\nend\n`);
      expect(listed(session.program)).toEqual(compiled(session.text));
      expect(listed(session.program)).toHaveLength(1);
      session.edit("  local _b = 2\n", "");
      session.edit(text.slice(0, 1), `store above = 1\n${text.slice(0, 1)}`);
      expect(listed(session.program)).toEqual([at(1)]);
    });
  });
});

describe("the report follows an edit", () => {
  test.each<[string, string, string, string, string]>([
    ["consts", "const X = 1\n", "const X = 2\n", duplicate("1:6-1:7", "X", "const", 1), duplicate("4:6-4:7", "X", "const", 4)],
    ["a store and a scene", "store X = 1\n", "scene X\nend\n", duplicate("1:6-1:7", "X", "store", 1), duplicate("5:6-5:7", "X", "scene", 4)],
    ["a define and a const", "define X {\n  a = 1\n}\n", "const X = 2\n", duplicate("3:6-3:7", "X", "define", 1), duplicate("4:7-4:8", "X", "const", 4)],
  ])("for %s, when the first moves below the second", (_name, first, second, before, after) => {
    const session = programSession(`${first}${second}${START}`);
    expect(listed(session.program)).toEqual([before]);
    session.edit(first, "");
    expect(listed(session.program)).toEqual([]);
    session.edit(second, `${START.replace("start", "a")}${second}${first}`);
    expect(listed(session.program)).toEqual([after]);
    expect(listed(session.program)).toEqual(compiled(session.text));
  });
});

test("a typed define declared twice reports once, on the second name (#675)", () => {
  const define = 'define character.thing {\n  name = "A"\n}\n';
  expect(compiled(`${define}\n${define}${START}`)).toEqual([
    "4:7-4:22 Redefinition of character `thing`, previously defined at line 1. Use `override character.thing { … }` to change it.",
  ]);
});

test("a store after a scene's end does not meet that scene's local (#1300)", () => {
  const scene = "scene start\n  local here = 2\n  Here {here}.\nend\n";
  expect(compiled(`${scene}\nstore here = 1\n`)).toEqual([]);
  expect(compiled(`store here = 1\n\n${scene}`)).toEqual([]);
  expect(
    compiled(`function f()\n  local here = 2\n  store here = 1\n  return here\nend\n${START}`),
  ).toContain(duplicate("2:8-2:12", "here", "local", 2));
});

test("defines of different kinds share a name", () => {
  expect(
    compiled(`define character.a {\n  name = "A"\n}\ndefine color.a {\n}\n${START}`),
  ).toEqual([]);
});
