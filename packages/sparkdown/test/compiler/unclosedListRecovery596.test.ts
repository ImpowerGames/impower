import { expect, test } from "vitest";
import { readLuauUnits } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { parseSource } from "./grammarSnapshot";
import { jsonNodes, parseOfficialTree } from "./officialAstTestUtils";
import { printOfficialAst } from "./printOfficialAst";

const FUNCTION = "function(a: number, b: string) return a end";

const messagesOf = (errors: readonly { message: string }[]) => errors.map(({ message }) => message);

test.each([
  ["a function type's parameters end at the local's value", `local b: (number, string = ${FUNCTION}`],
  ["a function type's parameters end at its return type", `local b: (number, {string} number -> (string) = ${FUNCTION}`],
  ["a returned type list ends at the local's value", `local b: () -> (number, string = ${FUNCTION}`],
  ["a table type ends at the parameter list's parenthesis", "local function f(t: { a: number ) end"],
])("%s (I-596)", (_title, line) => {
  const text = `function main()\n  ${line}\n  return 1\nend\n`;
  const { errors, root } = readLuauUnits(parseSource(text), text).prelude;
  expect(messagesOf(errors)).toEqual(messagesOf(parseOfficialTree(text).errors));
  expect(jsonNodes(printOfficialAst(root)).filter(({ type }) => type === "AstExprFunction")).toHaveLength(2);
});

test("a function type's parameters end at a store's value as they do at a local's (I-596)", () => {
  const declared = `b: (number, string = ${FUNCTION}\n`;
  const text = `store ${declared}`;
  const { errors } = readLuauUnits(parseSource(text), text).prelude;
  expect(messagesOf(errors)).toEqual(messagesOf(parseOfficialTree(`local ${declared}`).errors));
});
