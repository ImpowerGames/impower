import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { callingForm, endsBut, endsWritten, expanded, patternEndsInOrder } from "./grammarSource";

type Patterns = { include: string }[];
const repository = GRAMMAR_DEFINITION.repository as unknown as Record<
  string,
  { patterns?: Patterns; begin?: string; beginCaptures?: unknown; end?: string; endCaptures?: unknown }
>;

describe("the two reassignment rules", () => {
  const luau = repository["LuauReassignment"]!;
  const narrative = repository["LuauSparkdownReassignment"]!;

  test("share their begin and captures, except the Luau rule's target list that ends its line and its spaces and comments around a method's colon", () => {
    const begins = (targets: string, after: string) => callingForm(expanded(`({{WS}}*)({{LUAU_IDENTIFIER}}(?:${targets})*)(?={{LUAU_LINE_TRIVIA_AHEAD}}(?:${after}))`));
    const part = "{{LUAU_LINE_TRIVIA_AHEAD}}{{LUAU_REASSIGNMENT_LISTED_PART}}";
    const operator = "{{LUAU_ASSIGNMENT_OPERATORS}}";
    expect(callingForm(narrative.begin!)).toBe(begins(`${part}|(?:[:]{{LUAU_IDENTIFIER}}{{LUAU_REASSIGNMENT_CALLS}})+{{LUAU_LINE_TRIVIA_AHEAD}}{{LUAU_REASSIGNMENT_FIELD}}`, operator));
    expect(callingForm(luau.begin!)).toBe(
      begins(`{{LUAU_LINE_TRIVIA_AHEAD}}(?:{{LUAU_REASSIGNMENT_LISTED_PART}}|(?:[:]{{LUAU_LINE_TRIVIA_AHEAD}}{{LUAU_IDENTIFIER}}{{LUAU_REASSIGNMENT_CALLS}}{{LUAU_LINE_TRIVIA_AHEAD}})+{{LUAU_REASSIGNMENT_FIELD}})`, `${operator}|,{{LUAU_LINE_TRIVIA_AHEAD}}{{LUAU_LINE_END_OR_COMMENT_TO_IT}}`),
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
