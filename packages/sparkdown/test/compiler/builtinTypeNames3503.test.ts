import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const DECLARATIONS = `store toString = 1
const constructor = 1
local valueOf = 1
const hasOwnProperty = 1
const mood = 1
`;

function builtinConflictsOf(text: string, builtins?: Record<string, Record<string, unknown>>): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...(builtins ? { definitions: { builtins } } : {}),
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .flatMap((d: any) => {
      const message = String(d.message?.value ?? d.message);
      return message.includes("Conflicts with builtin type") ? [message] : [];
    });
}

describe("only a configured builtin type's own name conflicts with a declaration (I-3503)", () => {
  test.each([
    ["no builtins are configured", undefined],
    ["the configured builtins are empty", {}],
    ["a builtin is configured", { mia: {} }],
  ])("names that only Object.prototype carries draw no conflict when %s", (_, builtins) => {
    expect(builtinConflictsOf(DECLARATIONS, builtins)).toEqual([]);
  });

  test("an unnamed function's parameter named after an Object.prototype member draws no conflict", () => {
    expect(builtinConflictsOf("store f = function(valueOf)\n  return valueOf\nend\n", { mia: {} })).toEqual([]);
  });

  test("a configured name still conflicts, even one Object.prototype also carries", () => {
    expect(builtinConflictsOf("store mia = 1\nconst toString = 1\nconst valueOf = 1\n", { mia: {}, toString: {} } as any)).toEqual([
      "Cannot declare var named `mia`:\nConflicts with builtin type `mia`",
      "Cannot declare const named `toString`:\nConflicts with builtin type `toString`",
    ]);
  });
});
