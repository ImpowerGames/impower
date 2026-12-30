import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { withoutDivertStop } from "./grammarSource";

type Patterns = { include: string }[];
const repository = GRAMMAR_DEFINITION.repository as unknown as Record<
  string,
  { patterns?: Patterns; begin?: string; beginCaptures?: unknown; end?: string; endCaptures?: unknown }
>;

describe("the two reassignment rules", () => {
  const luau = repository["LuauReassignment"]!;
  const narrative = repository["LuauSparkdownReassignment"]!;

  test("share their begin and captures, except the Luau rule's target list that ends its line and its spaces around a method's colon", () => {
    const method = (begin: string) => begin.replaceAll("[^\\S\\n\\r]*[:][^\\S\\n\\r]*", "[:]");
    expect(method(luau.begin!)).not.toBe(luau.begin!);
    expect(method(narrative.begin!)).toBe(narrative.begin!);
    const narrativeStart = narrative.begin!.slice(0, -2);
    expect(narrative.begin!.endsWith("))")).toBe(true);
    expect(method(luau.begin!).startsWith(`${narrativeStart}|`)).toBe(true);
    expect(luau.begin!.endsWith("))")).toBe(true);
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
  });

  test("share their content, except the Luau rule's comma line break, comment at a later line's start and assignment operation, and the bounded values", () => {
    const bounded = (p: { include: string }) => {
      const twin = `LuauSparkdownExplicit${p.include.slice("#Luau".length)}`;
      return repository[twin] ? { include: `#${twin}` } : p;
    };
    expect(
      luau.patterns!
        .filter((p) => !["#LuauCommaLineBreak", "#LuauLineStartTypeTrailingBlockComment"].includes(p.include))
        .map((p) => p.include === "#LuauAssignmentOperation" ? { include: "#LuauSparkdownAssignmentOperation" } : bounded(p)),
    ).toEqual(narrative.patterns);
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauCommaLineBreak");
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauAssignmentOperation");
  });

  test("share their end, except the Luau rule's line-start statement end and stop before a `|`, and the narrative rule's stops before a divert and an `&` and its own reading of a comment's closing brackets", () => {
    const statementMarkStop = "|(?=[^\\S\\n\\r]*[&])";
    const commentClose = narrative.end!.slice(0, narrative.end!.indexOf(`|${luau.end!.slice(0, 80)}`));
    expect(commentClose.startsWith(String.raw`((?:\]=*\](?!`)).toBe(true);
    expect(luau.end!).not.toContain(commentClose);
    expect(narrative.endCaptures).toEqual({ 1: { patterns: [{ include: "#LuauSparkdownCommentClose" }] } });
    expect(luau.endCaptures).toBeUndefined();
    const narrativeEnd = withoutDivertStop(narrative.end!.slice(commentClose.length + 1));
    expect(narrativeEnd.endsWith(statementMarkStop)).toBe(true);
    expect(luau.end!).not.toContain(statementMarkStop);
    expect(luau.end!.startsWith(`${narrativeEnd.slice(0, -statementMarkStop.length)}|(?<=^`)).toBe(true);
    const separatorStop = "|(?=[^\\S\\n\\r]*[|])";
    expect(luau.end!.endsWith(separatorStop)).toBe(true);
    expect(narrative.end!).not.toContain(separatorStop);
  });
});

describe("LUAU_LIST_LINE_START_STATEMENT", () => {
  const variables = GRAMMAR_DEFINITION.variables as unknown as Record<string, string>;

  test("includes what ends a declaration and what begins a statement line", () => {
    const list = variables["LUAU_LIST_LINE_START_STATEMENT"]!;
    expect(list).toContain("{{LUAU_DECLARATION_STOP}}");
    expect(list).toContain("{{LUAU_STATEMENT_LINE_START}}");
  });

  test("reaches the Luau reassignment's end with the statements #1147's review found missing", () => {
    const end = repository["LuauReassignment"]!.end!;
    for (const token of ["goto", "continue", "elseif", "define", "[:][:]"]) {
      expect(end).toContain(token);
    }
  });
});
