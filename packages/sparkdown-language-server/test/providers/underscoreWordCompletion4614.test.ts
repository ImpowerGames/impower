import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SPARKDOWN_LANGUAGE_CONFIGS } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { type CompletionItem } from "vscode-languageserver";
import { compileProject, complete } from "./completionHarness";

const options = {
  program: compileProject(""),
  config: { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } },
};

const { wordPattern } = SPARKDOWN_LANGUAGE_CONFIGS.sparkdown;
const WORD = new RegExp(wordPattern.pattern, `g${wordPattern.flags}`);

const typedWord = (line: string) =>
  [...line.matchAll(WORD)].find((match) => match.index + match[0].length === line.length)?.[0] ?? "";

const accepted = (line: string, item: CompletionItem) => {
  const start =
    item.textEdit && "range" in item.textEdit
      ? item.textEdit.range.start.character
      : line.length - typedWord(line).length;
  return line.slice(0, start) + (item.textEdit?.newText ?? item.insertText ?? item.label);
};

const styleBody = (line: string) => `define style.panel {\n${line}@1\n}\n`;

const functionWith = (local: string) => (line: string) => `function f()\n  local ${local} = 1\n${line}@1\nend\n`;

describe("VS Code completes a name that is typed up to or after an underscore (I-4614)", () => {
  test("`margin_` leaves only the margin props in the list", () => {
    const { labels } = complete(styleBody("  margin_"), options);
    expect(labels).toContain("displayed");
    expect(labels.filter((label) => label.startsWith(typedWord("  margin_")))).toEqual([
      "margin_top",
      "margin_bottom",
      "margin_left",
      "margin_right",
    ]);
  });

  test.each([
    ["  margin_", styleBody, "margin_top", "  margin_top = "],
    ["  child_", styleBody, "child_gap", "  child_gap = "],
    ["  max_", functionWith("max_speed"), "max_speed", "  max_speed"],
    ["  for _, v in max_", functionWith("max_speed"), "max_speed", "  for _, v in max_speed"],
    ["  _", functionWith("_speed"), "_speed", "  _speed"],
    ["  _sp", functionWith("_speed"), "_speed", "  _speed"],
    ["  max__s", functionWith("max__speed"), "max__speed", "  max__speed"],
  ])("accepting on `%s` replaces the typed name", (line, script, label, written) => {
    const item = complete(script(line), options).items.find((candidate) => candidate.label === label);
    expect(item && accepted(line, item)).toBe(written);
  });
});
