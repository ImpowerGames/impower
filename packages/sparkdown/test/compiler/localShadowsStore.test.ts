import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { coded, reportText } from "../reportText";
import { duplicateIdentifierMessage } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/DuplicateIdentifier";

const MAIN = "file://proj/main.sd";

const message = (d: any): string =>
  reportText(d);

const OTHER = "file://proj/other.sd";

const script = (uri: string, name: string, text: string) => ({
  uri,
  type: "script",
  name,
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const compile = (text: string, otherText?: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      script(MAIN, "main", text),
      ...(otherText === undefined ? [] : [script(OTHER, "other", otherText)]),
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: MAIN } } as never).program;
};

const errors = (text: string, otherText?: string): string[] =>
  Object.values(compile(text, otherText).diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(
      (d) =>
        `L${d.range.start.line}:${d.range.start.character} ${message(d).replace(
          / already exists on .*$/,
          " already exists",
        )}`,
    );

const fullErrors = (text: string): string[] =>
  Object.values(compile(text).diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(
      ({ range: { start, end }, ...d }) =>
        `L${start.line}:${start.character}-${end.line}:${end.character} ${message(d)}`,
    );

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
  consoleWarn.mockRestore();
});

describe("a local or parameter that shares a store's name", () => {
  it.each([
    [
      "a local in a scene",
      ["store health = 100", "", "scene start", "  local health = 10", "  Hi.", "end"],
    ],
    [
      "a local in a function",
      ["store health = 100", "", "function f()", "  local health = 10", "  return health", "end", "", "scene start", "end"],
    ],
    [
      "a parameter",
      ["store health = 100", "", "function f(health)", "  return health", "end", "", "scene start", "end"],
    ],
  ])("%s shadows it without an error", (_name, lines) => {
    expect(errors(lines.join("\n"))).toEqual([]);
  });

  it("a local in a scene shadows a store declared in another file", () => {
    expect(
      errors(
        ["scene start", "  local health = 10", "  Hi.", "end"].join("\n"),
        "store health = 100\n",
      ),
    ).toEqual([]);
  });

  it("reads the local inside its function and the store outside it", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "store health = 5\nscene start\n  Value {f(2)} {health}.\nend\nfunction f(n)\n  local health = n\n  return health\nend\n",
      context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Value 2 5.\n");
  });

  it("refuses a local at the top level next to it, as any top-level local (I-1673)", () => {
    expect(
      errors(
        ["store health = 100", "local health = 10", "", "scene start", "end"].join("\n"),
      ),
    ).toContain(
      `L1:0 ${coded("local-outside-flow")}`,
    );
  });

  it("still reports a store declared in the same function as the local", () => {
    expect(
      errors(
        [
          "function f()",
          "  local health = 10",
          "  store health = 100",
          "  return health",
          "end",
          "",
          "scene start",
          "end",
        ].join("\n"),
      ),
    ).toEqual([
      "L2:8 Duplicate identifier `health`. A local named `health` already exists",
      `L2:2 ${coded("store-inside-function")}`,
    ]);
  });

  it("still reports two stores of one name", () => {
    expect(
      errors(
        [
          "store health = 100",
          "store health = 10",
          "",
          "scene start",
          "  Hi.",
          "end",
        ].join("\n"),
      ),
    ).toEqual([
      "L1:6 Duplicate identifier `health`. A store named `health` already exists",
    ]);
  });

  it("names the first store's line when two top-level stores share a name", () => {
    expect(
      fullErrors(
        ["store tally = 0", "store tally = 1", "", "scene start", "  Count {tally}.", "end", ""].join("\n"),
      ),
    ).toEqual([
      `L1:6-1:11 ${duplicateIdentifierMessage("tally", "store", "line 1 of 'main'")}`,
    ]);
  });

  it("treats two locals of one name in one scene as it does without the store", () => {
    const scene = [
      "scene start",
      "  local health = 10",
      "  local health = 20",
      "  Hi.",
      "end",
    ];
    expect(errors(["store health = 100", "", ...scene].join("\n"))).toEqual(
      errors(["store other = 100", "", ...scene].join("\n")),
    );
    expect(errors(["store health = 100", "", ...scene].join("\n"))).toEqual([]);
  });
});

describe("a nested local that shares an outer local's name", () => {
  const allDiagnostics = (text: string): string[] =>
    Object.values(compile(text).diagnostics ?? {})
      .flat()
      .map((d) => message(d));

  it.each([
    ["a do block", ["  do", "    local x = 2", "  end"]],
    ["an if block", ["  if x == 1 then", "    local x = 2", "  end"]],
    ["a for block", ["  for i = 1, 2 do", "    local x = i", "  end"]],
  ])("compiles without a diagnostic in %s of a scene", (_label, block) => {
    expect(
      allDiagnostics(
        ["scene start", "  local x = 1", ...block, "  Hi {x}.", "end", ""].join(
          "\n",
        ),
      ),
    ).toEqual([]);
  });

  it("reports a store that collides with a for loop's variable at the variable's line", () => {
    expect(
      fullErrors(
        [
          "function f()",
          "  for i = 1, 2 do",
          "    store i = 3",
          "  end",
          "  return 0",
          "end",
          "scene start",
          "  Hi {f()}.",
          "end",
          "",
        ].join("\n"),
      ).filter((e) => e.includes("Duplicate identifier `i`")),
    ).toEqual([
      `L2:10-2:11 ${duplicateIdentifierMessage("i", "local", "line 2 of 'main'")}`,
    ]);
  });

  it("reports a store that collides with a generic for loop's variable at the variable's line", () => {
    expect(
      fullErrors(
        [
          "function f(t)",
          "  for k, v in pairs(t) do",
          "    store k = 3",
          "  end",
          "  return 0",
          "end",
          "scene start",
          "  Hi {f({})}.",
          "end",
          "",
        ].join("\n"),
      ).filter((e) => e.includes("Duplicate identifier `k`")),
    ).toEqual([
      `L2:10-2:11 ${duplicateIdentifierMessage("k", "local", "line 2 of 'main'")}`,
    ]);
  });

  it("names the for loop variable's new line after an edit above the loop", () => {
    const compiler = new SparkdownCompiler();
    const lines = [
      "function f()",
      "  for i = 1, 2 do",
      "    store i = 3",
      "  end",
      "  return 0",
      "end",
      "scene start",
      "  Hi {f()}.",
      "end",
      "",
    ];
    compiler.configure({ files: [script(MAIN, "main", lines.join("\n"))] } as never);
    compiler.compile({ textDocument: { uri: MAIN } } as never);
    const edited = ["store pad = 0", "", ...lines].join("\n");
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ text: edited }],
    } as never);
    const program = compiler.compile({ textDocument: { uri: MAIN } } as never).program;
    expect(
      Object.values(program.diagnostics ?? {})
        .flat()
        .filter((d) => d.severity === 1)
        .map((d) => message(d))
        .filter((m) => m.includes("Duplicate identifier `i`")),
    ).toEqual([
      duplicateIdentifierMessage("i", "local", "line 4 of 'main'"),
    ]);
  });

  it("compiles with only the shadowing lint in each block of a function", () => {
    expect(
      allDiagnostics(
        [
          "store result = 0",
          "function f()",
          "  local x = 1",
          "  do",
          "    local x = 2",
          "    result = result + x",
          "  end",
          "  if x == 1 then",
          "    local x = 3",
          "    result = result + x",
          "  end",
          "  for i = 1, 2 do",
          "    local x = i",
          "    result = result + x",
          "  end",
          "  return x",
          "end",
          "scene start",
          "  Hi {f()}.",
          "end",
          "",
        ].join("\n"),
      ),
    ).toEqual(
      Array(3).fill("Variable 'x' shadows previous declaration at line 3"),
    );
  });
});
