import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { writtenParts, type StoryPart } from "../../src/display/storyParts";
import { recordedScript, type RecordingContext } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { treeScopeStackAt, vscodeScopeStacksPerChar } from "./scopeEquality";

const SCOPE_STYLES: [scope: string, style: string][] = [
  ["markup.other.bold.sd", "bold"],
  ["markup.other.italic.sd", "italic"],
  ["markup.other.underline.sd", "underline"],
  ["markup.other.strikethrough.sd", "strike"],
  ["constant.character.escape.centered.sd", "centered"],
  ["markup.emphasis.tilde.sd", "wavy"],
  ["markup.emphasis.colon.sd", "shaky"],
];

const SUPPRESSION_BRACKET = /^punctuation\.definition\.template-expression\.(begin|end)\.choice\.suppression\.sd$/;

const stylesOf = (scopes: string[]): string => {
  const styles = SCOPE_STYLES.filter(([scope]) => scopes.includes(scope)).map(([, style]) => style);
  if (scopes.filter((scope) => scope.startsWith("markup.raw.")).length >= 2) styles.push("raw");
  if (scopes.some((scope) => SUPPRESSION_BRACKET.test(scope))) styles.push("bracket");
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

const choiceScript = (text: string) =>
  `${VALUES}scene start\n  choose\n    + ${text}\n      Body.\n      done\n  end\nend\nscene next\n  Next.\n  done\nend\n`;

const displayScript = (text: string) => `${VALUES}scene start\n  ${text}\n  done\nend\n`;

async function choiceReadings(text: string) {
  const source = choiceScript(text);
  const from = source.indexOf(`+ ${text}`) + 2;
  const tree = parseSource(source);
  const vscode = await vscodeScopeStacksPerChar(source);
  const hidden = new Set<number>();
  const cursor = tree.cursor();
  do {
    if (/^Span(?:Open|Close)Mark$/.test(cursor.name) || cursor.name === "EscapeMark") {
      for (let i = cursor.from; i < cursor.to; i++) hidden.add(i);
    }
  } while (cursor.next());
  const treeCells: { char: string; style: string }[] = [];
  const vscodeCells: { char: string; style: string }[] = [];
  let doubled = false;
  for (let i = from; i < from + text.length; i++) {
    const treeScopes = treeScopeStackAt(tree, i);
    for (const [scope] of SCOPE_STYLES) {
      if (treeScopes.filter((s) => s === scope).length > 1 || (vscode[i] ?? []).filter((s) => s === scope).length > 1) {
        doubled = true;
      }
    }
    if (hidden.has(i)) continue;
    treeCells.push({ char: source[i]!, style: stylesOf(treeScopes) });
    vscodeCells.push({ char: source[i]!, style: stylesOf(vscode[i] ?? []) });
  }
  return { tree: show(treeCells), vscode: show(vscodeCells), doubled };
}

const compile = (source: string, context: RecordingContext) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  const errors = Object.values(result.program.diagnostics ?? {})
    .flat()
    .filter((d: any) => d?.severity === 1)
    .map((d: any) => (typeof d.message === "string" ? d.message : d.message.value));
  return { story: recordedScript(source, context), errors };
};

const choiceOutcome = (text: string, context: RecordingContext) => {
  const { story, errors } = compile(choiceScript(text), context);
  story.Continue();
  const labels = story.currentChoices.map((choice) => writtenParts(choice.parts as unknown as StoryPart[]));
  story.ChooseChoiceIndex(0);
  let chosen = "";
  while (story.canContinue) {
    story.Continue();
    chosen += writtenParts(story.currentParts);
  }
  return { errors, labels, chosen };
};

const displayOutput = (text: string, context: RecordingContext) => compile(displayScript(text), context).story.ContinueMaximally();

const both = (reading: string) => ({ tree: reading, vscode: reading, doubled: false });

const MARK_STYLES: [mark: string, style: string][] = [
  ["*", "bold"],
  ["**", "bold"],
  ["/", "italic"],
  ["_", "underline"],
  ["-", "strike"],
  ["^", "centered"],
  ["~~", "wavy"],
  ["::", "shaky"],
];

const OPEN = "[bracket: []";
const CLOSE = "[bracket: ]]";

const AT_A_BRACKET: [text: string, reading: string][] = MARK_STYLES.flatMap(([mark, style]) => [
  [`Go ${mark}a [b${mark} c] d`, `Go ${mark}a ${OPEN}b${mark} c${CLOSE} d`],
  [`Go ${mark}a [b] c${mark} d`, `Go ${mark}a ${OPEN}b${CLOSE} c${mark} d`],
  [`Go [a ${mark}b] c${mark} d`, `Go ${OPEN}a ${mark}b${CLOSE} c${mark} d`],
  [`Go ${mark}a${mark} [${mark}b${mark}] ${mark}c${mark} d`, `Go [${style}: a] ${OPEN}[${style}: b]${CLOSE} [${style}: c] d`],
]);

describe("a closer past its choice region's end, a suppression bracket included, closes nothing", () => {
  test.each(AT_A_BRACKET)("both grammar engines read %s", async (text, reading) => {
    expect(await choiceReadings(text)).toEqual(both(reading));
  });

  test("the label and the output write both marks of a span the bracket splits as text", (context) => {
    expect(choiceOutcome("Cross *far [away] now* x", context)).toEqual({
      errors: [],
      labels: ["Cross *far away"],
      chosen: "Cross *far now* x\nBody.\n",
    });
  });

  test("the label and the output write a span closed before the bracket as its tag", (context) => {
    expect(choiceOutcome("Cross *far* [away] now x", context)).toEqual({
      errors: [],
      labels: ["Cross <b=1>far</b> away"],
      chosen: "Cross <b=1>far</b> now x\nBody.\n",
    });
  });
});

describe("a raw span in choice text holds a bracket as its text, as a code span holds a link bracket in CommonMark", () => {
  test.for<[string, string, string[], string]>([
    ["Go `a [b` c] d", "Go [raw: a [b] c] d", ["Go `a [b` c] d"], "Go `a [b` c] d\nBody.\n"],
    ["Go `a [b] c` d", "Go [raw: a [b] c] d", ["Go `a [b] c` d"], "Go `a [b] c` d\nBody.\n"],
    ["Go [a `b] c` d", "Go [a [raw: b] c] d", ["Go [a `b] c` d"], "Go [a `b] c` d\nBody.\n"],
  ])("%s opens no suppression", async ([text, reading, labels, chosen], context) => {
    expect(await choiceReadings(text)).toEqual(both(reading));
    expect(choiceOutcome(text, context)).toEqual({ errors: [], labels, chosen });
  });
});

describe("a glued alternator in choice text is read as the grammar marks it", () => {
  test.for<[string, string]>([
    ["Alt .. cycle |a|b .. now", "Alt a now"],
    ["Alt .. cycle |a {x}|b .. now", "Alt a plain now"],
  ])("%s reads an arm in the label and the output, as the same display line does", ([text, shown], context) => {
    expect(displayOutput(text, context).trim()).toBe(shown);
    const outcome = choiceOutcome(text, context);
    expect(outcome.errors).toEqual([]);
    expect(outcome.labels).toEqual([shown]);
    expect(outcome.chosen).not.toMatch(/\||\.\.|cycle/);
  });
});

describe("a suppression's opening bracket is an edge of the text it holds, so a glued alternator opens right after it", () => {
  test.for<[string, string, string]>([
    ["Go [.. cycle |a|b .. now]", "Go a now", "Go\nBody.\n"],
    ["Go [.. cycle |a|b ..]", "Go a", "Go\nBody.\n"],
    ["Go [.. cycle |*a* {x}|b .. now] on", "Go <b=1>a</b> plain now", "Go on\nBody.\n"],
    ["[.. plural(2) |one|many .. left]", "many left", "Body.\n"],
    ["Go [.. cycle |a|b .. see [.. cycle |c|d .. now]", "Go a see [.. cycle |c|d .. now", "Go\nBody.\n"],
  ])("%s shows an arm in the label", ([text, label, chosen], context) => {
    expect(choiceOutcome(text, context)).toEqual({ errors: [], labels: [label], chosen });
  });

  test.for<[string, string]>([
    ["Go [see [.. cycle |a|b .. now]", "Go see [.. cycle |a|b .. now"],
    ["Go [... cycle |a|b .. now]", "Go ... cycle |a|b .. now"],
    ["Go [.. now a..b]", "Go .. now a..b"],
  ])("%s holds no alternator", ([text, label], context) => {
    expect(choiceOutcome(text, context)).toEqual({ errors: [], labels: [label], chosen: "Go\nBody.\n" });
  });
});

describe("a backslash before a suppression bracket escapes it", () => {
  test("an escaped bracket is text in the label and the output, and the grammar opens no suppression", async (context) => {
    expect(choiceOutcome("Go \\[a] b", context)).toEqual({ errors: [], labels: ["Go [a] b"], chosen: "Go [a] b\nBody.\n" });
    expect(await choiceReadings("Go \\[a] b")).toEqual(both("Go [a] b"));
  });

  test("a later bracket still suppresses", async (context) => {
    expect(choiceOutcome("Go \\[a] [b] c", context)).toEqual({ errors: [], labels: ["Go [a] b"], chosen: "Go [a] c\nBody.\n" });
    expect(await choiceReadings("Go \\[a] [b] c")).toEqual(both("Go [a] [bracket: []b[bracket: ]] c"));
  });
});

describe("a styled span around an interpolation that ends early opens no second span", () => {
  test.each(["Go *far {x ] *y* away* now", "Go *far {x )) * away* now", "Go _far {x ] _ away_ now"])(
    "%s never stacks one style twice",
    async (text) => {
      expect((await choiceReadings(text)).doubled).toBe(false);
    },
  );
});
