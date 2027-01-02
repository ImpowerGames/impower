import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { KEYWORD_LINE_CODES } from "../../src/compiler/diagnostics/keywordLineDiagnostics";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { compileScript, MAIN_URI, programSession, recordedScript, storyRun, type RecordingContext } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";
import { GUIDE_DIR, guideExamples } from "./guideExamples";

const KEYWORD_LINE = "a report of the keyword's line";

const codeOf = ({ code }: Pick<SparkDiagnostic, "code">) => (KEYWORD_LINE_CODES.has(code) ? KEYWORD_LINE : String(code));

const allOf = (program: SparkProgram) => Object.values(program.diagnostics ?? {}).flat();

const errorsIn = (text: string) =>
  allOf(compileScript(text).program)
    .filter(({ severity }) => severity === 1)
    .map((d) => ({ line: d.range.start.line, text: spanOf(text, d), message: reportText(d) }));

const marksIn = (text: string) => {
  const errors = errorsIn(text);
  const lines = new Set(errors.filter(({ message }) => KEYWORD_LINE_CODES.has(message.split(" ")[0])).map(({ line }) => line));
  return errors.filter(({ line }) => lines.has(line));
};

const errorsOf = (text: string) =>
  allOf(compileScript(text).program)
    .filter(({ severity }) => severity === 1)
    .map(codeOf)
    .sort();

const spanOf = (text: string, { range: { start, end } }: SparkDiagnostic) =>
  start.line === end.line ? text.split("\n")[start.line]!.slice(start.character, end.character) : "several lines";

const PRELUDE = ["store n = 0", "store x = true", ""];

const inScene = (...body: string[]) => [...PRELUDE, "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");

const FIRST = PRELUDE.length + 1;

const shownBy = (text: string, context: RecordingContext) => storyRun(recordedScript(text, context)).beats.map((beat) => beat.text.trimEnd());

interface Keyword {
  lines: (written: (line: string) => string) => string[];
  prose: string;
}

const KEYWORDS: Record<string, Keyword> = {
  choose: { lines: (w) => [w("choose"), "  * One", "end"], prose: "choose wisely." },
  if: { lines: (w) => [w("if x then"), "  Yes.", "end"], prose: "if you dare, come in." },
  elseif: { lines: (w) => ["if x then", "  Yes.", w("elseif n == 1 then"), "  One.", "end"], prose: "elseif is a word, not a place." },
  else: { lines: (w) => ["if x then", "  Yes.", w("else"), "  No.", "end"], prose: "else we die." },
  "then of a choose": { lines: (w) => ["choose", "  * One", w("then"), "  After.", "end"], prose: "" },
  for: { lines: (w) => [w("for i = 1, 2 do"), "  Again.", "end"], prose: "for a while, he sat." },
  while: { lines: (w) => [w("while n > 0 do"), "  Again.", "end"], prose: "while you wait, read." },
  do: { lines: (w) => [w("do"), "  Once.", "end"], prose: "do not go." },
  repeat: { lines: (w) => [w("repeat"), "  Once.", "until x"], prose: "repeat after me." },
  until: { lines: (w) => ["repeat", "  Once.", w("until x")], prose: "until then, we wait." },
  queue: { lines: (w) => [w("queue"), "  | One.", "  | Two.", "end"], prose: "queue here." },
  cycle: { lines: (w) => [w("cycle"), "  | One.", "  | Two.", "end"], prose: "cycle home." },
  chain: { lines: (w) => [w("chain"), "  | One.", "  | Two.", "end"], prose: "chain-smoking is bad." },
  shuffle: { lines: (w) => [w("shuffle"), "  | One.", "end"], prose: "shuffle the deck." },
  "shuffle cycle": { lines: (w) => [w("shuffle cycle"), "  | One.", "end"], prose: "" },
  match: { lines: (w) => [w("match n"), "  | 0 => Zero.", "  | other => More.", "end"], prose: "match point." },
  plural: { lines: (w) => [w("plural n"), "  | one => One.", "  | other => More.", "end"], prose: "plural nouns are hard." },
  end: { lines: (w) => ["if x then", "  Yes.", w("end")], prose: "" },
  label: { lines: (w) => [w("label spot"), "Here."], prose: "label printers are loud." },
  done: { lines: (w) => [w("done")], prose: "done with that." },
  fin: { lines: (w) => [w("fin")], prose: "fin for now." },
};

const NAMES = Object.keys(KEYWORDS);
const placeOf = (lines: string[], written: string) => FIRST + lines.indexOf(written);

const HOLDS_VALUE = ["until", "match", "plural"];
const HEADS: Record<string, string> = { "then of a choose": "then", label: "label spot" };
const PARTS: Record<string, string> = { if: "then", elseif: "then", for: "do", while: "do" };
const ONE_CODE_EACH = ["scene", "branch", "choose", "if", "elseif", "else", "for", "while", "repeat", "until", "end", "label", "done", "fin", "then"];

const afterKeyword = (code: string, name: string, values: Record<string, string>) =>
  PARTS[name] ? coded(`${code}-part`, { part: PARTS[name], keyword: name, ...values }) : coded(code, { header: HEADS[name] ?? name, ...values });

const textAfter = (name: string, text: string): string => {
  if (name === "until") return coded("text-after-keyword-condition", { keyword: name, text });
  if (name === "match" || name === "plural") return coded("text-after-alternator-value", { keyword: name });
  if (/^(?:queue|cycle|chain|shuffle)\b/.test(name)) return coded("text-after-alternator", { header: name });
  return afterKeyword(name === "done" || name === "fin" ? "text-after-flow-end" : "text-after-keyword", name, { text });
};

const startsText = (name: string, line: string): string => {
  const escaped = `\`\\${line}\``;
  if (ONE_CODE_EACH.includes(name)) return coded(`text-starts-with-${name}`, { escaped });
  return coded(`text-starts-with-${HOLDS_VALUE.includes(name) ? "value" : "block"}-keyword`, { keyword: name, escaped });
};

const OTHERS = NAMES.filter((name) => !HOLDS_VALUE.includes(name));

describe("a keyword's line in a scene ends after what belongs to the keyword (I-4534)", () => {
  test.each(NAMES)("`%s` alone on its line has no error", (name) => {
    expect(errorsIn(inScene(...KEYWORDS[name]!.lines((line) => line)))).toEqual([]);
  });

  test.each(OTHERS)("a comment after `%s` has no error", (name) => {
    const { program } = compileScript(inScene(...KEYWORDS[name]!.lines((line) => `${line} // note`)));
    expect(allOf(program).filter(({ severity }) => severity! <= 2)).toEqual([]);
  });

  test.each(NAMES)("text after `%s` is one error on that text", (name) => {
    let written = "";
    const lines = KEYWORDS[name]!.lines((line) => (written = `${line} Hello there.`));
    const errors = errorsIn(inScene(...lines));
    expect(errors).toEqual([{ line: placeOf(lines, written), text: "Hello there.", message: textAfter(name, "`Hello there.`") }]);
  });

  test.for(NAMES.filter((name) => KEYWORDS[name]!.prose))("a line of text that starts with `%s` is one error, and `\\` shows it", (name, context) => {
    const { prose } = KEYWORDS[name]!;
    const text = inScene("Before.", prose, "After.");
    expect(marksIn(text)).toEqual([{ line: FIRST + 1, text: prose, message: startsText(name, prose) }]);
    const escaped = inScene("Before.", `\\${prose}`, "After.");
    expect(errorsIn(escaped)).toEqual([]);
    expect(shownBy(escaped, context)).toEqual(["Before.", prose, "After."]);
  });

  test.each(["//note", "/* note */", "/* note */ // note", "/* note */ /* note"])("`%s` after a keyword has no error of this rule", (comment) => {
    for (const name of NAMES) {
      const { program } = compileScript(inScene(...KEYWORDS[name]!.lines((line) => `${line} ${comment}`)));
      expect(allOf(program).filter(({ code }) => KEYWORD_LINE_CODES.has(code)), name).toEqual([]);
    }
  });

  test.each(["-- note", "--[[ note ]]"])("`%s` after a keyword is an error that shows the `//` form", (comment) => {
    for (const name of OTHERS) {
      const lines = KEYWORDS[name]!.lines((line) => `${line} ${comment}`);
      expect(errorsIn(inScene(...lines)), name).toEqual([expect.objectContaining({ text: comment, message: afterKeyword("comment-after-keyword", name, { comment: "`// note`" }) })]);
    }
  });

  test("the scene's and a branch's `end` follow the rule", () => {
    expect(errorsIn("scene start\n  Hi.\nend Bye.\n")).toEqual([{ line: 2, text: "Bye.", message: textAfter("end", "`Bye.`") }]);
    expect(errorsIn("scene start\n  branch b\n    Hi.\n  end end\n")).toEqual([{ line: 3, text: "end", message: textAfter("end", "`end`") }]);
    expect(errorsIn("scene start\n  branch b\n    Hi.\n  end // note\nend // note\n")).toEqual([]);
  });
});

describe("a comment after the value of `until`, `match` or `plural` (I-4534)", () => {
  test.each(HOLDS_VALUE)("`-- note` after `%s` and its value has no error", (name) => {
    expect(errorsIn(inScene(...KEYWORDS[name]!.lines((line) => `${line} -- note`)))).toEqual([]);
  });

  test.each(HOLDS_VALUE.flatMap((name) => ["// note", "// some note", "/* note */"].map((comment) => [comment, name] as const)))("`%s` after `%s` and its value has no report of this rule", (comment, name) => {
    const { program } = compileScript(inScene(...KEYWORDS[name]!.lines((line) => `${line} ${comment}`)));
    expect(allOf(program).filter(({ code }) => KEYWORD_LINE_CODES.has(code))).toEqual([]);
  });
});

describe("the value of an `until` or a `match` belongs to the keyword (I-4534)", () => {
  test.each([
    ["until n\\2 == 0", ["repeat", "  Once.", "until n\\2 == 0"]],
    ["match n\\2", ["match n\\2", "  | 0 => Zero.", "  | other => More.", "end"]],
    ["match (n \\ 2)", ["match (n \\ 2)", "  | 0 => Zero.", "  | other => More.", "end"]],
    ["until n \\ 2 == 0", ["repeat", "  Once.", "until n \\ 2 == 0"]],
    ["until with a call over two lines", ["repeat", "  Once.", "until math.max(1,", "  n) == 1"]],
    ["match with a long string over two lines", ["match [[a", "b]]", "  | other => More.", "end"]],
    ["match with a bar in a string", ["match [[a | b]]", "  | other => More.", "end"]],
    ["until with an alternator", ["repeat", "  Once.", "until (cycle | false | true end)"]],
    ["until with a target", ["label top", "repeat", "  Once.", "until count.visited(-> top) > 0"]],
  ])("%s has no error", (_name, lines) => {
    expect(errorsIn(inScene(...lines))).toEqual([]);
  });
});

const AROUND: Record<string, (line: string) => string[]> = {
  else: (line) => ["if x then", "  Yes.", line, "end"],
  end: (line) => ["if x then", "  Yes.", line],
};

describe("one report for the line (I-4534)", () => {
  test.each([
    "label spot Hello.",
    "else No.",
    "done with that.",
    "fin for now.",
    "do not go.",
    "choose wisely.",
    "if you dare, come in.",
    "label spot GUIDE:",
    "if x then Hello. end",
    "if x then n = 0 end",
    "for i = 1, 2 do Hello. end",
    "chain | One. | Two. end",
    "match n | 0 => One. | other => Two. end",
    "repeat n = n + 1 until n > 3",
    "do n = 1 end",
    "match the odds",
    "end of story.",
    "do I know you?",
    "do Paris in a day.",
    "match (n \\ 2) | 0 => One. | other => Two. end",
    "match n \\ 2 | 0 => One. | other => Two. end",
    "match made in heaven. // note",
    "plural nouns are hard. /* note */",
    "for life in Paris.",
    "for all in here, do not speak.",
    "for once in my life do not go.",
    "if you do not then I will.",
    "if ready or not then go.",
    "for all or not do not go.",
    'if he says "go" then leave.',
    "if this is the end.",
    'if n == "" then Hello. end',
    "match math.max(1,\n    n) | 1 => One. | other => Two. end",
    "match [[a\n  b]] | other => One. end",
  ])("`%s`", (line) => {
    const text = inScene(...(AROUND[line.split(" ")[0]!]?.(line) ?? [line]));
    const { program } = compileScript(text);
    expect(allOf(program).map(codeOf)).toEqual([KEYWORD_LINE]);
  });

  test.for<[string, string[], number]>([
    ["the scene", ["Before.", "end of the road.", "After.", "n = 3", "done.", "local a = 1"], 1],
    ["the scene, above another scene", ["end of the road.", "After.", "end", "", "scene other", "  Hi."], 0],
    ["an `if`", ["if x then", "  end of the road.", "  After.", "else", "  No.", "end", "Later."], 1],
    ["a loop", ["repeat", "  until then, we wait.", "  After.", "until x", "Later."], 1],
    ["a branch", ["branch b", "  end of the road.", "  After.", "end"], 1],
    ["the scene at its last word", ["Before.", "for good in the end.", "After."], 1],
    ["a loop from an `else`", ["repeat", "  else we die.", "  After.", "until x", "Later."], 1],
    ["a menu", ["choose", "  * One", "    end of the road.", "    After.", "  * Two", "end"], 2],
  ])("a sentence that closes %s has one report on its line, and the script has none once it is escaped", ([, lines, at]) => {
    expect(errorsIn(inScene(...lines)).filter(({ line }) => line === FIRST + at)).toEqual([expect.objectContaining({ message: expect.stringMatching(/^text-starts-with-/) })]);
    expect(errorsIn(inScene(...lines.map((line, i) => (i === at ? line.replace(/\S/, "\\$&") : line.replace("done.", "\\done.")))))).toEqual([]);
  });

  test.each([
    ["label spot Hello."],
    ["if x then", "Yes.", "else No.", "end"],
    ["choose Pick one.", "* Stay", "end"],
    ["done with that."],
    ["fin for now."],
    ["do not go."],
    ["choose wisely."],
    ["if you dare, come in."],
  ])("one report with and without indentation: `%s`", (...lines) => {
    for (const indent of ["  ", ""]) {
      const text = [...PRELUDE, "scene start", ...["Before.", ...lines, "After."].map((line) => indent + line), "end", ""].join("\n");
      expect(errorsOf(text), JSON.stringify(indent)).toEqual([KEYWORD_LINE]);
    }
  });

  test("an `else if` written without indentation is the only error", () => {
    const text = [...PRELUDE, "scene start", "if x then", "Yes.", "else if n == 1 then", "One.", "end", "end", ""].join("\n");
    expect(errorsIn(text)).toEqual([expect.objectContaining({ text: "if n == 1 then" })]);
  });

  test("a sentence that starts with `then` in a menu, and the same line escaped", (context) => {
    const menu = (line: string) => inScene("choose", "  * One", "    Hello.", `    ${line}`, "    More.", "end");
    expect(errorsIn(menu("then he left."))).toEqual([{ line: FIRST + 3, text: "then he left.", message: startsText("then", "then he left.") }]);
    expect(errorsIn(menu("\\then he left."))).toEqual([]);
    expect(storyRun(recordedScript(menu("\\then he left."), context), [0]).beats.map((beat) => beat.text.trimEnd())).toContain("then he left.");
  });

  test("a sentence that opens a block leaves the report of an unclosed scene below", () => {
    expect(errorsIn(inScene("do not go.", "After.", "end", "", "scene other", "  if x then", "    Hi.")).map(({ line }) => line)).toEqual([FIRST, FIRST + 4]);
  });

  test.each<[string, string[], number]>([
    ["a loop", ["repeat", "  do not go.", "  After.", "until x", "Later."], 1],
    ["an `if`", ["if x then", "  while you wait, read.", "  After.", "else", "  No.", "end"], 1],
    ["a menu", ["choose", "  * One", "    match point.", "    After.", "  * Two", "end"], 2],
    ["an arm", ["cycle", "  |", "    match point.", "    After.", "  | Two.", "end"], 2],
    ["the scene, with a `do` in it", ["if it can do that, go.", "After."], 0],
    ["the scene, with a `then` in it", ["if you see it, then you know.", "After."], 0],
    ["the scene, with a count", ["repeat 3 times.", "After."], 0],
  ])("a sentence that opens a block inside %s has one report on its line, and no block is reported as unclosed", (_name, lines, at) => {
    const text = inScene(...lines);
    expect(errorsIn(text).filter(({ line }) => line === FIRST + at)).toEqual([expect.objectContaining({ text: lines[at]!.trim() })]);
    expect(errorsOf(text).filter((code) => code.startsWith("unclosed"))).toEqual([]);
  });

  test.each<[string, string[], [string, string]]>([
    ["a scene below a closed `if`", ["scene start", "  if x then Hello.", "  end", "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene below a closed menu", ["scene start", "  choose Pick one.", "    * One", "  end", "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene below an `else if` with its own `end`", ["scene start", "  if x then", "    Yes.", "  else if n == 1 then", "    One.", "    end", "  end", "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene that a sentence with `done` neither opens nor closes", ["scene start", "  done with that.", "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene that a sentence with `done` and `end` neither opens nor closes", ["scene start", "  done at the end.", "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene that a sentence with a value in braces neither opens nor closes", ["scene start", '  done with {if x then "a" else "b"}.', "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene that a sentence with a set in braces neither opens nor closes", ["scene start", '  done with {cycle | "a" | "b" end}.', "  Hi."], ["unclosed-scene", "scene start"]],
    ["a scene that a sentence with a set beside it neither opens nor closes", ["scene start", "  done with .. cycle|a|b .. now.", "  Hi."], ["unclosed-scene", "scene start"]],
    ["an `if` below a sentence with a value in braces", ["scene start", '  done with {if x then "a" else "b"}.', "  if x then", "    Yes.", "end"], ["unclosed-scene", "scene start"]],
    ["a branch below the scene of a sentence that opens a block", ["scene one", "  do not go.", "  Hi.", "end", "end", "", "branch orphan", "  Hi."], ["unclosed-branch", "branch orphan"]],
    ["a block below the scene of a sentence that opens a block", ["scene one", "  do not go.", "  Hi.", "end", "end", "", "if x then", "  Hi."], ["unclosed-statement-block", "if x then"]],
    ["a block above the branch of a sentence that opens a block", ["if x then", "  Hi.", "", "branch orphan", "  do not go.", "  Bye.", "end"], ["unclosed-statement-block", "if x then"]],
    ["a scene without indentation below a closed `if`", ["scene start", "if x then Hello.", "Yes.", "end", "if x then", "Open.", "end"], ["unclosed-scene", "scene start"]],
    ["a scene around a closed branch", ["scene start", "  branch b", "    if x then Hello.", "    end", "  end", "  Hi."], ["unclosed-scene", "scene start"]],
    ["an `if` around a closed menu", ["scene start", "  if x then", "    choose Pick one.", "      * One", "    end", "    Hi.", "end"], ["unclosed-scene", "scene start"]],
    ["an empty `match` in the option above a `then`", ["scene start", "  choose", "    * One", "      match n", "      end", "  then Hello.", "  end", "end"], ["alternator-without-options", "      match n"]],
    ["a comment left open below a label", ["scene start", "  label spot Hello.", "  /* open", "end"], ["unclosed-block-comment", "  /* open"]],
    ["an `else` with no `if` below a label", ["scene start", "  label spot Hello.", "  else", "  end", "end"], ["SyntaxError", "  else"]],
    ["an empty `match` below a label", ["scene start", "  label spot Hello.", "  match n", "  end", "end"], ["alternator-without-options", "  match n"]],
    ["an empty `queue` below an `else`", ["scene start", "  if x then", "    Yes.", "  else No.", "    queue", "    end", "  end", "end"], ["alternator-without-arms", "    queue"]],
  ])("another mistake keeps its report: %s", (_name, lines, [code, line]) => {
    const { program } = compileScript([...PRELUDE, ...lines, ""].join("\n"));
    const errors = allOf(program).filter(({ severity }) => severity === 1);
    expect(errors.map(codeOf)).toContain(KEYWORD_LINE);
    expect(errors.filter((d) => d.code === code).map((d) => d.range.start.line)).toEqual([PRELUDE.length + lines.indexOf(line)]);
  });

  test("`choose Pick one.`", () => {
    const { program } = compileScript(inScene("choose Pick one.", "  * Stay", "end"));
    expect(allOf(program).map(codeOf)).toEqual([KEYWORD_LINE]);
  });

  test("the type checker adds none", async () => {
    const { program } = await compileTyped(programSession(inScene("if you dare, come in.", "if x then n = missing end")).compiler, MAIN_URI);
    expect(allOf(program).map(codeOf)).toEqual([KEYWORD_LINE, KEYWORD_LINE]);
  });

  test("the reports before a compile hold the same one", () => {
    const tier = new FastTier();
    tier.documents.add({ textDocument: { uri: MAIN_URI, languageId: "sparkdown", version: 1, text: inScene("if you dare, come in.", "He left.") } });
    expect(tier.diagnostics(MAIN_URI)!.diagnostics.map(codeOf)).toEqual([KEYWORD_LINE]);
  });

  test("a cycle whose arms go on below its line", () => {
    expect(errorsIn(inScene("cycle | One.", "  | Two.", "end"))).toEqual([
      { line: FIRST, text: "| One.", message: coded("block-after-keyword", { header: "cycle" }) },
    ]);
  });

  test("an unclosed block that is no line of text keeps its report", () => {
    expect(errorsIn("scene start\n  do\n  Hello.\nend\n")).toEqual([expect.objectContaining({ line: 0, message: coded("unclosed-scene") })]);
  });

  test("`else if` names `elseif`", () => {
    expect(errorsIn(inScene("if x then", "  Yes.", "else if n == 1 then", "  One.", "end"))).toEqual([
      { line: FIRST + 2, text: "if n == 1 then", message: coded("if-after-else") },
    ]);
  });

  test.each([
    ...["if n + then Hello.", "if n and then Hello.", "if # then Hello.", "if n. then Hello.", "if then Hello.", "while n + do Hello."],
    ...["for i = 1 + do Hello.", "for i = 1, do Hello.", "for k, v in do Hello.", "for i = (1 + ), 2 do Hello.", "for i = 1 do Hello."],
    ...["for i = 1, 2, 3, 4 do Hello.", "for 1 in 2 do Hello."],
  ])("`%s`, whose header Luau refuses, has the one report", (line) => {
    expect(allOf(compileScript(inScene(line, "end")).program).map(codeOf)).toEqual([KEYWORD_LINE]);
  });

  test("a condition that is still being typed keeps Luau's report", () => {
    expect(errorsIn(inScene("if n > 5", "  Yes.", "end")).map(({ message }) => message)).toEqual(["Expected 'then' when parsing if statement, got <eof>"]);
  });
});

describe("the text the report marks and shows (I-4534)", () => {
  const YES = ["  Yes.", "end"];
  test.each<[string, string[], string, string]>([
    ["an empty string in the condition", ['if n == "" then Hello.', ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a division in the text", ["if x then n = n \\ 2", ...YES], "n = n \\ 2", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`n = n \\ 2`" })],
    ["a division in a block on one line", ["do n = 10 \\ 3 end"], "n = 10 \\ 3 end", coded("block-after-keyword", { header: "do" })],
    ["a `//` in a Luau comment", ["if x then -- a. // b", ...YES], "-- a. // b", coded("comment-after-keyword-part", { part: "then", keyword: "if", comment: "`// a. // b`" })],
    ["a comment in a Luau comment", ["if x then -- a /* b */ c", ...YES], "-- a /* b */ c", coded("comment-after-keyword-part", { part: "then", keyword: "if", comment: "`// a /* b */ c`" })],
    ["a set in braces in the text", ['if x then Hello {cycle | "a" | "b" end}.', ...YES], 'Hello {cycle | "a" | "b" end}.', coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello {cycle | \"a\" | \"b\" end}.`" })],
    ["two Luau comments", ["if x then --[[ a ]] --[[ b ]]", ...YES], "--[[ a ]] --[[ b ]]", coded("comment-after-keyword-part", { part: "then", keyword: "if", comment: "`// a b`" })],
    ["a Luau comment over lines", ["if x then --[[", "  note", "]]", ...YES], "--[[", coded("comment-over-lines-after-keyword-part", { part: "then", keyword: "if" })],
    ["a sentence with `until` after `do`", ["do Wait until dawn.", "end"], "Wait until dawn.", coded("text-after-keyword", { header: "do", text: "`Wait until dawn.`" })],
    ["a sentence with `end` after `then`", ["if x then In the end.", ...YES], "In the end.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`In the end.`" })],
    ["a `//` in quotes", ['if x then print("a // b")', ...YES], 'print("a // b")', coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`print(\"a // b\")`" })],
    ["a comment before the text", ["if x then /* note */ Hello.", ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a comment on each side of the text", ["if x then --[[ a ]] Hello. /* b */ // c", ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a Luau comment in brackets", ["if x then --[[ note ]]", ...YES], "--[[ note ]]", coded("comment-after-keyword-part", { part: "then", keyword: "if", comment: "`// note`" })],
    ["a comment before the arms of a `match`", ["match n --[[ note ]] | 0 => One. | other => Two. end"], "| 0 => One. | other => Two. end", coded("block-after-keyword-value", { keyword: "match" })],
    ["a comment before one arm of a `plural`", ["plural n --[[ note ]] | one => One.", "  | other => Two.", "end"], "| one => One.", coded("block-after-keyword-value", { keyword: "plural" })],
    ["a comment before the text after an `until`", ["repeat", "  Once.", "until x --[[ note ]] Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a comment after the text of a `match`", ["match n Hello. // note", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a comment after an arm on the line of a `match`", ["match n | 0 => One. // note", "  | other => Two.", "end"], "| 0 => One.", coded("block-after-keyword-value", { keyword: "match" })],
    ["the text after a `match` whose value holds a comment", ["match math.max(1, // note", "    n) is great.", "  | 0 => One.", "end"], "is great.", coded("text-after-alternator-value", { keyword: "match" })],
    ["the text after an `until` whose value holds a comment", ["repeat", "  Once.", "until math.max(1, // note", "    n) > 0 Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a comment over lines after the text of a `then`", ["if x then Hello. /* note", "  note */", ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a comment over lines after the text of a `match`", ["match n Hello. /* note", "  note */", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a comment over lines after a line that starts with `match`", ["match x is great. /* note", "  note */", "  | 0 => One.", "end"], "match x is great.", coded("text-starts-with-value-keyword", { keyword: "match", escaped: "`\\match x is great.`" })],
    ["a comment over lines after the text of an `until`", ["repeat", "  Once.", "until x Hello. /* note", "  note */"], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a comment after the text of an `until`", ["repeat", "  Once.", "until x Hello. // note"], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a division by a name", ["repeat", "  Once.", "until n \\ n == 3 Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a division by brackets", ["repeat", "  Once.", "until n \\ (n) Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a division by a call", ["match n \\ math.abs(n) Hello.", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a division by a negative name", ["repeat", "  Once.", "until n \\ -n Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a comment over lines before the text", ["repeat", "  Once.", "until x --[[", "  note", "]] Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a comment over lines before the text of a `match`", ["match n --[[", "  note", "]] Hello.", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a `/* */` over lines before the text", ["repeat", "  Once.", "until x /*", "  note", "*/ Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a `/* */` over lines before the text of a `match`", ["match n /*", "  note", "*/ Hello.", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["two comments over lines around the text", ["match n /*", "  note */ Hello. /* more", "  note */", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["an open bracket in a comment after the text", ["repeat", "  Once.", "until x Hello. -- (note"], "Hello. -- (note", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello. -- (note`" })],
    ["a comment of each sign and no text", ["if x then /* a */ --[[ b ]]", ...YES], "/* a */ --[[ b ]]", coded("comment-after-keyword-part", { part: "then", keyword: "if", comment: "`// a b`" })],
    ["a name in brackets after a `then`", ["choose", "  * One", "then (spot)", "  Hello.", "end"], "(spot)", coded("text-after-keyword", { header: "then", text: "`(spot)`" })],
    ["a value over two lines before a sentence", ["match math.max(1,", "  n) is great.", "  | 0 => One.", "end"], "is great.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a `break` after `else`", ["repeat", "  if x then", "    Yes.", "  else break", "  end", "until x"], "break", coded("text-after-keyword", { header: "else", text: "`break`" })],
    ["a comment after the text", ["if x then Hello. // note", ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a condition over two lines", ["if math.max(1,", "  n) > 0 then Hello.", ...YES], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a loop's value over two lines", ["for i = 1, math.max(1,", "  n) do Hello.", ...YES], "Hello.", coded("text-after-keyword-part", { part: "do", keyword: "for", text: "`Hello.`" })],
    ["a division in the value of a `match`", ["match n \\ 2 Hello.", "  | 0 => One.", "end"], "Hello.", coded("text-after-alternator-value", { keyword: "match" })],
    ["a division before a bar", ["match n \\ 2 | 0 => One.", "  | other => Two.", "end"], "| 0 => One.", coded("block-after-keyword-value", { keyword: "match" })],
    ["a division in the condition of an `until`", ["repeat", "  Once.", "until n \\ 2 == 0 Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
    ["a call over two lines in an `until`", ["repeat", "  Once.", "until math.max(1,", "  n) == 1 Hello."], "Hello.", coded("text-after-keyword-condition", { keyword: "until", text: "`Hello.`" })],
  ])("%s", (_name, lines, marked, message) => {
    expect(marksIn(inScene(...lines))).toEqual([expect.objectContaining({ text: marked, message })]);
  });

  test.each(["if only.", "while waiting.", "for a in town.", "do not go.", "match point.", "end of the road.", "until then, we wait."])("a comment after `%s` changes nothing", (line) => {
    for (const comment of ["// note", "/* note */", "/* a */ // b"]) {
      expect(errorsIn(inScene("Before.", `${line} ${comment}`, "After.")).filter((d) => d.line === FIRST + 1), comment).toEqual([expect.objectContaining({ text: line, message: startsText(line.split(" ")[0]!, line) })]);
    }
  });

  test("a scene's header in a comment ends no scene", () => {
    expect(errorsIn(inScene("/*", "  scene two", "*/", "do not go.", "After."))).toEqual([expect.objectContaining({ text: "do not go." })]);
  });

  test.each([
    [["if missing(", "  1) then Hello.", "  Yes.", "end"]],
    [["if missing(", "  if x then 1", "  else 2", ") then Hello.", "  Yes.", "end"]],
    [["match missing([[", "do not", "]]) Hello.", "  | other => One.", "end"]],
  ])("nothing else is said about the lines of the keyword's value: %j", async (lines) => {
    const { program } = await compileTyped(programSession(inScene(...lines)).compiler, MAIN_URI);
    expect(allOf(program).map(codeOf)).toEqual([KEYWORD_LINE]);
  });

  test("a stray `end` keeps its report beside a closed block with text after its opener", () => {
    const codes = (...lines: string[]) => errorsOf(`${[...PRELUDE, "scene start", ...lines].join("\n")}\n`);
    const STRAY = [KEYWORD_LINE, "top-level-statement", "unexpected-end"];
    expect(codes("  if x then Hello.", "  end", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  if x then", "    Yes.", "  else No.", "  end", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  if x then n = 0 end", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  match n | 0 => One. | other => Two. end", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  if x then", "    Yes.", "  end !", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  if x then", "    Yes.", "  end end", "  After.", "end")).toEqual(STRAY);
    for (const line of ["if x then n = 0 end", "do n = 1 end", "for i = 1, 2 do n = i end", "repeat n = 1 until x", "queue | A. | B. end"])
      expect(codes(`  ${line}`, "end", "Outside."), line).toEqual(STRAY.slice(0, 2));
    expect(codes("  match n Hello.", "    | 0 => One.", "  end", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  label spot In the end.", "  After.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  repeat", "    Yes.", "  until x Hello.", "  end", "  Outside.", "end")).toEqual(STRAY);
    expect(codes("  if x then", "    Yes.", "  end Hello.", "  end", "  Outside.", "end")).toEqual(STRAY);
  });

  test("a comment above a block that starts a line or an arm changes nothing", () => {
    for (const lines of [
      ["  | /* note", "  */ if x then n = 0 end"],
      ["  | /* note", "  /* more", "  */ if x then n = 0 end"],
      ["  | /* note", "  /* more */ if x then n = 0 end"],
    ]) {
      expect(errorsIn(inScene("queue", ...lines, "end"))).toEqual([expect.objectContaining({ text: "n = 0 end" })]);
    }
    expect(errorsIn(inScene("/* note", "word /* more */ if x then n = 0 end"))).toEqual([expect.objectContaining({ text: "n = 0 end" })]);
    expect(errorsIn(inScene("/* note", '  say "/*"', "*/ if x then n = 0 end"))).toEqual([expect.objectContaining({ text: "n = 0 end" })]);
  });

  test("a comment before a sentence that closes the scene changes nothing", () => {
    expect(errorsIn(inScene("/* note */ end of the road.", "After."))).toContainEqual(expect.objectContaining({ text: "end of the road." }));
  });
});

describe("the first word decides (I-4534)", () => {
  test.each([
    ["done, he said.", "done"],
    ["done; Hello.", "done"],
    ["done(1)", "done"],
    ["fin.", "fin"],
    ["do. Or do not.", "do"],
    ["end: the end.", "end"],
    ["scene, he said.", "scene"],
    ["branch-office lines.", "branch"],
  ])("`%s` starts with a keyword", (line, keyword) => {
    const [first, ...rest] = errorsIn(inScene(...(keyword === "end" ? ["if x then", "  Yes.", line] : [line])));
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ text: line });
    expect(first!.message).toBe(startsText(keyword, line));
  });

  test("other words, and a keyword that is not first or not in lower case, are text", (context) => {
    const lines = ["ending on a high note.", "done_deal", "Done.", "End", "This is the end", "Hello. end", "then we left."];
    expect(errorsIn(inScene(...lines))).toEqual([]);
    expect(shownBy(inScene(...lines), context)).toEqual(lines);
  });

  test("an assignment to a name that is spelled as a keyword is code", () => {
    expect(errorsIn("store done = 1\nstore label = { x = 1 }\nscene start\n  done = 2\n  label.x = 3\n  Hi {done} {label.x}.\nend\n")).toEqual([]);
  });

  test.for(["GUIDE:", ":"])("every line of a block that `%s` opens is text", (head, context) => {
    const lines = ["do not go.", "if x then", "done with that.", "end of story."];
    const text = inScene(head, ...lines.map((line) => `  ${line}`), "After.");
    expect(errorsIn(text)).toEqual([]);
    expect(shownBy(text, context)).toEqual([lines.join("\n"), "After."]);
  });

  test("a cue is no text, whatever its speaker is named", () => {
    expect(errorsIn(inScene("label: thing."))).toEqual([]);
  });

  test("a line that starts with `&` holds its block on one line", () => {
    expect(errorsIn(inScene("& if x then n = 0 end", "queue", "  | & if x then n = 0 end", "  | done", "end"))).toEqual([]);
  });

  test("a comment before the keyword changes nothing where the keyword is read", () => {
    expect(errorsIn(inScene("/* note */ if x then Hello.", "end"))).toEqual([expect.objectContaining({ text: "Hello." })]);
    expect(errorsIn(inScene("/* note */ done with that."))).toEqual([]);
  });

  test("a line outside every scene keeps its one report", () => {
    expect(errorsOf("label spot Hello.\nscene start\n  Hi.\nend\n")).toEqual(["top-level-statement", "top-level-statement"]);
  });
});

test("blocks on one line in braces, in a function and in a `define` have no error (I-4534)", () => {
  const text = [
    "define character.GUIDE {",
    '  name = "Guide"',
    "  greet = function(self)",
    "    if self then return 1 end",
    "    return 2",
    "  end",
    "}",
    "function g(v)",
    "  if v then return 1 end",
    "  for i = 1, 2 do v = i end",
    "  return v",
    "end",
    inScene('He says {if x then "yes" else "no"} {cycle | "a" | "b" end} {g(x)}.'),
  ].join("\n");
  expect(errorsIn(text)).toEqual([]);
});

describe("an edit leaves the reports a new compile gives (I-4534)", () => {
  const keyed = (program: SparkProgram) =>
    allOf(program)
      .map((d) => JSON.stringify([d.code, d.range, reportText(d)]))
      .sort();

  test.each([
    ["text typed after a label", "label spot", "label spot Hello."],
    ["text typed after the scene's `end`", "\nend\n", "\nend Bye.\n"],
    ["a keyword typed before a line of text", "Hello there.", "do Hello there."],
    ["the escape typed", "do not go.", "\\do not go."],
    ["the escape taken away", "\\done with that.", "done with that."],
    ["the scene closed above its lines", "Hello there.", "end"],
    ["the header of the scene taken away", "scene start\n", "\n"],
    ["a line moved out of a dialogue block", "GUIDE:\n    if it rains", "GUIDE:\n  if it rains"],
    ["text typed after a string over lines", "]]\n  Between.", "]] Hello.\n  Between."],
    ["text typed after a function over lines", "end)()", "end)() Hello."],
    ["a bar taken away before a comment over lines", "  | /* note", "    /* note"],
    ["text changed after a comment over lines", "*/ Hello.", "*/ Bye."],
    ["text typed after a comment over lines", "*/   \n", "*/   Hello.\n"],
  ])("%s", (_name, before, after) => {
    const LINES = ["line 1", "line 2", "line 3", "line 4"];
    const session = programSession(
      inScene(
        ...["Hello there.", "label spot", "GUIDE:", "  if it rains, stay.", "Bye."],
        ...["repeat", "  Once.", "until [[", ...LINES, "]]", "Between."],
        ...["repeat", "  Once.", "until (function()", "  local a = 1", "  local b = 2", "  local c = 3", "  return a + b + c > 0", "end)()"],
        ...["queue", "  | /* note", ...LINES, "  */ if x then n = 0 end", "end"],
        ...["repeat", "  Once.", "until x /*", ...LINES, "*/ Hello."],
        ...["repeat", "  Once.", "until x /*", ...LINES, "*/   "],
      ).concat("scene other\n  do not go.\n  \\done with that.\nend\n"),
    );
    session.edit(before, after);
    expect(keyed(session.program)).toEqual(keyed(compileScript(session.text).program));
  });
});

describe("the guide's chapter on keywords (I-4534)", () => {
  const CHAPTER = "Keywords.md";

  test("is listed in the guide's README.md", () => {
    expect(readFileSync(join(GUIDE_DIR, "README.md"), "utf8")).toContain(`](./${CHAPTER})`);
  });

  test("its examples have no error and show what it says", (context) => {
    const inline = [...readFileSync(join(GUIDE_DIR, CHAPTER), "utf8").matchAll(/`(\{[^`]+\})`/g)].map(([, code]) => code!);
    expect(inline.length).toBeGreaterThan(1);
    expect(allOf(compileScript(`store won = true\n${inScene(...inline)}`).program)).toEqual([]);
    const [first, inArms, escaped, cue] = guideExamples(CHAPTER).map(({ code }) => code);
    expect([first, inArms, escaped, cue].map((code) => errorsIn(code!))).toEqual([[], [], [], []]);
    expect(shownBy(escaped!, context)).toEqual(["do not go.", "if you dare, come in.", "This is the end.", "Done."]);
    expect(shownBy(cue!, context)).toEqual(["do not go."]);
  });
});

describe("a comment left open after the text of a keyword line", () => {
  test.each([
    ["then", ["if x then Hello. /* open", "  Yes.", "end"]],
    ["match", ["match n Hello. /* open", "  | 0 => One.", "end"]],
    ["until", ["repeat", "  Once.", "until x Hello. /* open"]],
    ["match past a comment", ["match n /* note", "  more */ Hello. /* open", "  | 0 => One.", "end"]],
    ["until past a comment", ["repeat", "  Once.", "until x /* note", "  more */ Hello. /* open"]],
  ])("is reported beside the text after `%s`", (_keyword, lines) => {
    expect(errorsIn(inScene(...lines)).map(({ message }) => message)).toEqual(expect.arrayContaining([expect.stringMatching(/^text-after-/), expect.stringMatching(/^unclosed-block-comment/)]));
  });
});
