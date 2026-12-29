import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { readGrammarSource, withoutDivertStop } from "./grammarSource";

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
const CLOSERS = "[,;)\\]}])";
const NARRATIVE_CLOSERS = "[,;)\\]}&])";
const ASSIGNMENT_CLOSERS = CLOSERS.replace("}", "}|");
const NARRATIVE_ASSIGNMENT_CLOSERS = NARRATIVE_CLOSERS.replace("&", "&|");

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
    expect(narrative.begin).toBe(luau.begin);
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
    expect(luau.patterns![0]).toEqual({ include: "#LuauTargetLineBreak" });
    expect(
      luau.patterns!.slice(1).map((p) => p.include === "#LuauAssignmentOperation" ? { include: "#LuauSparkdownAssignmentOperation" } : bounded(p)),
    ).toEqual(narrative.patterns);
    expect(narrative.end!).toContain(NARRATIVE_CLOSERS);
    const narrativeEnd = withoutDivertStop(narrative.end!).replace(NARRATIVE_CLOSERS, CLOSERS);
    const afterComment = narrativeEnd.lastIndexOf("|(?<=\\]=*\\][^\\S\\n\\r]*)");
    expect(afterComment).toBeGreaterThan(0);
    const lineEnd = "|(?!\\G)$";
    expect(luau.end!).toContain(lineEnd);
    const luauEnd = luau.end!.replace(lineEnd, "").replace("(?=^|[^", "(?=^|$|[^");
    expect(luauEnd.startsWith(`${narrativeEnd.slice(0, afterComment)}|(?<=^`)).toBe(true);
  });

  test("a narrative assignment operation is the Luau one without the line break and its ends, with an end at every line's start where the Luau one reads on at an operator, and with a stop before an `&`", () => {
    const luau = repository["LuauAssignmentOperation"]!;
    const narrative = repository["LuauSparkdownAssignmentOperation"]!;
    const narrativeEnd = withoutDivertStop(narrative.end!);
    expect(narrative.begin).toBe(luau.begin);
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
    expect(luau.patterns!.filter((p) => p.include !== "#LuauAssignmentLineBreak").map(bounded)).toEqual(narrative.patterns);
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauAssignmentLineBreak");
    const lineEnds = "(?=$|^|";
    const at = narrativeEnd.indexOf(lineEnds);
    expect(at).toBeGreaterThan(0);
    const closers = narrativeEnd.indexOf(NARRATIVE_ASSIGNMENT_CLOSERS, at);
    expect(closers).toBeGreaterThan(at);
    const sameLineEnds = narrativeEnd.slice(at + lineEnds.length, closers);
    const luauGroup = `${narrativeEnd.slice(0, at)}(?=${sameLineEnds}${ASSIGNMENT_CLOSERS}`;
    expect(luau.end!.slice(0, luauGroup.length)).toBe(luauGroup);
    const laterLineToken = `|(?<=^[^\\S\\n\\r]*)(?!${/\(\?=(.*)\)$/.exec(luau.begin!)![1]})`;
    expect(luau.end!.slice(luauGroup.length)).toContain(laterLineToken);
    expect(narrativeEnd).not.toContain(laterLineToken);
    expect(luau.end!.endsWith(narrativeEnd.slice(closers + NARRATIVE_ASSIGNMENT_CLOSERS.length))).toBe(true);
  });
});
