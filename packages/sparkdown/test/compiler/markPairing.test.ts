import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { recordedScript } from "../program/programHarness";
import { writtenParts, type StoryPart } from "../../src/display/storyParts";
import CORPUS from "./fixtures/mark-pairing-corpus.json";
import { parseSource } from "./grammarSnapshot";
import { treeScopeStackAt, vscodeScopeStacksPerChar } from "./scopeEquality";

interface CorpusLine {
  line: string;
  styled: string;
}

const LINES = (CORPUS as { lines: CorpusLine[] }).lines;

const SCOPE_STYLES: [scope: string, style: string][] = [
  ["markup.other.bold.sd", "bold"],
  ["markup.other.italic.sd", "italic"],
  ["markup.other.underline.sd", "underline"],
  ["markup.other.strikethrough.sd", "strike"],
  ["constant.character.escape.centered.sd", "centered"],
  ["markup.emphasis.tilde.sd", "wavy"],
  ["markup.emphasis.colon.sd", "shaky"],
];

const stylesOf = (scopes: string[]): string => {
  const styles = SCOPE_STYLES.filter(([scope]) => scopes.includes(scope)).map(([, style]) => style);
  if (scopes.filter((scope) => scope.startsWith("markup.raw.")).length >= 2) styles.push("raw");
  return [...new Set(styles)].sort().join(" ");
};

const show = (cells: { char: string; style: string }[]): string => {
  let out = "";
  let current = "";
  for (const { char, style } of cells) {
    if (style !== current) {
      out += (current ? "]" : "") + (style ? `[${style}: ` : "");
      current = style;
    }
    out += char;
  }
  return out + (current ? "]" : "");
};

const VALUES = `store x = "plain"\n`;

const displayScript = (line: string) => `${VALUES}scene start\n  ${line}\nend\n`;

const choiceScript = (text: string) =>
  `${VALUES}scene start\n  choose\n    + ${text}\n      Body.\n      done\n  end\nend\nscene next\n  Next.\n  done\nend\n`;

async function readingsOf(source: string, text: string) {
  const from = source.indexOf(text);
  const tree = parseSource(source);
  const vscode = await vscodeScopeStacksPerChar(source);
  const hidden = new Set<number>();
  const cursor = tree.cursor();
  do {
    const name = cursor.name;
    if (/^Span(?:Open|Close)Mark$/.test(name) || /^Escape_c[135]$/.test(name) || /^SparkdownBlockComment(OnLine)?$/.test(name)) {
      for (let i = cursor.from; i < cursor.to; i++) hidden.add(i);
    }
  } while (cursor.next());
  const treeCells: { char: string; style: string }[] = [];
  const vscodeCells: { char: string; style: string }[] = [];
  for (let i = from; i < from + text.length; i++) {
    if (hidden.has(i)) continue;
    treeCells.push({ char: source[i]!, style: stylesOf(treeScopeStackAt(tree, i)) });
    vscodeCells.push({ char: source[i]!, style: stylesOf(vscode[i] ?? []) });
  }
  return { tree: show(treeCells), vscode: show(vscodeCells) };
}

const readings = (line: string) => readingsOf(displayScript(line), line);

const choiceReadings = (text: string) => readingsOf(choiceScript(text), text);

const both = (reading: string) => ({ tree: reading, vscode: reading });

const choiceStory = (text: string, context: RecordingContext) => {
  const story = recordedScript(choiceScript(text), context);
  story.ContinueMaximally();
  return story;
};

const choiceTextOf = (text: string, context: RecordingContext): string =>
  choiceStory(text, context)
    .currentChoices.map((choice) => writtenParts(choice.parts as unknown as StoryPart[]))
    .join("|");

const chosenOutputOf = (text: string, context: RecordingContext): string => {
  const story = choiceStory(text, context);
  story.ChooseChoiceIndex(0);
  let out = "";
  while (story.canContinue) {
    story.Continue();
    out += writtenParts(story.currentParts);
  }
  return out;
};

const SUPPRESSION_BRACKET = "punctuation.definition.template-expression.begin.choice.suppression.sd";

async function opensSuppressionAt(text: string, at: number) {
  const source = choiceScript(text);
  const index = source.indexOf(text) + at;
  const vscode = await vscodeScopeStacksPerChar(source);
  return {
    tree: treeScopeStackAt(parseSource(source), index).includes(SUPPRESSION_BRACKET),
    vscode: (vscode[index] ?? []).includes(SUPPRESSION_BRACKET),
  };
}

describe("a backtick run is raw only where a run of its own length closes it", () => {
  test.each([
    ["A ``a`b`` c", "A [raw: a`b] c"],
    ["A ```a``` b", "A [raw: a] b"],
    ["A ``a` b", "A ``a` b"],
    ["A `a`` b", "A `a`` b"],
    ["A `*a*` b", "A [raw: *a*] b"],
    ["A `{x}` b", "A [raw: {x}] b"],
    ["A `far {x} now", "A `far {x} now"],
  ])("on a display line, %s", async (line, reading) => {
    expect(await readings(line)).toEqual(both(reading));
  });

  test.each([
    ["Go ``a`b`` now", "Go [raw: a`b] now"],
    ["Go ```a``` now", "Go [raw: a] now"],
    ["Go ``a` now", "Go ``a` now"],
    ["Go `*a*` now", "Go [raw: *a*] now"],
    ["Go `{x}` now", "Go [raw: {x}] now"],
    ["Go `far {x} now", "Go `far {x} now"],
  ])("in choice text, %s", async (text, reading) => {
    expect(await choiceReadings(text)).toEqual(both(reading));
  });

  test("an interpolation after an unclosed backtick evaluates", (context) => {
    expect(choiceTextOf("Go `far {x} now", context)).toBe("Go `far plain now");
  });

  test("a raw span holding an arrow is raw on a display line", async () => {
    expect(await readings('A `far {"->"} away` now')).toEqual(both('A [raw: far {"->"} away] now'));
  });

  test("in choice text a raw span holding an arrow inside braces is raw, as on a display line", async (context) => {
    expect(await choiceReadings('Go `far {"->"} away` now')).toEqual(both('Go [raw: far {"->"} away] now'));
    expect(choiceTextOf('Go `far {"->"} away` now', context)).toBe('Go `far {"->"} away` now');
  });

  test("in choice text a raw span holding a bracket inside braces is raw, as on a display line", async (context) => {
    expect(await readings("A `far {[[a]]} away` now")).toEqual(both("A [raw: far {[[a]]} away] now"));
    expect(await choiceReadings("Go `far {[[a]]} away` now")).toEqual(both("Go [raw: far {[[a]]} away] now"));
    expect(choiceTextOf("Go `far {[[a]]} away` now", context)).toBe("Go `far {[[a]]} away` now");
  });

  test.for([
    ["`far [a] away`", "far [a] away"],
    ["`far ] away`", "far ] away"],
    ["`far -> next away`", "far -> next away"],
    ['`far {"}->"} away`', 'far {"}->"} away'],
    ["`far { ({ { {x} } })[1] } away`", "far { ({ { {x} } })[1] } away"],
    ["`far {[[a } -> next} away`", "far {[[a } -> next} away"],
    ["`far {[===[a]===]} away`", "far {[===[a]===]} away"],
    [`\`far {[[${"a".repeat(65)}]]} away\``, `far {[[${"a".repeat(65)}]]} away`],
    ["``far `[a]` away``", "far `[a]` away"],
  ])("in choice text a raw span holding %s is raw in each part, as on a display line", async ([span, raw], context) => {
    expect(await readings(`A ${span} now`)).toEqual(both(`A [raw: ${raw}] now`));
    expect(await choiceReadings(`Go ${span} now`)).toEqual(both(`Go [raw: ${raw}] now`));
    expect(choiceTextOf(`Go ${span} now`, context)).toBe(`Go ${span} now`);
    expect(chosenOutputOf(`Go ${span} now`, context)).toBe(`Go ${span} now\nBody.\n`);
    expect(await choiceReadings(`Go [${span}] now`)).toEqual(both(`Go [[raw: ${raw}]] now`));
    expect(choiceTextOf(`Go [${span}] now`, context)).toBe(`Go ${span}`);
    expect(await opensSuppressionAt(`Go [${span}] now`, 3)).toEqual({ tree: true, vscode: true });
    expect(await choiceReadings(`Go [a] ${span} now`)).toEqual(both(`Go [a] [raw: ${raw}] now`));
    expect(chosenOutputOf(`Go [a] ${span} now`, context)).toBe(`Go ${span} now\nBody.\n`);
  });

  test("an unclosed backtick is text, and a suppression after it still opens and closes", async (context) => {
    expect(choiceTextOf("Go `far [away] now", context)).toBe("Go `far away");
    expect(chosenOutputOf("Go `far [away] now", context)).toBe("Go `far now\nBody.\n");
    expect(await opensSuppressionAt("Go `far [away] now", 8)).toEqual({ tree: true, vscode: true });
    expect(choiceTextOf("Go [far `away] now", context)).toBe("Go far `away");
    expect(chosenOutputOf("Go [far `away] now", context)).toBe("Go now\nBody.\n");
  });

  test("a raw span that opens before a bracket takes the bracket as its text, so no suppression opens", async (context) => {
    expect(await choiceReadings("Go `far [away` now] then")).toEqual(both("Go [raw: far [away] now] then"));
    expect(choiceTextOf("Go `far [away` now] then", context)).toBe("Go `far [away` now] then");
    expect(chosenOutputOf("Go `far [away` now] then", context)).toBe("Go `far [away` now] then\nBody.\n");
  });

  test("a raw span that opens inside a suppression and holds its only closer leaves the opening bracket as text", async (context) => {
    expect(await choiceReadings("Go [far `away] now` then")).toEqual(both("Go [far [raw: away] now] then"));
    expect(await opensSuppressionAt("Go [far `away] now` then", 3)).toEqual({ tree: false, vscode: false });
    expect(choiceTextOf("Go [far `away] now` then", context)).toBe("Go [far `away] now` then");
    expect(chosenOutputOf("Go [far `away] now` then", context)).toBe("Go [far `away] now` then\nBody.\n");
  });

  test.for([1, 2, 3, 4, 8])("a suppression's bracket is coloured as a raw span of %i backticks inside it is read", async (n, context) => {
    const ticks = "`".repeat(n);
    const closes = `Go [${ticks}a -> next ] b${ticks}] now`;
    expect(await opensSuppressionAt(closes, 3)).toEqual({ tree: true, vscode: true });
    expect(choiceTextOf(closes, context)).toBe("Go `a -> next ] b`");
    expect(chosenOutputOf(closes, context)).toBe("Go now\nBody.\n");
    const holds = `Go [${ticks}a ] b${ticks} now`;
    expect(await opensSuppressionAt(holds, 3)).toEqual({ tree: false, vscode: false });
    expect(choiceTextOf(holds, context)).toBe("Go [`a ] b` now");
    expect(chosenOutputOf(holds, context)).toBe("Go [`a ] b` now\nBody.\n");
  });

  test.for([1, 2, 3, 4, 5])("past an unclosed brace a run of %i backticks is text to the suppression's colour, as to its text", async (n, context) => {
    const ticks = "`".repeat(n);
    const closes = `Go [{ ${ticks}a ] b${ticks} now`;
    expect(await opensSuppressionAt(closes, 3)).toEqual({ tree: true, vscode: true });
    expect(choiceTextOf(closes, context)).not.toContain("[");
    const runsOn = `Go [{ ${ticks}a -> next b${ticks} /*\n      */ c] now`;
    expect(await opensSuppressionAt(runsOn, 3)).toEqual({ tree: false, vscode: false });
    expect(choiceTextOf(runsOn, context).startsWith("Go [")).toBe(true);
  });

  test.for([1, 2, 3])("a run of %i backticks closed only by a run of another length is text, so the bracket after it closes", async (n, context) => {
    const text = `Go [${"`".repeat(n)}a ${"`".repeat(n + 1)}] b now`;
    expect(await opensSuppressionAt(text, 3)).toEqual({ tree: true, vscode: true });
    expect(choiceTextOf(text, context)).not.toContain("[");
  });

  test("an arrow inside a raw span diverts nowhere, and one after it diverts", (context) => {
    expect(chosenOutputOf("Go `far -> next` now", context)).toBe("Go `far -> next` now\nBody.\n");
    expect(chosenOutputOf("Go `far` now -> next", context)).toBe("Go `far` now Next.\n");
  });

  test("a code span holding braces inside a styled span leaves the styled span read", async () => {
    expect(await readings("A *a `far {x -- c} away` b* c")).toEqual(
      both("A [bold: a ][bold raw: far {x -- c} away][bold:  b] c"),
    );
    expect(await choiceReadings("Go *a `far {x -- c} away` b* now")).toEqual(
      both("Go [bold: a ][bold raw: far {x -- c} away][bold:  b] now"),
    );
  });

  test("a code span holds a beat break, a comment opener and a bar as its text", async () => {
    expect(await readings("A `a > b // c | d` e")).toEqual(both("A [raw: a > b // c | d] e"));
  });

  test("in choice text a raw span holding a bracketed interpolation inside a suppression is raw", async (context) => {
    expect(await choiceReadings("Go [`far {t[1]} away`] now")).toEqual(both("Go [[raw: far {t[1]} away]] now"));
    expect(choiceTextOf("Go [`far {t[1]} away`] now", context)).toBe("Go `far {t[1]} away`");
  });
});

describe("a styling mark opens a span only where its closer follows on its line, in both grammar engines", () => {
  test("a mark that no closer follows is text", async () => {
    expect(await readings("Go *far away")).toEqual(both("Go *far away"));
    expect(await readings("Visit http://example.com today.")).toEqual(both("Visit http://example.com today."));
    expect(await readings("It is -5 degrees")).toEqual(both("It is -5 degrees"));
    expect(await readings("http://a.com and http://b.com")).toEqual(both("http://a.com and http://b.com"));
    expect(await choiceReadings("Go *far")).toEqual(both("Go *far"));
  });

  test("a closer after a beat break is text, and so is its opener", async () => {
    expect(await readings("*First > second*")).toEqual(both("*First > second*"));
    expect(await readings("*First >> second*")).toEqual(both("*First >> second*"));
    expect(await readings("*First* > *second*")).toEqual(both("[bold: First] > [bold: second]"));
  });

  test("a closer after a chain mark is text, and so is its opener", async () => {
    expect(await readings("A *x \\ y* z")).toEqual(both("A *x \\ y* z"));
  });

  test("a closer after a line comment, a tag or an arrow closes nothing", async () => {
    expect(await readings("A *a // comment*")).toEqual(both("A *a // comment*"));
    expect(await readings("A *a # tag*")).toEqual(both("A *a # tag*"));
    expect(await readings("A *a -> next*")).toEqual(both("A *a -> next*"));
  });

  test("a closer pairs with the nearest opener of its mark before it", async () => {
    expect(await readings("A *a *b* c* d")).toEqual(both("A *a [bold: b] c* d"));
    expect(await readings("A **a **b** c")).toEqual(both("A **a [bold: b] c"));
    expect(await readings("A **a *b* c** d")).toEqual(both("A **a [bold: b] c** d"));
    expect(await readings("A **a *b** c* d")).toEqual(both("A **a [bold: b** c] d"));
    expect(await choiceReadings("Go **a *b** c* now")).toEqual(both("Go **a [bold: b** c] now"));
  });

  test("a URL's slashes and a minus sign open no span, so a span around them closes where written", async () => {
    expect(await readings("A //Visit http://example.com today// b")).toEqual(both("A [italic: Visit http://example.com today] b"));
    expect(await readings("A -It is -5 degrees- b")).toEqual(both("A [strike: It is -5 degrees] b"));
    expect(await readings("A --It is -5 degrees-- b")).toEqual(both("A [strike: It is -5 degrees] b"));
    expect(await choiceReadings("Go /to http://a.com/ now")).toEqual(both("Go [italic: to http://a.com] now"));
    expect(await readings("A -It is -.5 degrees- b")).toEqual(both("A [strike: It is -.5 degrees] b"));
    expect(await readings("A -5- and --5-- b")).toEqual(both("A -5- and --5-- b"));
  });

  test("slashes after a run of colons open a span, so italic nests inside shaky text", async () => {
    expect(await readings("A ::/word/:: b")).toEqual(both("A [italic shaky: word] b"));
  });

  test("a nested italic holds no opener of the span around it, as every other nested span does", async () => {
    expect(await readings("A */a *b/* c")).toEqual(both("A *[italic: a *b]* c"));
    expect(await readings("A *_a *b_* c")).toEqual(both("A *[underline: a *b]* c"));
  });

  test("a span's scan reads a word past ASCII whole, so an arm's end inside it ends nothing", async () => {
    expect(await readings("cycle | *a caféend b* | c end")).toEqual(both("cycle | [bold: a caféend b] | c end"));
  });

  test("an index follows only a name or a parenthetical, so a bracket after a number or a literal ends the interpolation and the beat break after it ends the bold", async () => {
    expect(await readings("A *a {[1] > b} c*")).toEqual(both("A [bold: a {[1]] > b} c*"));
    expect(await readings("A *a {1[2] > b} c*")).toEqual(both("A [bold: a {1[2]] > b} c*"));
    expect(await readings("A *a {true[1] > b} c*")).toEqual(both("A [bold: a {true[1]] > b} c*"));
    expect(await readings("A *a {t[1]} c* d")).toEqual(both("A [bold: a {t[1]} c] d"));
    expect(await readings("A *a {f(x)[1]} c* d")).toEqual(both("A [bold: a {f(x)[1]} c] d"));
  });

  test("a number's tail, an arrow or a colon outside a method call opens no index, so the bold ends at the beat break after it", async () => {
    expect(await readings("A *a {1e2[1] > b} c*")).toEqual(both("A [bold: a {1e2[1]] > b} c*"));
    expect(await readings("A *a {0x1[1] > b} c*")).toEqual(both("A [bold: a {0x1[1]] > b} c*"));
    expect(await readings("A *a {-> foo[1] > b} c*")).toEqual(both("A [bold: a {-> foo[1]] > b} c*"));
    expect(await readings("A *a {:b[1] > c} d*")).toEqual(both("A [bold: a {:b[1]] > c} d*"));
    expect(await readings("A *a {: (x > b) > c} d*")).toEqual(both("A [bold: a {: (x > b)] > c} d*"));
    expect(await readings("A *a {x:upper()} c* d")).toEqual(both("A [bold: a {x:upper()} c] d"));
  });

  test("an index or a member after `new` and a name is part of the value, so a `>` after it compares", async () => {
    for (const value of ["foo[1]", "new Foo[1]", "new Foo[1 > 2]", "new item.sword[1]", "new item.sword.sharpness"]) {
      expect(await readings(`A *a {${value} > b} c*`)).toEqual(both(`A [bold: a {${value} > b} c]`));
    }
  });

  test("a number is read whole, as Luau reads it, so no part of it opens an index", async () => {
    for (const number of ["1e+_1", "1e-_1", ".5e+_1", "0b1e+_1", "0_b1e+_1", "1.e+_1", "1_e+_1", "1_.e+_1", "1_._1", "1_._", "1_.e1", "1_._e1", "1e+1_._1"]) {
      expect(await readings(`A *a {${number}[1] > b} c*`)).toEqual(both(`A [bold: a {${number}[1]] > b} c*`));
    }
    expect(await readings("A *a {1e+_1:nil(1 > b) > c} d*")).toEqual(both("A [bold: a {1e+_1:nil(1 > b)] > c} d*"));
    expect(await readings("A *a {1_000.5e+_1 + 0x_ff + 0b1_0} c* d")).toEqual(both("A [bold: a {1_000.5e+_1 + 0x_ff + 0b1_0} c] d"));
  });

  test("a method's name is no literal, as Luau reads it, so `:true(` opens no call", async () => {
    for (const literal of ["true", "false", "nil"]) {
      expect(await readings(`Look for *a {x, y:${literal}(1 > b) > c} d*`)).toEqual(
        both(`Look for [bold: a {x, y:${literal}(1 > b)] > c} d*`),
      );
    }
    expect(await readings("Look for *a {x, y:upper(1)} c* d")).toEqual(both("Look for [bold: a {x, y:upper(1)} c] d"));
  });

  test("a color call in a Luau string ends inside the string, so a span over it closes at its own closer", async () => {
    expect(await readings('A *a {"rgb(1"} c* )')).toEqual(both('A [bold: a {"rgb(1"} c] )'));
    expect(await readings("A *a {'hsl(1'} c* )")).toEqual(both("A [bold: a {'hsl(1'} c] )"));
    expect(await readings("A *a {`rgba(1`} c* )")).toEqual(both("A [bold: a {`rgba(1`} c] )"));
    expect(await readings("A *a {[[hsla(1]]} c* )")).toEqual(both("A [bold: a {[[hsla(1]]} c] )"));
    expect(await readings('A *a {("rgb(1") } c*')).toEqual(both('A [bold: a {("rgb(1") } c]'));
    expect(await readings('cycle | *a {"rgb(1"} c* ) | b end')).toEqual(both('cycle | [bold: a {"rgb(1"} c] ) | b end'));
    expect(await choiceReadings("Go *a {[[rgb(1]]} c* )")).toEqual(both("Go [bold: a {[[rgb(1]]} c] )"));
  });

  test("a closed color call in a Luau string still reads as a color", () => {
    const source = displayScript('A {"rgb(1, 2, 3)"} and {"hsla(1, 2%, 3%, 0.5)"}');
    const colors: string[] = [];
    const cursor = parseSource(source).cursor();
    do {
      if (cursor.name === "RGBColor" || cursor.name === "HSLColor") colors.push(source.slice(cursor.from, cursor.to));
    } while (cursor.next());
    expect(colors).toEqual(["rgb(1, 2, 3)", "hsla(1, 2%, 3%, 0.5)"]);
  });

  test("an escaped mark of a span's own kind is the span's text", async () => {
    expect(await readings("A *a \\*b c* d")).toEqual(both("A [bold: a *b c] d"));
    expect(await readings("A **a \\*b c** d")).toEqual(both("A [bold: a *b c] d"));
  });

  test("a nested span of a longer run holds a shorter run of its own mark as text", async () => {
    expect(await readings("A /x **a* b**/ y")).toEqual(both("A [italic: x ][bold italic: a* b] y"));
  });

  test("an escaped closing bracket inside a suppression is the span's text", async () => {
    expect(await choiceReadings("Go [a *b \\] c*] now")).toEqual(both("Go [a [bold: b ] c]] now"));
  });

  test("a span closes across an interpolation whatever its code, and at the beat break in one its code ends early", async () => {
    expect(await readings("A *{f(x)}* b")).toEqual(both("A [bold: {f(x)}] b"));
    expect(await readings("A *{t[1] .. \"s\"}* b")).toEqual(both("A [bold: {t[1] .. \"s\"}] b"));
    expect(await readings("A *{{x}}* b")).toEqual(both("A [bold: {{x}}] b"));
    expect(await readings("A *{if a then b else c}* b")).toEqual(both("A [bold: {if a then b else c}] b"));
    expect(await readings("A *a {) > b} c*")).toEqual(both("A [bold: a {)] > b} c*"));
    expect(await readings("A *a {{x} > b} c*")).toEqual(both("A [bold: a {{x}] > b} c*"));
    expect(await readings("A *a {\"}\"} c* b")).toEqual(both("A [bold: a {\"}\"} c] b"));
    expect(await readings("A *a /{x}/ b* c")).toEqual(both("A [bold: a ][bold italic: {x}][bold:  b] c"));
    expect(await readings("A *a /{f(x)}/ b* c")).toEqual(both("A [bold: a ][bold italic: {f(x)}][bold:  b] c"));
  });

  test("in choice text a span closes across an interpolation the choice text keeps whole, however deep its tables", async () => {
    expect(await choiceReadings("Go *far {#{{{{1}}}}} away* now")).toEqual(both("Go [bold: far {#{{{{1}}}}} away] now"));
    expect(await choiceReadings("Go *a {\"}\"} c* now")).toEqual(both("Go [bold: a {\"}\"} c] now"));
    expect(await choiceReadings("Go *a {) /*c*/ > b} c* now")).toEqual(both("Go [bold: a {)] > b} c* now"));
  });

  const LITERAL = `store t = ""\n`;

  const MARKED_PLACES: [where: string, source: (text: string) => string][] = [
    ["a story line", (text) => displayScript(`A ${text} b`)],
    ["a cue's display text", (text) => displayScript(`ADA: A ${text} b`)],
    ["an alternator's arm", (text) => displayScript(`cycle | A ${text} | b end`)],
    ["a glued alternator's arm", (text) => displayScript(`x .. cycle|A ${text}|b .. y`)],
    ["choice text", (text) => choiceScript(`A ${text} b`)],
    ["a story-text literal", (text) => `${LITERAL}scene start\n  & t = @\`A ${text} b\`\nend\n`],
  ];

  test.each(MARKED_PLACES)("in %s, marks around an interpolation open whatever its code holds (I-4058)", async (where, source) => {
    for (const code of [
      'if won then "yes" else "no"',
      "f(g(x))",
      '"}"',
      "'{'",
      "[[ } ]]",
      'x == 1 and "it\'s"',
      "a :: number",
      "function() return 1 end",
      "#{{{{{{{1}}}}}}}",
    ]) {
      const text = `*{${code}}*`;
      const reading = `[bold: {${code}}]`;
      expect(await readingsOf(source(text), text), code).toEqual(both(reading));
    }
    const broken = "*a {) > b} c*";
    const readsOn = where === "a story-text literal" || where === "choice text";
    expect(await readingsOf(source(broken), broken)).toEqual(both(readsOn ? "[bold: a {) > b} c]" : "[bold: a {)] > b} c*"));
  });

  test("marks around a `{` that a quote or a long bracket leaves open are text", async () => {
    for (const line of ['A *a {"} b* c', "A *a {[[} b* c", "A *a {{{{{1}} \"} b* c", "A *a {[==[} b* c", "A *a {[===[} ]=] b* c", "A *{[===[ } ]==]} b*", "A *{[====[ }a* ]====]} b"]) {
      expect((await readings(line)).tree).toBe(line);
    }
  });

  test("a brace, a mark or another level's closer in a long bracket of level 0 to 3 is text to the scan (I-4058)", async () => {
    for (const [open, close] of [["[[", "]]"], ["[=[", "]=]"], ["[==[", "]==]"], ["[===[", "]===]"], ["--[==[", "]==]"], ["[===[ ]==]", "]===]"], ["[==[ ]===]", "]==]"], ["[==[ ]=]", "]==]"]]) {
      const line = `A *{x ${open} }a* ${close}} b`;
      expect((await readings(line)).tree).toBe(line);
      expect(await readings(`A *{x ${open} }a* ${close}}* b`)).toEqual(both(`A [bold: {x ${open} }a* ${close}}] b`));
    }
  });

  test("a brace and a mark in a string that a backtick string's code holds, or in a regex literal, are text to the scan (I-4058)", async () => {
    for (const code of ["`a {`}*`} b`", "@`a {`}*`} b`", "`a {\"}*\"} b`", "`a { `x` .. '}*' } b`", "tostring(@/a}* /)", "s:match(@/\\/}*/)"]) {
      expect((await readings(`A *{${code}} c`)).tree).toBe(`A *{${code}} c`);
      expect(await readings(`A *{${code}}* c`)).toEqual(both(`A [bold: {${code}}] c`));
      expect(await choiceReadings(`Go *{${code}}* now`)).toEqual(both(`Go [bold: {${code}}] now`));
    }
    for (const line of ["A *{`{`}* c", "A *{@/a}* c", "A *{`a {@/`}*/} b`} c", "A *{`a {[[`}*]]} b`} c"]) {
      expect((await readings(line)).tree).toBe(line);
    }
    expect(await readings("A *{x @ y}* c")).toEqual(both("A [bold: {x @ y}] c"));
  });

  test("a span closes before a span of another mark that it holds could close, which is text", async () => {
    expect(await readings("A *a /b* c/ d")).toEqual(both("A [bold: a /b] c/ d"));
    expect(await readings("A /a *b/ c* d")).toEqual(both("A [italic: a *b] c* d"));
    expect(await choiceReadings("Go *a /b* c/ now")).toEqual(both("Go [bold: a /b] c/ now"));
  });

  test("a span holds a closed span of another mark, and an unclosed mark inside it is text", async () => {
    expect(await readings("A */x/* b")).toEqual(both("A [bold italic: x] b"));
    expect(await readings("A *a /b/ c* d")).toEqual(both("A [bold: a ][bold italic: b][bold:  c] d"));
    expect(await readings("A *a _b c* d")).toEqual(both("A [bold: a _b c] d"));
    expect(await choiceReadings("Go */x/* now")).toEqual(both("Go [bold italic: x] now"));
    expect(await choiceReadings("Go [*/x/*] now")).toEqual(both("Go [[bold italic: x]] now"));
  });

  test("a span inside a span holds no span itself", async () => {
    expect(await readings("A */_x_/* b")).toEqual(both("A *[italic underline: x]* b"));
  });

  test("a bar or a `..` outside an alternator is text inside a span", async () => {
    expect(await readings("Press *yes | no* to go.")).toEqual(both("Press [bold: yes | no] to go."));
    expect(await readings("Press *a|b* now.")).toEqual(both("Press [bold: a|b] now."));
    expect(await readings("Wait *one .. two* beats.")).toEqual(both("Wait [bold: one .. two] beats."));
    expect(await choiceReadings("Choose *A | B* now")).toEqual(both("Choose [bold: A | B] now"));
  });

  test("a span in an alternator's arm closes before the arm's bar and the closing glue, and a mark no closer follows there is text", async () => {
    expect(await readings("x .. cycle|*a*|b .. y")).toEqual(both("x .. cycle|[bold: a]|b .. y"));
    expect(await readings("x .. cycle|a|*b c*|d .. y")).toEqual(both("x .. cycle|a|[bold: b c]|d .. y"));
    expect(await readings("x .. cycle|*a|b* .. y")).toEqual(both("x .. cycle|*a|b* .. y"));
    expect(await readings("x .. cycle|a|*b c .. y*")).toEqual(both("x .. cycle|a|*b c .. y*"));
    expect(await readings("x .. cycle|/a b|c/ .. y")).toEqual(both("x .. cycle|/a b|c/ .. y"));
    expect(await choiceReadings("Go .. cycle|*a*|b .. now")).toEqual(both("Go .. cycle|[bold: a]|b .. now"));
    expect(await choiceReadings("Go .. cycle|*a|b* .. now")).toEqual(both("Go .. cycle|*a|b* .. now"));
  });

  test("a span in a one-line alternator's arm closes before the arm's bar and the alternator's end, and a `..` there is text", async () => {
    expect(await readings("cycle | a | *b* end")).toEqual(both("cycle | a | [bold: b] end"));
    expect(await readings("cycle | *a | b* end")).toEqual(both("cycle | *a | b* end"));
    expect(await readings("cycle\n  | a\n  | *b\nend")).toEqual(both("cycle\n  | a\n  | *b\nend"));
    expect(await readings("cycle | *one .. two* | b end")).toEqual(both("cycle | [bold: one .. two] | b end"));
  });

  test("a one-line alternator whose last arm holds an unclosed span still ends at its `end`", (context) => {
    const compiler = testCompiler();
    const text = `${VALUES}scene start\n  cycle\n    | a\n    | *b\n  end\n  Next line.\n  done\nend\n`;
    compiler.configure({
      files: [
        { uri: "inmemory:///main.sd", type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" } as any,
      ],
    });
    const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
    const errors = Object.values(result.program.diagnostics ?? {})
      .flat()
      .filter((d: any) => d.severity === 1);
    expect(errors).toEqual([]);
    expect(recordedScript(text, context).ContinueMaximally()).toBe("a\nNext line.\n");
  });

  test("punctuation just inside the marks is the span's text", async () => {
    expect(await readings('A *"No money"* b')).toEqual(both('A [bold: "No money"] b'));
    expect(await readings("A /(softly)/ b")).toEqual(both("A [italic: (softly)] b"));
  });

  test("a mark opens no span where nothing but whitespace or the span's end follows it", async () => {
    expect(await readings("A * b")).toEqual(both("A * b"));
    expect(await readings("A *")).toEqual(both("A *"));
    expect(await readings("A *> b")).toEqual(both("A *> b"));
  });

  test("one or two dashes open a span, so an em-dash, three dashes and an arrow stay text", async () => {
    expect(await readings("Wait -- no --stop")).toEqual(both("Wait -- no --stop"));
    expect(await readings("A --struck-- b")).toEqual(both("A [strike: struck] b"));
    expect(await readings("A word--word -- and ---x--- b")).toEqual(both("A word--word -- and ---x--- b"));
    expect(await readings("A -a-- b-")).toEqual(both("A [strike: a-- b]"));
    expect(await choiceReadings("Go --struck-- now")).toEqual(both("Go [strike: struck] now"));
  });

  test("a slash before a star opens a block comment and no span", async () => {
    expect(await readings("A /* c */ b")).toEqual(both("A b"));
  });

  test("a block display line may begin with a doubled slash that opens a span", async () => {
    const source = `${VALUES}scene start\n  :\n    //italic// now\n    Next.\nend\n`;
    expect(await readingsOf(source, "//italic// now")).toEqual(both("[italic: italic] now"));
  });

  test("a line at a block's own indent that begins with a doubled slash and text ends the block, as a comment does not", async () => {
    const source = `${VALUES}scene start\n  NOVA:\n    Hello.\n  //italic// now\nend\n`;
    expect(await readingsOf(source, "//italic// now")).toEqual(both("[italic: italic] now"));
  });

  test("glue that ends a line ends the text a span's closer is looked for in", async () => {
    expect(await readings("A _hello ..")).toEqual(both("A _hello .."));
    expect(await readings("A -hello ..")).toEqual(both("A -hello .."));
    expect(await readings("A _hello_ ..")).toEqual(both("A [underline: hello] .."));
    expect(await readings("A _hello_..")).toEqual(both("A [underline: hello].."));
  });

  test.each([
    ["A \\*b* c", "A *b* c"],
    ["A \\-b- c", "A -b- c"],
    ["A \\/b/ c", "A /b/ c"],
    ["A \\_b_ c", "A _b_ c"],
    ["A \\~~b~~ c", "A ~~b~~ c"],
  ])("an escaped mark shows as itself and opens no span where its closer follows: %s", async (line, reading) => {
    expect(await readings(line)).toEqual(both(reading));
  });

  test("a run of exactly the opener's length closes it", async () => {
    expect(await readings("A **a* b** c")).toEqual(both("A [bold: a* b] c"));
  });

  test.each(LINES.map((entry) => [entry.line, entry] as const))("%s", async (_name, entry) => {
    expect(await readings(entry.line)).toEqual(both(entry.styled));
  });
});
