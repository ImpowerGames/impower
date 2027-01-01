import { describe, expect, it } from "vitest";
import { compileScript } from "./programHarness";
import { coded, reportText } from "../reportText";

const lines = (...body: string[]) => body.map((line) => `  ${line}`);
const inScene = (...body: string[]) => ["store flag = true", "scene start", ...lines(...body), "end", ""].join("\n");
const inFunction = (...body: string[]) => ["store flag = true", "function f()", ...lines(...body), "end", "scene start", "  Hi.", "end", ""].join("\n");

const errorsIn = (text: string) =>
  Object.values(compileScript(text).program.diagnostics ?? {})
    .flat()
    .filter(({ severity }) => severity === 1)
    .map((d) => {
      const { start, end } = d.range;
      const written = text.split("\n")[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined);
      return { line: start.line, written, message: reportText(d) };
    });

const STORY_ARMS = ["| 1 => Hello.", "| other => Bye.", "end"];
const VALUE_ARMS = "| 1 => 5 | other => 6 end";

describe.each(["match", "plural"])("a `%s` with nothing after its keyword (I-4921)", (keyword) => {
  const NO_VALUE = coded("alternator-without-value", { alternator: keyword });
  const nested = (...body: string[]) => ["| 1 =>", ...lines(...body, "| 1 => A.", "| other => B.", "end"), "| other => Bye.", "end"];

  it.each([
    ["in the story", inScene(keyword, ...STORY_ARMS), 2],
    ["in the story, a comment before its arms", inScene(keyword, "// note", ...STORY_ARMS), 2],
    ["in the story, around one with a value", inScene(keyword, ...nested(`${keyword} flag`)), 2],
    ["in the story, in an arm of one with a value", inScene(`${keyword} flag`, ...nested(keyword)), 4],
    ["in an interpolation", inScene(`Say {${keyword} ${VALUE_ARMS}} now.`), 2],
    ["in an interpolation, around one with a value", inScene(`Say {${keyword} | 1 => (${keyword} flag ${VALUE_ARMS}) | other => 6 end} now.`), 2],
    ["as the value of a store", `store v = ${keyword} ${VALUE_ARMS}\n${inScene("Hi.")}`, 0],
    ["as a returned value", inFunction(`return ${keyword} ${VALUE_ARMS}`), 2],
    ["as a statement of a function", inFunction(keyword, "| 1 => flag = false", "| other => flag = true", "end"), 2],
  ])("reports the keyword %s", (_, text, line) => {
    expect(errorsIn(text)).toEqual([{ line, written: keyword, message: NO_VALUE }]);
  });

  it.each([" #", "()"])("reports the unfinished value `%s` in the story once", (value) => {
    const errors = errorsIn(inScene(`${keyword}${value}`, ...STORY_ARMS));
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).not.toBe(NO_VALUE);
  });

  it("reports the unfinished value `#` of a returned one without the missing value", () => {
    const messages = errorsIn(inFunction(`return ${keyword} # ${VALUE_ARMS}`)).map(({ message }) => message);
    expect(messages).not.toEqual([]);
    expect(messages).not.toContain(NO_VALUE);
  });

  it("reports only the missing arms of one that has no arm either", () => {
    expect(errorsIn(inScene(keyword, "end"))).toEqual([
      { line: 2, written: keyword, message: coded("alternator-without-options", { alternator: keyword }) },
    ]);
  });

  it("reports nothing for one with a value", () => {
    expect(errorsIn(inScene(`${keyword} flag`, ...STORY_ARMS))).toEqual([]);
    expect(errorsIn(inFunction(`return ${keyword} flag ${VALUE_ARMS}`))).toEqual([]);
  });
});
