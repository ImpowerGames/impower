import { describe, expect, test, vi } from "vitest";
import { compileTyped } from "./compiledTypes";
import { inScene, STRICT } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const messages = async (text: string): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: STRICT + text }), MAIN);
  return (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => !/Unused$/.test(String(code))).map(({ message }) => (typeof message === "string" ? message : message.value));
};

const inFunction = (...body: string[]) => lines("function go(t: any)", ...body.map((line) => `  ${line}`), "end", inScene("Hi."));

describe("a message writes the type of a tested `any` as `any` (I-4681)", () => {
  test("where a function does not return on every path", async () => {
    expect(await messages(inFunction("if t then", "  local b = -t", "  return t, b", "end"))).toContain("Not all codepaths in this function return 'any | ~(false?), any | ~(false?)'.");
  });

  test.each([
    ["a table given for a number", ["if t then", "  local n: number = { t }", "end"]],
    ["a function given for a number", ["if t then", "  local f = function() return t end", "  local n: number = f", "end"]],
    ["a missing property", ["if t then", "  local made = { a = t }", "  print(made.b)", "end"]],
    ["a wrong argument", ["if t then", "  local n = math.abs({ t })", "end"]],
    ["an operator", ["if t then", "  local n = { t } + 1", "end"]],
  ])("in %s", async (_, body) => {
    const found = await messages(inFunction(...body));
    expect(found.filter((message) => message.includes("error-type"))).toEqual([]);
    expect(found.join("\n")).toContain("any | ~(false?)");
  });
});
