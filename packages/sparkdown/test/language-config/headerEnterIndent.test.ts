import { describe, expect, it } from "vitest";
import LUAU_LANGUAGE_CONFIG from "../../language/sparkdown-luau.language-config.json";
import STORY_LANGUAGE_CONFIG from "../../language/sparkdown.language-config.json";
import {
  treeLanguagesPerPosition,
  vscodeLanguagesPerPosition,
} from "../compiler/languageEquality";

interface Config {
  brackets: [open: string, close: string][];
  onEnterRules: { beforeText: string; afterText?: string; previousLineText?: string; action: { indent: string } }[];
  indentationRules: { increaseIndentPattern: string };
}

const CONFIGS: Record<string, Config> = {
  sparkdown: STORY_LANGUAGE_CONFIG as unknown as Config,
  "sparkdown-luau": LUAU_LANGUAGE_CONFIG as unknown as Config,
};

const DOCUMENT_LANGUAGE = "sparkdown";

function enterIndents(source: string, line: number, languages: string[]): boolean {
  const lines = source.split("\n");
  const lineStart = (n: number) => lines.slice(0, n - 1).reduce((sum, text) => sum + text.length + 1, 0);
  const start = lineStart(line);
  const text = lines[line - 1]!;
  const at = (column: number) => languages[start + column]!;
  const language = at(text.length);
  let runStart = text.length - 1;
  while (runStart > 0 && at(runStart - 1) === language) runStart--;
  const scoped = runStart > 0 && at(0) !== language;
  const beforeText = scoped ? text.slice(runStart) : text;
  const rule = CONFIGS[language]!.onEnterRules.find(
    (r) =>
      r.previousLineText === undefined &&
      new RegExp(r.beforeText, "u").test(beforeText) &&
      (r.afterText === undefined || new RegExp(r.afterText, "u").test("")),
  );
  if (rule) {
    return rule.action.indent === "indent" || rule.action.indent === "indentOutdent";
  }
  if (CONFIGS[language]!.brackets.some(([open]) => beforeText.trimEnd().endsWith(open))) return true;
  const next = line < lines.length ? lineStart(line + 1) : start;
  if (languages[next] !== at(0)) return false;
  return new RegExp(CONFIGS[DOCUMENT_LANGUAGE]!.indentationRules.increaseIndentPattern).test(beforeText);
}

const TOP_LEVEL = [
  "scene name",
  "branch name",
  "function f()",
  "local function f(a, b)",
  "type function f(a, b)",
  "export type function f(a, b)",
  "local greet = function()",
  "local greet = function(a, b)",
  "function f(callback: () -> ())",
];

const BRACE = [
  "define Hero {",
  "define character.companion {",
  "define character.Hero as Actor {",
  "layout sheet {",
  "override style.list {",
  "replace component card(title) {",
  "define animation.fade {",
  "define theme.label {",
  "define morph.blink {",
  "define character.hero {",
  "define character.O as companion {",
  "define Lamp {",
];

const NARRATIVE = ["if x then", "for i = 1, 3 do", "while x do", "local callback = ready and function(value)"];

const closeOf = (header: string) => (header.endsWith("{") ? "}" : "end");
const bodyOf = (header: string) =>
  header.endsWith("{") ? "  color = red" : header.startsWith("scene") || header.startsWith("branch") ? "  Hello." : header.startsWith("define") ? "  x = 1" : "  return 1";

const CASES: [label: string, source: string, line: number][] = [
  ...[...TOP_LEVEL, ...BRACE].flatMap((header): [string, string, number][] => [
    [`\`${header}\` with its close directly below`, `${header}\n${closeOf(header)}\n`, 1],
    [`\`${header}\` with a body line directly below`, `${header}\n${bodyOf(header)}\n${closeOf(header)}\n`, 1],
    [`\`${header}\` as the document's last line`, `scene s\n  Hello.\nend\n${header}`, 4],
  ]),
  ...NARRATIVE.flatMap((header): [string, string, number][] => [
    [`\`${header}\` with its end directly below`, `scene s\n  ${header}\n  end\nend\n`, 2],
    [`\`${header}\` with a body line directly below`, `scene s\n  ${header}\n    Hello.\n  end\nend\n`, 2],
  ]),
];

const COMMENTED_MARKS = ["GUIDE:", "$:", "@place:"].flatMap((mark) =>
  ["", " //", " // note: later", " /* note */", "/* one */ /* two */ // three"].map((comment) => `${mark}${comment}`),
);

const PROSE: [line: string, source: string, row: number][] = [
  ["GUIDE: Hello. // note", "scene s\n  GUIDE: Hello. // note\nend\n", 2],
  ["GUIDE: /* note */ Hello.", "scene s\n  GUIDE: /* note */ Hello.\nend\n", 2],
  ["See http://example.com", "scene s\n  See http://example.com\nend\n", 2],
  ["What should I do", "scene s\n  What should I do\n  Then.\nend\n", 2],
  ["We reached a new branch", "scene s\n  We reached a new branch\nend\n", 2],
  ["  if a then", "function f()\n  if a then\nscene s\n  Hello.\nend\n", 2],
];

describe("Enter at the end of a line, read as VS Code reads it: Enter rules by the cursor's language, then indentation only when the next line starts in the same language", () => {
  describe.each([
    ["vscode-textmate", vscodeLanguagesPerPosition],
    ["the tree's language reader", async (source: string) => treeLanguagesPerPosition(source)],
  ])("%s", (_engine, languagesOf) => {
    it.each(CASES)("indents after %s", async (_label, source, line) => {
      expect(enterIndents(source, line, await languagesOf(source))).toBe(true);
    });

    it.each(COMMENTED_MARKS)("indents after `%s`", async (line) => {
      const source = `scene s\n  ${line}\nend\n`;
      expect(enterIndents(source, 2, await languagesOf(source))).toBe(true);
    });

    it.each(PROSE)("keeps the indentation after `%s`", async (_line, source, row) => {
      expect(enterIndents(source, row, await languagesOf(source))).toBe(false);
    });
  });
});
