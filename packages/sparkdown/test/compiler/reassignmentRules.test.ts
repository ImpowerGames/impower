import { describe, expect, test } from "vitest";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { endsBut, endsWritten, expanded, patternEndsInOrder } from "./grammarSource";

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
    const begins = (targets: string, after: string) => patternForm(expanded(`({{WS}}*)(${targets})(?={{WS}}*(?:${after}))`));
    const operator = "{{LUAU_ASSIGNMENT_OPERATORS}}";
    expect(method(luau.begin!)).not.toBe(luau.begin!);
    expect(method(narrative.begin!)).toBe(narrative.begin!);
    expect(patternForm(narrative.begin!)).toBe(begins("{{LUAU_STORY_REASSIGNMENT_TARGETS}}", operator));
    expect(patternForm(method(luau.begin!))).toBe(
      begins("{{LUAU_STORY_REASSIGNMENT_TARGETS}}", `${operator}|,{{WS}}*{{LUAU_LINE_END_OR_COMMENT}}`),
    );
    expect(narrative.beginCaptures).toEqual(luau.beginCaptures);
  });

  test("share their content, except the Luau rule's comma line break, comment at a later line's start, unfinished picture's path and assignment operation, and the bounded values", () => {
    const bounded = (p: { include: string }) => {
      const twin = `LuauSparkdownExplicit${p.include.slice("#Luau".length)}`;
      return repository[twin] ? { include: `#${twin}` } : p;
    };
    expect(
      luau.patterns!
        .filter((p) => !["#LuauCommaLineBreak", "#LuauLineStartTypeTrailingBlockComment", "#LuauUnfinishedPictureAccessPath"].includes(p.include))
        .map((p) => p.include === "#LuauAssignmentOperation" ? { include: "#LuauSparkdownAssignmentOperation" } : bounded(p)),
    ).toEqual(narrative.patterns);
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauCommaLineBreak");
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauUnfinishedPictureAccessPath");
    expect(luau.patterns!.map((p) => p.include)).toContain("#LuauAssignmentOperation");
  });

  test("share their end, except the word each ends at right after a value, the Luau rule's line-start statement end and stop before a `|`, and the narrative rule's stops before a divert and an `&` and its own reading of a comment's closing brackets, which comes first", () => {
    expect(narrative.endCaptures).toEqual({ 1: { patterns: [{ include: "#LuauSparkdownCommentClose" }] } });
    expect(luau.endCaptures).toBeUndefined();
    const luauOwn = endsWritten("(?<=^{{WS}}*)(?={{LUAU_LIST_LINE_START_STATEMENT}})", "(?={{WS}}*[|])", "{{LUAU_STATEMENT_GLUED_TO_VALUE}}");
    const commentClose = endsWritten("({{LUAU_COMMENT_CLOSE_BEFORE_CODE}})");
    const narrativeOwn = [...commentClose, ...endsWritten("{{LUAU_DIVERT_AFTER_VALUE}}", "{{LUAU_STORY_STATEMENT_AFTER_TYPE}}", "(?={{WS}}*[&])")];
    expect(patternEndsInOrder(narrative.end!).slice(0, 1)).toEqual(commentClose);
    expect(endsBut(narrative, narrativeOwn)).toEqual(endsBut(luau, luauOwn));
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
