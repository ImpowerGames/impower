import { describe, expect, test } from "vitest";
import { LUAU_LINT_CODES } from "../../src/compiler/lint/collectLuauLints";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";

const LINTS = new Set<string>(LUAU_LINT_CODES);

interface Found {
  code: string;
  line: number;
  from: number;
  to: number;
  message: string;
}

const lints = (script: string): Found[] =>
  diagnoseDetailed(script)
    .filter(({ code }) => LINTS.has(String(code)))
    .map(({ code, message, range }) => ({ code: String(code), line: range!.start.line, from: range!.start.character, to: range!.end.character, message }));

const indented = (text: string, by: number) => text.replace(/^(?=.)/gm, " ".repeat(by));
const scene = (body: string) => `store hp = 1\nstore mp = 1\nscene start\n${indented(body, 2)}\nend\n`;
const BODY_LINE = 3;

interface Place {
  wrap: (body: string) => string;
  line: number;
  indent: number;
}

const block = (head: string, bar: string, otherBar: string): Place => ({
  wrap: (body) => `${head}\n${bar}\n${indented(body, 2)}\n${otherBar}\n  Two.\nend`,
  line: 2,
  indent: 2,
});

const within = (outer: Place, inner: Place): Place => ({
  wrap: (body) => outer.wrap(inner.wrap(body)),
  line: outer.line + inner.line,
  indent: outer.indent + inner.indent,
});

const IF: Place = { wrap: (body) => `if true then\n${indented(body, 2)}\nend`, line: 1, indent: 2 };
const LOOP: Place = { wrap: (body) => `for i = 1, 2 do\n${indented(body, 2)}\nend`, line: 1, indent: 2 };
const CHOICE: Place = { wrap: (body) => `choose\n  * A\n${indented(body, 4)}\nend`, line: 2, indent: 4 };
const BRANCH: Place = { wrap: (body) => `First.\nend\n\nscene other\nbranch side\n${indented(body, 2)}\nend`, line: 5, indent: 2 };
const QUEUE = block("queue", "|", "|");
const MATCH = block("match 1", "| 1 =>", "| 2 =>");
const SECOND_ARM: Place = { wrap: (body) => `queue\n|\n  Two.\n|\n${indented(body, 2)}\nend`, line: 4, indent: 2 };

const PLACES: Record<string, Place> = {
  "a match": MATCH,
  "a queue": QUEUE,
  "a cycle": block("cycle", "|", "|"),
  "a chain": block("chain", "|", "|"),
  "a shuffle": block("shuffle", "|", "|"),
  "a plural": block("plural 1", "| one =>", "| other =>"),
  "a second arm": SECOND_ARM,
  "an arm in an arm": within(QUEUE, MATCH),
  "an arm in an `if`": within(IF, QUEUE),
  "an `if` in an arm": within(QUEUE, IF),
  "an arm in a loop": within(LOOP, QUEUE),
  "an arm in a choice's body": within(CHOICE, QUEUE),
  "a choice's body in an arm": within(QUEUE, CHOICE),
  "an arm in a branch": within(BRANCH, QUEUE),
};

const STATEMENTS: Record<string, { body: string; codes: string[] }> = {
  "a name declared twice": { body: "& local a, a = 1, 2\nShown {a}.", codes: ["DuplicateLocal"] },
  "too many values": { body: "& local b, c = 1, 2, 3\nShown {b}{c}.", codes: ["UnbalancedAssignment"] },
  "too few values": { body: "& hp, mp = 1\nShown {hp}{mp}.", codes: ["UnbalancedAssignment"] },
  "statements after others": {
    body: "& local x = 1\nShown {x}.\n& local a, a = 1, 2\n& local b, c = 1, 2, 3\nShown {a}{b}{c}.",
    codes: ["DuplicateLocal", "UnbalancedAssignment"],
  },
  "two statements on a line": { body: "& print(1) print(2)", codes: ["SameLineStatement"] },
  "a statement that is not indented": { body: "& print(\n1\n)", codes: ["MultiLineStatement"] },
  "a function declared twice": { body: "& local function g() end\n& local function g() end\n& g()", codes: ["DuplicateFunction"] },
  "a condition written twice": { body: "& if hp == 1 then print(1) elseif hp == 1 then print(2) end", codes: ["DuplicateCondition"] },
  "a loop that runs the wrong way": { body: "& for i = 3, 1 do print(i) end", codes: ["ForRange"] },
  "a story loop that runs the wrong way": { body: "for i = 3, 1 do\n  I {i}.\nend", codes: ["ForRange"] },
  "a library call": { body: "& local s = string.format('%y', 1)\nShown {s}.", codes: ["FormatString"] },
  "a table's field written twice": { body: "& local t = { b = 1, b = 2 }\nShown {t.b}.", codes: ["TableLiteral"] },
  "a comparison's precedence": { body: "& local t = not hp == 1\nShown {t}.", codes: ["ComparisonPrecedence"] },
  "an `and nil or`": { body: "& local t = hp and nil or 1\nShown {t}.", codes: ["MisleadingAndOr"] },
  "a function's body": {
    body: "& local f = function(x)\n    const a, a = 1, 2\n    local z\n    return z\n  end\nShown {f(1)}.",
    codes: ["LocalUnused", "LocalUnused", "DuplicateLocal", "UninitializedLocal"],
  },
  "an arm in a function": {
    body: "& local f = function(x)\n    match x\n    | 1 =>\n      local a, a = 1, 2\n      return a\n    end\n  end\nShown {f(1)}.",
    codes: ["LocalUnused", "DuplicateLocal", "ImplicitReturn"],
  },
  "the options of a menu": { body: "choose\n  * A\n    & local a, a = 1, 2\n    Shown {a}.\nend", codes: ["DuplicateLocal"] },
};

const bodyIn = (place: Place, body: string) =>
  lints(scene(place.wrap(body))).map(({ message, ...found }) => ({
    ...found,
    line: found.line - BODY_LINE - place.line,
    from: found.from - place.indent,
    to: found.to - place.indent,
    message: message.replace(/\bline (\d+)/, (_, line) => `line ${Number(line) - BODY_LINE - place.line}`).replace(/\bcolumn (\d+)/, (_, column) => `column ${Number(column) - place.indent}`),
  }));

describe("a line in an arm of a scene's alternator is linted as one in an `if`", () => {
  test.each(Object.entries(STATEMENTS))("%s, in an `if`", (_name, { body, codes }) => {
    expect(bodyIn(IF, body).map(({ code }) => code)).toEqual(codes);
  });

  describe.each(Object.entries(PLACES))("in %s", (_place, place) => {
    test.each(Object.entries(STATEMENTS))("%s", (_name, { body }) => {
      expect(bodyIn(place, body)).toEqual(bodyIn(IF, body));
    });
  });
});

test("the two warnings on an arm's lines, with their places and words", () => {
  const script = (line: string) => `scene start\nmatch 1\n| 1 =>\n  ${line}\nend\nend\n`;
  expect(lints(script("& local a, a = 1, 2\n  Shown {a}."))).toEqual([
    { code: "DuplicateLocal", line: 3, from: 13, to: 14, message: "Variable 'a' already defined on column 11" },
  ]);
  expect(lints(script("& local b, c = 1, 2, 3\n  Shown {b}{c}."))).toEqual([
    { code: "UnbalancedAssignment", line: 3, from: 4, to: 24, message: "Assigning 3 values to 2 variables leaves some values unused" },
  ]);
});

describe("lines that are right get no warning", () => {
  test.each([
    ["a statement over several lines, on the arm's `|` line", "queue\n| & print(\n    1\n  )\n| & local t = {\n    a = 1,\n  }\n  Shown {t.a}.\nend"],
    ["a statement over several lines, on a line of its own", "queue\n|\n  & print(\n    1\n  )\n|\n  Two.\nend"],
    ["an alternator as a value", "queue\n|\n  & local v = cycle\n    | 1\n    | 2\n  end\n  Shown {v}.\n|\n  Two.\nend"],
    ["a semicolon or a mark between two statements", "queue\n| & hp = 1; print(hp)\n|\n  & print(1); print(2)\n  & print(1) & print(2)\nend"],
    ["one name in two arms", "queue\n|\n  & local a = 1\n  & local function g() end\n  & g()\n  Shown {a}.\n|\n  & local a = 2\n  & local function g() end\n  & g()\n  Shown {a}.\nend"],
    ["a call that returns many values, or a last `nil`", "queue\n|\n  & local a, b = math.modf(1.5)\n  & local c, d = 1, nil\n  Shown {a}{b}{c}{d}.\nend"],
    ["story text", "queue\n|\n  Take a, a and leave one, two = 1, 2, 3.\n|\n  JANE:\n    Two.\nend"],
    ["an `if` that leaves the loop around the arm", "while hp > 0 do\n  queue\n  |\n    & if hp == 1 then break elseif hp == 2 then break end\n  | Two.\n  end\nend"],
    ["arms on one line", "queue\n  | queue | One. | Two. end\nend\nIt is {queue|one|two}."],
  ])("%s", (_name, body) => {
    expect(lints(scene(body))).toEqual([]);
  });
});

test("the message for two statements on an arm's line names a remedy that silences it", () => {
  expect(lints(scene("queue\n| & hp = 1 print(hp)\nend")).map(({ message }) => message)).toEqual([
    "A new statement is on the same line; add semi-colon on previous statement to silence",
  ]);
  expect(lints(scene("queue\n| & hp = 1; print(hp)\nend"))).toEqual([]);
});

test("a statement that is broken off is left alone, and the lines around it are not", () => {
  for (const place of [IF, QUEUE]) {
    expect(bodyIn(place, "& local b, c = 1, 2, 3 +\nShown {b}{c}.\n& local a, a = 1, 2\nShown {a}.").map(({ code, line }) => `${code}@${line}`)).toEqual(["DuplicateLocal@2"]);
  }
});
