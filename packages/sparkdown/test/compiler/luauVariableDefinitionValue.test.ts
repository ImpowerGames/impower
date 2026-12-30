import { describe, expect, test } from "vitest";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { patternEnds, readGrammarSource } from "./grammarSource";

type Patterns = { include: string }[];
const repository = GRAMMAR_DEFINITION.repository as unknown as Record<
  string,
  { patterns?: Patterns; begin?: string; beginCaptures?: unknown; end?: string }
>;

const variables = GRAMMAR_DEFINITION.variables as unknown as Record<string, string>;

const expanded = (name: string): string =>
  variables[name]!.replace(/\{\{(\w+)\}\}/g, (_, inner: string) => expanded(inner));

describe("LuauVariableDefinitionValue", () => {
  test("excludes return statements, substitutes functions for declarations and `...` for keywords", () => {
    const expressions = repository["LuauExpression"]!.patterns!;
    expect(expressions).toContainEqual({ include: "#LuauReturnStatement" });
    const expected = expressions.filter((p) => p.include !== "#LuauReturnStatement").map((p) =>
      p.include === "#LuauExpressionDeclarations"
        ? { include: "#LuauFunctionDefinition" }
        : p.include === "#LuauKeyword"
          ? { include: "#LuauUnitKeywords" }
          : p,
    );
    expect(repository["LuauVariableDefinitionValue"]!.patterns).toEqual(expected);
    expect(repository["LuauVariableDefinitionValue"]!.patterns).not.toContainEqual({ include: "#LuauReturnStatement" });
  });
});

const SEPARATOR_STOP = "|(?=[^\\S\\n\\r]*[|])";
const endsWritten = (...written: string[]): string[] =>
  written.flatMap((pattern) => patternEnds(pattern.replace(/\{\{(\w+)\}\}/g, (_, name: string) => expanded(name))));

const endsBut = (rule: { end?: string }, own: string[]): string[] => {
  const ends = patternEnds(rule.end!);
  expect(ends).toEqual(expect.arrayContaining(own));
  return ends.filter((end) => !own.includes(end));
};

const bounded = (p: { include: string }) => {
  const twin = `LuauSparkdownExplicit${p.include.slice("#Luau".length)}`;
  return repository[twin] ? { include: `#${twin}` } : p;
};

describe("the two declaration rules", () => {
  test("share their begin but for the modifier's shape and the comments after it, and their captures but for the comment; the Luau one ends before a `|`, and the narrative one before an `&` and the next statement on its line", () => {
    const luau = repository["LuauVariableDefinition"]!;
    const narrative = repository["LuauSparkdownVariableDefinition"]!;
    const ws = "([^\\S\\n\\r]*)";
    const start = expanded("LUAU_NAME_START");
    const end = expanded("LUAU_NAME_END");
    expect(luau.begin!.startsWith(`${ws}((?:local${end}|(?:(?:(?:store|const)${end})(?:(?=`)).toBe(true);
    expect(luau.begin!.endsWith(`)${ws}`)).toBe(true);
    expect(narrative.begin!.startsWith(`${ws}(${start}(?:store|local|const)${end})${end}${ws.slice(0, -1)}`)).toBe(true);
    expect(narrative.begin!.endsWith(")*)")).toBe(true);
    const captures = (rule: typeof luau) => rule.beginCaptures as Record<string, { patterns: Patterns }>;
    expect({ ...captures(narrative), 3: { ...captures(narrative)[3], patterns: captures(narrative)[3]!.patterns.slice(1) } }).toEqual(
      captures(luau),
    );
    expect(captures(narrative)[3]!.patterns[0]).toEqual({ include: "#LuauComment" });
    const written = readGrammarSource().repository;
    const [luauEnd, narrativeEnd] = [written["LuauVariableDefinition"].end, written["LuauSparkdownVariableDefinition"].end];
    expect(narrativeEnd).toContain("(?=^|{{WS}}*(?:$|[&;)\\]}]))");
    expect(narrativeEnd).toContain("(?={{WS}}+{{LUAU_STORY_STATEMENT_START}})");
    expect(narrativeEnd).toContain("(?={{WS}}*{{LUAU_DECLARATION_STOP}})");
    expect(luauEnd).toContain("(?=^|$|[;)\\]}])");
    expect(luauEnd).toContain("(?={{LUAU_DECLARATION_STOP}})");
    expect(luauEnd).not.toContain("LUAU_STORY_");
    expect(luau.end!.endsWith(SEPARATOR_STOP)).toBe(true);
    expect(narrative.end!).not.toContain(SEPARATOR_STOP);
  });
});

describe("the narrative assignment rules", () => {
  test("a narrative name assignment is the Luau one but for its operation, its end at a later line's first token, its stop before an `&` and the line break a bare target carries", () => {
    const luau = repository["LuauVariableAssignment"]!;
    const narrative = repository["LuauSparkdownVariableAssignment"]!;
    expect(patternForm(narrative.begin!)).toBe(patternForm(luau.begin!));
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
    expect(luau.patterns![0]).toEqual({ include: "#LuauTargetLineBreak" });
    expect(
      luau.patterns!.slice(1).map((p) => p.include === "#LuauAssignmentOperation" ? { include: "#LuauSparkdownAssignmentOperation" } : bounded(p)),
    ).toEqual(narrative.patterns);
    const luauOwn = endsWritten("(?!\\G)$", "{{LUAU_AT_LATER_LINE_TOKEN}}", "(?=[,;)\\]}])");
    const narrativeOwn = endsWritten(
      "(?=$)", "(?=[,;)\\]}&])", "(?<=\\]=*\\]{{WS}}*)(?={{LUAU_STATEMENT_CODE_AHEAD}})", "{{LUAU_DIVERT_AFTER_VALUE}}",
    );
    expect(endsBut(narrative, narrativeOwn)).toEqual(endsBut(luau, luauOwn));
  });

  test("a narrative assignment operation is the Luau one without the line break and its ends, with an end at every line's start where the Luau one reads on at an operator, and with a stop before an `&`", () => {
    const luau = repository["LuauAssignmentOperation"]!;
    const narrative = repository["LuauSparkdownAssignmentOperation"]!;
    expect(patternForm(narrative.begin!)).toBe(patternForm(luau.begin!));
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
    expect(luau.patterns!.filter((p) => p.include !== "#LuauAssignmentLineBreak").map(bounded)).toEqual(narrative.patterns);
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauAssignmentLineBreak");
    const luauOwn = endsWritten(
      "(?=$|{{LUAU_LINE_COMMENT_START}}){{LUAU_PAST_ASSIGNMENT_OPERATOR}}", "{{LUAU_AT_LATER_LINE_TOKEN}}", "(?=[,;)\\]}|])",
    );
    const narrativeOwn = endsWritten("(?=$)", "(?=^)", "(?=[,;)\\]}&|])", "{{LUAU_DIVERT_AFTER_VALUE}}");
    expect(endsBut(narrative, narrativeOwn)).toEqual(endsBut(luau, luauOwn));
  });
});
