import { describe, expect, test } from "vitest";
import { KEYWORD_LINE_CODE } from "../../src/compiler/types/diagnosticTypes";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { FIRST_KEYWORD } from "../../src/compiler/syntax/storyBlocks";
import { CaseProgram } from "../corpus/CaseProgram";
import { CorpusStory } from "../corpus/CorpusStory";
import { compileScript, programSession, recordedScript, storyRun } from "../program/programHarness";

const PRELUDE = ["store n = 0", "store x = true", "define character.GUIDE {", '  name = "Guide"', "}", ""];

const OTHER = ["scene other", "  Elsewhere.", "end", ""];

const FLOWS: Record<string, (body: string[], name: string) => string[]> = {
  "a scene": (body, name) => [`scene ${name}`, ...body.map((line) => `  ${line}`), "end", ""],
  "a branch": (body, name) => [`scene ${name}`, "  -> b", "  branch b", ...body.map((line) => `    ${line}`), "  end", "end", ""],
};

const SETS: Record<string, { head: string; mark: string; last: string }> = {
  "`|`": { head: "queue", mark: "|", last: "  | Last." },
  "`=>`": { head: "match n", mark: "| 0 =>", last: "  | other => Last." },
};

const PLACES = Object.keys(FLOWS).flatMap((flow) => Object.keys(SETS).map((set) => [set, flow] as const));

const armWith = (set: string, onMark: boolean, lines: string[]): string[] => {
  const { head, mark, last } = SETS[set]!;
  const first = onMark ? [`  ${mark} ${lines[0]}`] : [`  ${mark}`, `    ${lines[0]}`];
  return [head, ...first, ...lines.slice(1).map((line) => `    ${line}`), last, "end", "Later."];
};

const scriptOf = (flow: string, bodies: string[][]) =>
  [...PRELUDE, "scene start", "  done", "end", "", ...bodies.flatMap((body, i) => FLOWS[flow]!(body, `s${i}`)), ...OTHER].join("\n");

const oneScript = (flow: string, body: string[]) => [...PRELUDE, ...FLOWS[flow]!(body, "start"), ...OTHER].join("\n");

const messageOf = ({ message }: SparkDiagnostic) => (typeof message === "string" ? message : message.value);

const problemsIn = (text: string, program: SparkProgram = compileScript(text).program) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((problem) => {
      const { start, end } = problem.range;
      const lines = text.split("\n").slice(start.line, end.line + 1);
      lines[lines.length - 1] = lines.at(-1)!.slice(0, end.character);
      const marked = lines.join("\n").slice(start.character);
      return JSON.stringify([problem.code, problem.severity, messageOf(problem), marked.replace(/\n\s*/g, "\n")]);
    })
    .sort();

const playsOf = (text: string, scenes: number) => {
  const files = new Map([["main.sd", text]]);
  const program = new CaseProgram(files);
  return Array.from({ length: scenes }, (_, i) => {
    const { beats, errors, menus } = storyRun(new CorpusStory(program, files), [], { from: `s${i}`, maxContinues: 20, maxChoices: 3 });
    return { beats, errors, menus };
  });
};

const KEYWORDS: Record<string, { lines: string[]; prose: string }> = {
  choose: { lines: ["choose", "  * One", "end"], prose: "choose wisely." },
  if: { lines: ["if x then", "  Yes.", "end"], prose: "if you dare, come in." },
  elseif: { lines: ["elseif x then"], prose: "elseif is a word, not a place." },
  else: { lines: ["else"], prose: "else we die." },
  then: { lines: ["then"], prose: "then he left." },
  for: { lines: ["for i = 1, 2 do", "  Again.", "end"], prose: "for a while, he sat." },
  while: { lines: ["while n > 0 do", "  Again.", "end"], prose: "while you wait, read." },
  do: { lines: ["do", "  Once.", "end"], prose: "do not go." },
  repeat: { lines: ["repeat", "  Once.", "until x"], prose: "repeat after me." },
  until: { lines: ["until x"], prose: "until then, we wait." },
  queue: { lines: ["queue", "  | One.", "  | Two.", "end"], prose: "queue here." },
  cycle: { lines: ["cycle", "  | One.", "  | Two.", "end"], prose: "cycle home." },
  chain: { lines: ["chain", "  | One.", "  | Two.", "end"], prose: "chain-smoking is bad." },
  shuffle: { lines: ["shuffle", "  | One.", "end"], prose: "shuffle the deck." },
  match: { lines: ["match n", "  | 0 => Zero.", "  | other => More.", "end"], prose: "match point." },
  plural: { lines: ["plural n", "  | one => One.", "  | other => More.", "end"], prose: "plural nouns are hard." },
  end: { lines: ["end"], prose: "end of story." },
  label: { lines: ["label spot"], prose: "label printers are loud." },
  done: { lines: ["done"], prose: "done with that." },
  fin: { lines: ["fin"], prose: "fin for now." },
};

const withFirst = (lines: string[], first: string) => [first, ...lines.slice(1)];

const KEYWORD_LINES = Object.values(KEYWORDS).flatMap(({ lines, prose }) => [
  lines,
  withFirst(lines, `${lines[0]} // note`),
  withFirst(lines, `${lines[0]} -- note`),
  withFirst(lines, `${lines[0]} Hello there.`),
  [prose],
  [`${prose} // note`],
  [`\\${prose}`],
]);

const ONE_LINE_BLOCKS = [
  "if x then Hello. end",
  "if x then n = 1 end",
  "for i = 1, 2 do Hello. end",
  "while n < 1 do n = 1 end",
  "do n = 1 end",
  "repeat n = n + 1 until n > 3",
  "queue | One. | Two. end",
  "shuffle cycle | One. | Two. end",
  "match n | 0 => One. | other => Two. end",
  "plural n | one => One. | other => Two. end",
  "choose * One end",
].map((line) => [line]);

const OTHER_LINES = [
  ["It rains."],
  ["It rains. // note"],
  ["// note"],
  ["/* note */"],
  ["/* note */ It rains."],
  ["/* note */ done"],
  ["/* note */ done with that."],
  ["/* note */ if x then", "  Yes.", "end"],
  ["/* note */ if x then Hello.", "end"],
  ["GUIDE: done"],
  ["GUIDE: Hello."],
  ["GUIDE:", "  do not go."],
  [":", "  done"],
  [": done"],
  ["^: Title"],
  ["$: Heading"],
  ["%: Cut"],
  ["@bar: Hello."],
  ["(softly)"],
  ["-> other"],
  ["->-> other"],
  ["<- other"],
  ["& n = 1"],
  ["& if x then n = 1 end"],
  ["local a = 1"],
  ["n = 1"],
  ["done = 1"],
  ["[[show rain]]"],
  ["[[show rain]] [[show sun]]"],
  ["[[show rain]] // note"],
  ["[[show rain]] It rains."],
  ["((play rain))"],
  ["((play rain)) # tag"],
  ["((play rain)) It rains."],
  ["[[show rain]] ((play rain))"],
  ["((play rain)) [[show rain]]"],
  ["[[show rain]] GUIDE: Hello."],
  ["[[show rain"],
  ["Done."],
  ["ending on a high note."],
  ["done_deal"],
  ["done."],
  ["done, he said."],
  ["fin."],
  ["label: thing."],
  ["label"],
  ["{x}"],
  ['{if x then "yes" else "no"}'],
  ['{queue | "a" | "b" end}'],
];

const SAME_IN_BOTH = [...KEYWORD_LINES, ...ONE_LINE_BLOCKS, ...OTHER_LINES];

const ONLY_ON_THEIR_OWN_LINE = ["scene", "branch"];

const IN_ONE_SCRIPT = 12;

describe("a line reads after an arm's mark as on a line of its own (I-4296)", () => {
  test("every keyword that a line of a scene can start with is here", () => {
    const words = FIRST_KEYWORD.source.match(/\(([a-z|]+)\)/)![1]!.split("|");
    expect(words.filter((word) => !KEYWORDS[word]).sort()).toEqual([...ONLY_ON_THEIR_OWN_LINE].sort());
  });

  describe.each(PLACES)("after %s in %s", (set, flow) => {
    test.each([
      ["alone in the arm", []],
      ["with a line below it", ["Below."]],
    ])("%s", { timeout: 240_000 }, (_name, below) => {
      for (let at = 0; at < SAME_IN_BOTH.length; at += IN_ONE_SCRIPT) {
        const lines = SAME_IN_BOTH.slice(at, at + IN_ONE_SCRIPT);
        const [marked, own] = [true, false].map((onMark) => scriptOf(flow, lines.map((arm) => armWith(set, onMark, [...arm, ...below]))));
        const label = lines.map((arm) => arm.join("\n")).join("\n\n");
        expect(problemsIn(marked!), label).toEqual(problemsIn(own!));
        expect(playsOf(marked!, lines.length), label).toEqual(playsOf(own!, lines.length));
      }
    });
  });
});

describe("what a keyword after an arm's mark does (I-4296)", () => {
  const PLAYED: [line: string, below: string[], shown: string[]][] = [
    ["done", ["Below."], []],
    ["done // note", [], []],
    ["fin", ["Below."], []],
    ["label spot", ["Below."], ["Below.", "Later."]],
    ["[[show rain]]", [], ["", "Later."]],
    ["((play rain))", [], ["", "Later."]],
    ["[[show rain]] ((play rain))", [], ["", "Later."]],
    ["<- other", [], ["Elsewhere.", "Later."]],
    ["if x then", ["  Below.", "end"], ["Below.", "Later."]],
    ["\\done with that.", [], ["done with that.", "Later."]],
    ["GUIDE: done", [], ["done", "Later."]],
  ];

  test.for(Object.keys(SETS).flatMap((set) => PLAYED.map((row) => [row[0], set, row] as const)))("`%s` after %s", ([, set, [line, below, shown]], context) => {
    const text = oneScript("a scene", armWith(set, true, [line, ...below]));
    expect(problemsIn(text).filter((problem) => JSON.parse(problem)[1] === 1)).toEqual([]);
    const { beats, errors } = storyRun(recordedScript(text, context));
    expect(errors).toEqual([]);
    expect(beats.map((beat) => beat.text.trimEnd())).toEqual(shown);
    const targets = beats.flatMap((beat) => beat.tables.filter((table) => JSON.stringify(table).includes('"target","action"')));
    expect(targets).toHaveLength(shown.filter((shownText) => shownText !== "" && !line.startsWith("GUIDE")).length + (line.startsWith("GUIDE") ? 1 : 0));
  });

  const REFUSED: [line: string, below: string[], marked: string, message: string][] = [
    ["done with that.", [], "done with that.", "To show this line as text, write `\\done with that.`."],
    ["label spot Hello.", [], "Hello.", "Write `Hello.` on the next line."],
    ["do not go.", [], "do not go.", "To show this line as text, write `\\do not go.`."],
    ["if you dare, come in.", [], "if you dare, come in.", "To show this line as text, write `\\if you dare, come in.`."],
    ["if x then Hello.", ["end"], "Hello.", "Write `Hello.` on the next line."],
    ["if x then n = 0 end", [], "n = 0 end", "Put each part of the block on a line of its own."],
    ["queue | One. | Two. end", [], "| One. | Two. end", "Put each part of the block on a line of its own."],
    ["scene two", [], "scene two", "`scene` opens a scene, and a scene can't start on an arm's line. To show this line as text, write `\\scene two`."],
    ["scene two begins.", [], "scene two begins.", "`scene` opens a scene, and a scene can't start on an arm's line. To show this line as text, write `\\scene two begins.`."],
    ["branch two", [], "branch two", "`branch` opens a branch, and a branch can't start on an arm's line. To show this line as text, write `\\branch two`."],
    ["branch offices close. // note", [], "branch offices close.", "`branch` opens a branch, and a branch can't start on an arm's line. To show this line as text, write `\\branch offices close.`."],
  ];

  test.each(PLACES.flatMap(([set, flow]) => REFUSED.map((row) => [row[0], set, flow, row] as const)))("`%s` after %s in %s is one error", (_line, set, flow, [line, below, marked, message]) => {
    for (const more of [[], ["Below."]]) {
      const problems = problemsIn(oneScript(flow, armWith(set, true, [line, ...below, ...more]))).map((problem) => JSON.parse(problem));
      expect(problems).toEqual([[KEYWORD_LINE_CODE, 1, expect.stringContaining(message), marked]]);
    }
  });

  test("a closing word after a mark closes the set", () => {
    expect(problemsIn([...PRELUDE, "scene start", "  queue", "    | One.", "    | end", "  Later.", "end", ""].join("\n"))).toEqual([]);
  });

  test("a function and braces in text keep their blocks on one line", (context) => {
    const text = [
      ...PRELUDE,
      "function f()",
      "  queue",
      "    | if x then n = 1 end",
      "    | do n = 2 end",
      "  end",
      "  return n",
      "end",
      "scene start",
      '  {f()} {f()} {queue | "a" | "b" end} {match n | 2 => "two" | other => "many" end}',
      "end",
      "",
    ].join("\n");
    expect(problemsIn(text)).toEqual([]);
    expect(storyRun(recordedScript(text, context)).beats.map((beat) => beat.text.trimEnd())).toEqual(["1 2 a two"]);
  });

  test.each([
    ["9007199254740993", "IntegerParsing"],
    ['"a\\x"', "validation"],
  ])("a report about the arm's name `%s` stays beside the error", (name, code) => {
    const text = oneScript("a scene", ["match n", `  | ${name} => done with that.`, "end"]);
    expect(problemsIn(text).map((problem) => JSON.parse(problem)[0]).sort()).toEqual([code, KEYWORD_LINE_CODE].sort());
  });
});

test.each([
  ["a mark typed", "    done with that.", "  | done with that."],
  ["a mark taken away", "  | do not go.", "    do not go."],
  ["a name typed", "| 9007199254740993 => done", "| 9007199254740993x => done"],
  ["the arm moved", "  | 0 => if x then", "          | 0 => if x then"],
  ["the name of an arm made longer", "| 0 => if x then", "| 9007199254740993 => if x then"],
  ["the set's word taken away", "  match n\n", "  matching n\n"],
  ["text typed after a block's header", "if x then\n", "if x then Hello.\n"],
])("%s leaves the reports a new compile gives (I-4296)", (_name, before, after) => {
  const session = programSession(
    [
      ...PRELUDE,
      "scene start",
      "  queue",
      "  | One.",
      "    done with that.",
      "  | do not go.",
      "  end",
      "  match n",
      "  | 0 => if x then",
      "      Yes.",
      "    end",
      "  | 9007199254740993 => done with that.",
      "  end",
      "end",
      "",
    ].join("\n"),
  );
  session.edit(before, after);
  expect(problemsIn(session.text, session.program)).toEqual(problemsIn(session.text));
});
