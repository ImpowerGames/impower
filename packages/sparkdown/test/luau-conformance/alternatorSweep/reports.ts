import { compileScript } from "../../program/programHarness";
import { coded, reportText } from "../../reportText";
import type { ExpectedReport } from "./exits";

interface PlacedError {
  readonly message: string;
  readonly words: string;
  readonly rest: string;
}

const placedErrors = (script: string): PlacedError[] => {
  const lines = script.split("\n");
  return Object.values(compileScript(script).program.diagnostics ?? {})
    .flat()
    .filter(({ severity }) => severity === 1)
    .map((diagnostic) => {
      const { start, end } = diagnostic.range;
      const line = lines[start.line] ?? "";
      return {
        message: reportText(diagnostic),
        words: start.line === end.line ? line.slice(start.character, end.character) : line.slice(start.character),
        rest: line.slice(start.character),
      };
    });
};

const shown = ({ message, words }: PlacedError) => `${message} at \`${words}\``;

export const reportedAs = (script: string, expects: ExpectedReport): { readonly found: readonly string[]; readonly wanted: readonly string[] } => {
  const errors = placedErrors(script);
  if (expects.kind === "an error and its closers at") {
    const wanted = [`an error at \`${expects.text}\``];
    const others = errors.filter(({ rest, words }) => !rest.startsWith(expects.text) && words !== "end");
    const reported = errors.some(({ rest }) => rest.startsWith(expects.text));
    return { found: reported && others.length === 0 ? wanted : errors.map(shown), wanted };
  }
  if (expects.kind === "one error at") {
    const wanted = [`one error at \`${expects.text}\``];
    return { found: errors.length === 1 && errors[0]!.rest.startsWith(expects.text) ? wanted : errors.map(shown), wanted };
  }
  const wanted =
    expects.kind === "the errors of"
      ? placedErrors(expects.script).map(shown)
      : [shown({ message: coded("exit-from-valued-arm", { keyword: expects.keyword }), words: expects.keyword, rest: "" })];
  return { found: errors.map(shown), wanted };
};
