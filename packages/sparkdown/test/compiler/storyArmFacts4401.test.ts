import { describe, expect, test } from "vitest";
import { LUAU_LINT_CODES } from "../../src/compiler/lint/collectLuauLints";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";

const LINTS = new Set<string>(LUAU_LINT_CODES);

const lints = (script: string) =>
  diagnoseDetailed(script)
    .filter(({ code }) => LINTS.has(String(code)))
    .map(({ code, message, range }) => ({ code, message, line: range!.start.line + 1, from: range!.start.character, to: range!.end.character }));

const byText = (script: string): string[] => {
  const lines = script.split("\n");
  return lints(script).map(({ code, message, line, from, to }) => {
    const text = lines[line - 1]!;
    return `${code} ${text.slice(from, to)} [${text.trim()}] ${message.replace(/line (\d+)/, (_, at) => `[${lines[Number(at) - 1]!.trim()}]`)}`;
  });
};

const indented = (text: string, by = 2) => text.replace(/^(?=.)/gm, " ".repeat(by));

type Place = (body: string) => string;

const block = (head: string, bar: string, otherBar: string): Place => (body) => `${head}\n${bar}\n${indented(body)}\n${otherBar}\n  Two.\nend`;
const IF: Place = (body) => `if true then\n${indented(body)}\nend`;
const LOOP: Place = (body) => `for i = 1, 2 do\n${indented(body)}\nend`;
const CHOICE: Place = (body) => `choose\n  * A\n${indented(body, 4)}\nend`;
const BRANCH: Place = (body) => `First.\nend\n\nscene other\nbranch side\n${indented(body)}`;
const QUEUE = block("queue", "|", "|");
const MATCH = block("match 1", "| 1 =>", "| other =>");
const within = (outer: Place, inner: Place): Place => (body) => outer(inner(body));

const PLACES: Record<string, Place> = {
  "a match": MATCH,
  "a queue": QUEUE,
  "a cycle": block("cycle", "|", "|"),
  "a chain": block("chain", "|", "|"),
  "a shuffle": block("shuffle", "|", "|"),
  "a plural": block("plural 1", "| one =>", "| other =>"),
  "a second arm": (body) => `queue\n|\n  Two.\n|\n${indented(body)}\nend`,
  "an arm in an arm": within(QUEUE, MATCH),
  "an arm in an `if`": within(IF, QUEUE),
  "an `if` in an arm": within(QUEUE, IF),
  "an arm in a loop": within(LOOP, QUEUE),
  "an arm in a choice's body": within(CHOICE, QUEUE),
  "a choice's body in an arm": within(QUEUE, CHOICE),
  "an arm in a branch": (body) => `${BRANCH(QUEUE(body))}\nend`,
};

const SHADOW = "function hides()\n  local own = 2\n  return own\nend\n\n";
const CALL = "Last {hides()}.";
const TOTAL = "function f()\n  total = 1\n  return total\nend\n\n";
const shadows = (line: string) => `LocalShadow own [local own = 2] Variable 'own' shadows a global variable used at [${line}]`;
const usedInF = "GlobalUsedAsLocal total [total = 1] Global 'total' is only used in the enclosing function 'f'; consider changing it to local";

interface Case {
  before?: string;
  body: string;
  expected: string[];
}

const CASES: Record<string, Case> = {
  "a local that its story text reads": { body: `& local own = 1\nShown {own}.\n${CALL}`, expected: [] },
  "a local that a statement reads": { body: `& local own = 1\n& print(own)\n${CALL}`, expected: [] },
  "a local that a closure reads": { body: `& local own = 1\n& local g = function() return own end\nShown {g()}.\n${CALL}`, expected: [] },
  "a local that a block inside reads": { body: `& local own = 1\nif own == 1 then\n  Shown {own}.\nend\n${CALL}`, expected: [] },
  "a local that an arm inside reads": { body: `& local own = 1\nqueue\n|\n  & print(own)\n  Shown {own}.\nend\n${CALL}`, expected: [] },
  "a local of the scene around it": { before: "& local own = 1", body: `& own = 2\n& print(own)\nShown {own}.\n${CALL}`, expected: [] },
  "story text that reads the name before the local": { body: `Early {own}.\n& local own = 1\n${CALL}`, expected: [shadows("Early {own}.")] },
  "a statement that reads the name before the local": { body: `& print(own)\n& local own = 1\n${CALL}`, expected: [shadows("& print(own)")] },
  "a global that the lines read": { body: `& print(own)\n${CALL}`, expected: [shadows("& print(own)")] },
  "a local beside a function's global": { body: "& local s = 2\nShown {s}{f()}.", expected: [usedInF] },
  "a changed store beside a function's global": { body: "& hp = hp + 1\nShown {hp}{f()}.", expected: [usedInF] },
  "an assignment to a function's global": { body: "& total = 2\nShown {f()}.", expected: [] },
  "a story read of a function's global": { body: "Shown {total}{f()}.", expected: [] },
  "a call to a function": { body: "& f()", expected: [usedInF] },
  "an assignment to a built-in": {
    body: "& print = 1",
    expected: ["BuiltinGlobalWrite print [& print = 1] Built-in global 'print' is overwritten here; consider using a local or changing the name"],
  },
  "an assignment to a local that is named like a function's global": { before: "& local total = 1", body: "& total = 2\nShown {f()}.", expected: [usedInF] },
  "an assignment to a local that is named like a built-in": { before: "& local print = 1", body: `& print = 2\nShown {print}.\n${CALL}`, expected: [] },
};

const functionsOf = (body: string) => `${body.includes("f()") ? TOTAL : ""}${body.includes(CALL) ? SHADOW : ""}`;
const scriptOf = ({ before, body }: Case, place: Place) => {
  return `store hp = 1\n${functionsOf(body)}scene start\n${indented(place(before ? `${before}\n${body}` : body))}\nend\n`;
};
const nestedScriptOf = ({ before, body }: Case, place: Place) => `${functionsOf(body)}scene start\n${indented(`if true then\n  ${before}\n${indented(place(body))}\nend`)}\nend\n`;

describe("a name in an arm of a scene's alternator counts as one in an `if`", () => {
  test.each(Object.entries(CASES))("%s, in an `if`", (_name, found) => {
    expect(byText(scriptOf(found, IF))).toEqual(found.expected);
  });

  describe.each(Object.entries(PLACES))("in %s", (_place, place) => {
    test.each(Object.entries(CASES))("%s", (_name, found) => {
      expect(byText(scriptOf(found, place))).toEqual(found.expected);
    });
  });

  test.each(Object.entries(CASES))("%s, in a scene that has no `end` yet", (_name, found) => {
    const lines = found.before ? `${found.before}\n` : "";
    for (const place of [IF, QUEUE, MATCH]) {
      const body = lines + place(found.body);
      const script = `store hp = 1\n${functionsOf(found.body)}scene start\n${indented(body)}\n`;
      expect(byText(script)).toEqual(found.expected.filter((lint) => !(found.before === "& local total = 1" && lint === usedInF)));
      expect(byText(`${script}\nscene later\n  Hi.\nend\n`)).toEqual(byText(script));
    }
  });

  test.each(Object.entries(CASES).filter(([, { before }]) => before))("%s, declared in a block around the arm", (_name, found) => {
    for (const place of [IF, QUEUE, MATCH]) expect(byText(nestedScriptOf(found, place))).toEqual(found.expected);
  });
});

test("one name in two arms, and one on the arm's `|` line, are locals of their arms", () => {
  const script = `${SHADOW}scene start\n  queue\n  |\n    & local own = 1\n    Shown {own}.\n  | & local own = 2\n    Shown {own}.\n  end\n  ${CALL}\nend\n`;
  expect(byText(script)).toEqual([]);
});

describe("a local that shadows a global names the line that reads the global", () => {
  const script = (after: string) => `scene start\n  match 1\n  | 1 =>\n    & local own = 1\n    Shown {own}.\n  end\n  & local f = function() local own = 2; return own end\n  After ${after}.\nend\n`;

  test("no line reads it", () => {
    expect(lints(script("{f()}"))).toEqual([]);
  });

  test("a line below the arm reads it", () => {
    expect(lints(script("{f()} {own}"))).toEqual([
      { code: "LocalShadow", message: "Variable 'own' shadows a global variable used at line 8", line: 7, from: 31, to: 34 },
    ]);
  });
});

describe("a global that only one function uses", () => {
  const script = (line: string) => `function f()\n  total = 1\n  return total\nend\n\nscene start\n  queue\n  |\n    ${line}\n    Shown {f()}.\n  end\nend\n`;

  test("is reported beside an assignment in an arm", () => {
    expect(lints(script("& local s = 2"))).toEqual([
      { code: "GlobalUsedAsLocal", message: "Global 'total' is only used in the enclosing function 'f'; consider changing it to local", line: 2, from: 2, to: 7 },
    ]);
  });

  test("is not reported beside a line in an arm that cannot be read", () => {
    expect(lints(script("& local s ="))).toEqual([]);
    expect(lints(script("& local s = 2 +"))).toEqual([]);
  });
});
