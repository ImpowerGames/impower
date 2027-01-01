import type { StoryPart } from "../../../src/display/storyParts";
import { coded } from "../../reportText";
import { shownParts } from "../../runtime/runtimeRecordingHarness";
import { armsOf, headOf, indented, KEYWORDS, oneLine, otherArm, overLines, passValue, playsInRandomOrder, runsFullList, type Keyword } from "./alternators";
import type { ExpectedReport, ReportedCase } from "./exits";
import { declarationsFor } from "./sweep";

export interface StoryCase {
  readonly name: string;
  readonly lines: readonly string[];
  readonly transcript: readonly string[];
  readonly errors: readonly string[];
}

export interface StoryBatch {
  readonly name: string;
  readonly keyword: Keyword;
  readonly place: string;
  readonly cases: readonly StoryCase[];
}

const AWAY = "away";

export const storyScript = (cases: readonly StoryCase[]): string => {
  const scenes = cases.flatMap(({ lines }, i) => {
    const next = i + 1 < cases.length ? [`  -> case${i + 1}`] : [];
    const leaves = lines.some((line) => line.includes(`-> ${AWAY}`));
    return [
      `scene case${i}`,
      `  Case ${i}.`,
      "  & n = 0",
      ...indented(lines).map((line) => line.replaceAll(`-> ${AWAY}`, `-> ${AWAY}${i}`)),
      "  After {n}.",
      ...next,
      "end",
      ...(leaves ? [`scene ${AWAY}${i}`, "  Away.", "  Far.", ...next, "end"] : []),
    ];
  });
  return ["store n = 0", ...declarationsFor(scenes), "scene start", "  -> case0", "end", ...scenes, ""].join("\n");
};

interface PlayedStory {
  readonly canContinue: boolean;
  readonly currentParts: readonly StoryPart[];
  readonly currentTags: readonly string[] | null;
  readonly currentChoices: readonly { readonly text: string }[];
  Continue(): unknown;
  ChooseChoiceIndex(index: number): void;
}

export const transcriptOf = (story: PlayedStory): string[] => {
  const transcript: string[] = [];
  for (;;) {
    while (story.canContinue) {
      story.Continue();
      const shown = [shownParts(story.currentParts).replace(/\n$/, ""), ...(story.currentTags ?? []).map((tag) => `#${tag}`)].join(" ");
      if (shown !== "") transcript.push(shown);
    }
    if (story.currentChoices.length === 0) return transcript;
    transcript.push(`? ${story.currentChoices.map((choice) => choice.text).join(" | ")}`);
    story.ChooseChoiceIndex(0);
  }
};

export const transcriptsOf = (cases: readonly StoryCase[], transcript: readonly string[]): string[] => {
  const shown: string[][] = cases.map(() => []);
  let at = 0;
  for (const line of transcript) {
    const [, index] = /^Case (\d+)\.$/.exec(line) ?? [];
    if (index === undefined) {
      shown[at]!.push(line);
    } else {
      at = Number(index);
    }
  }
  return cases.map(({ name }, i) => `${name} => ${shown[i]!.join(" / ")}`);
};

export const transcriptsExpected = (cases: readonly StoryCase[]): string[] => cases.map(({ name, transcript }) => `${name} => ${transcript.join(" / ")}`);

interface TextContent {
  readonly name: string;
  readonly line: string;
  readonly shown: string;
  readonly tag?: string;
  readonly leaves?: true;
}

const TEXTS: readonly TextContent[] = [
  { name: "plain text", line: "Hello there", shown: "Hello there" },
  { name: "text with emphasis marks", line: "a *b* _c_ **d** e", shown: "a <b=1>b</b> <u=1>c</u> <b=2>d</b> e" },
  { name: "an escape", line: String.raw`a \*b\* c`, shown: "a *b* c" },
  { name: "an interpolation", line: "{x}", shown: "5" },
  { name: "an interpolation between words", line: "a {x + 1} b", shown: "a 6 b" },
  { name: "a call shorthand", line: "{{called}}", shown: "5" },
  { name: "a call shorthand between words", line: "a {{called}} b", shown: "a 5 b" },
  { name: "a tag", line: "a # tag", shown: "a", tag: "tag" },
  { name: "a divert", line: `-> ${AWAY}`, shown: "Away.", leaves: true },
  { name: "a divert after words", line: `a -> ${AWAY}`, shown: "a Away.", leaves: true },
  { name: "a divert, then a tag", line: `-> ${AWAY} # tag`, shown: "Away.", tag: "tag", leaves: true },
  { name: "a set in braces", line: "a {cycle | 1 | 2 end} b", shown: "a 1 b" },
];
const SHORT_TEXTS = new Set(["plain text", "an interpolation", "a tag", "a divert"]);

const AFTER = "After 0.";

const transcriptIn = ({ shown, tag, leaves }: TextContent, before = "", after = ""): string[] => [
  `${before}${shown}${leaves ? "" : after}${tag ? ` #${tag}` : ""}`,
  leaves ? "Far." : AFTER,
];

export interface Form {
  readonly name: string;
  errorsUnder(keyword: Keyword): readonly string[];
  write(keyword: Keyword, first: string, other: string): readonly string[];
  readonly before?: string;
  readonly after?: string;
}

const lineErrorUnder = (keyword: Keyword): string =>
  keyword === "match" || keyword === "plural" ? coded("block-after-keyword-value", { keyword }) : coded("block-after-keyword", { header: keyword });

export const SEVERAL_LINES: Form = { name: "a set over several lines", errorsUnder: () => [], write: overLines };
export const ONE_LINE: Form = {
  name: "a set on one line",
  errorsUnder: (keyword) => [lineErrorUnder(keyword)],
  write: (keyword, first, other) => [oneLine(keyword, first, other)],
};
const GLUED: Form = {
  name: "a set glued into a line",
  errorsUnder: () => [],
  write: (keyword, first, other) => [`Line .. ${headOf(keyword, "(1)")} | ${armsOf(keyword, first, other).join(" | ")} .. rest`],
  before: "Line ",
  after: " rest",
};
const FORMS = [SEVERAL_LINES, ONE_LINE, GLUED];

const textCase = (content: TextContent, keyword: Keyword, { errorsUnder, write, before, after }: Form): StoryCase => ({
  name: content.name,
  lines: write(keyword, content.line, otherArm(keyword, content.line, "other")),
  transcript: transcriptIn(content, before, after),
  errors: errorsUnder(keyword),
});

interface LinesContent {
  readonly name: string;
  readonly lines: readonly string[];
  readonly shows: readonly string[];
  readonly showsInBothArms?: readonly string[];
  readonly within?: "a loop" | "a menu";
}

const LINES: readonly LinesContent[] = [
  { name: "an `&` statement", lines: ["& n = n + 1"], shows: ["After 1."] },
  { name: "a reassignment", lines: ["n = n + 1"], shows: ["After 1."] },
  { name: "text, a statement and text", lines: ["One.", "& n = n + 1", "Two {n}."], shows: ["One.", "Two 1.", "After 1."] },
  { name: "an `if` block", lines: ["if x == 5 then", "  In.", "else", "  Out.", "end"], shows: ["In.", AFTER] },
  { name: "a `for` loop", lines: ["for i = 1, 2 do", "  Pass {i}.", "end"], shows: ["Pass 1.", "Pass 2.", AFTER] },
  { name: "a set over several lines", lines: ["queue", "  | p", "  | q", "end"], shows: ["p", AFTER] },
  { name: "a glued set", lines: ["a .. queue | p | q .. b"], shows: ["a p b", AFTER] },
  { name: "`break` in a loop", lines: ["break"], within: "a loop", shows: ["Row 1.", AFTER] },
  { name: "`break` after a statement in a loop", lines: ["n = 1; break"], within: "a loop", shows: ["Row 1.", "After 1."] },
  { name: "`break` in an `if` in a loop", lines: ["if x == 5 then", "  break", "end"], within: "a loop", shows: ["Row 1.", AFTER] },
  {
    name: "`continue` in a loop",
    lines: ["continue"],
    within: "a loop",
    shows: ["Row 1.", "Row 2.", "other", "Below 2.", AFTER],
    showsInBothArms: ["Row 1.", "Row 2.", AFTER],
  },
  { name: "an option of a menu", lines: ["+ Pick", "  Picked."], within: "a menu", shows: ["? Pick", "Pick", "Picked.", AFTER] },
];
const SHORT_LINES = new Set(["an `&` statement", "a reassignment", "an `if` block", "`break` in a loop"]);

const placedIn = (within: LinesContent["within"], set: readonly string[]): readonly string[] => {
  if (within === "a loop") {
    return ["for i = 1, 2 do", "  Row {i}.", ...indented(set), "  Below {i}.", "end"];
  }
  return within === "a menu" ? ["choose", ...indented(set), "end"] : set;
};

const linesCase = ({ name, lines, shows, showsInBothArms, within }: LinesContent, keyword: Keyword): StoryCase => {
  const written = lines.join("\n  ");
  const other = within === "a menu" ? undefined : otherArm(keyword, written, "other");
  return {
    name,
    lines: placedIn(within, overLines(keyword, written, other, within === "a loop" ? passValue(keyword) : undefined)),
    transcript: (playsInRandomOrder(keyword) && showsInBothArms) || shows,
    errors: [],
  };
};

const chosenLines = (keyword: Keyword): StoryCase[] => {
  const option = (name: string, set: string): StoryCase => ({
    name,
    lines: ["choose", `  + Go ${set} now`, "end"],
    transcript: ["? Go one now", "Go one now", AFTER],
    errors: [],
  });
  const arms = (first: string, other: string) => armsOf(keyword, first, otherArm(keyword, first, other)).join(" | ");
  return [
    option("a set in braces", `{${headOf(keyword)} | ${arms('"one"', '"two"')} end}`),
    option("a glued set", `.. ${headOf(keyword, "(1)")} | ${arms("one", "two")} ..`),
  ];
};

const plain = (name: string, lines: readonly string[], transcript: readonly string[]): StoryCase => ({ name, lines, transcript, errors: [] });
const plainTexts = TEXTS.filter(({ tag, leaves }) => !tag && !leaves);
const plainDiverts = TEXTS.filter(({ tag, leaves }) => !tag && leaves);
const taggedTexts = TEXTS.filter(({ tag, leaves }) => tag && !leaves);

export const STORY_CONTROLS: readonly StoryBatch[] = [
  { name: "lines of their own", cases: [...plainTexts, ...plainDiverts, ...taggedTexts].map((content) => plain(content.name, [content.line], transcriptIn(content))) },
  { name: "the text of a display line", cases: plainTexts.map((content) => plain(content.name, [`Line ${content.line} rest`], transcriptIn(content, "Line ", " rest"))) },
  { name: "the end of a display line", cases: plainDiverts.map((content) => plain(content.name, [`Line ${content.line}`], transcriptIn(content, "Line "))) },
  {
    name: "several lines of their own",
    cases: LINES.map(({ name, lines, shows, within }) =>
      plain(name, placedIn(within, within === "a loop" ? ["if i == 1 then", ...indented(lines), "else", "  other", "end"] : lines), shows),
    ),
  },
].map((control) => ({ ...control, keyword: "cycle", place: control.name }));

export const STORY_BATCHES: readonly StoryBatch[] = KEYWORDS.flatMap((keyword) => {
  const listed = <Content extends { readonly name: string }>(contents: readonly Content[], short: ReadonlySet<string>) =>
    runsFullList(keyword) ? contents : contents.filter(({ name }) => short.has(name));
  const batch = (place: string, cases: readonly StoryCase[]): StoryBatch => ({ name: `\`${keyword}\`, ${place}`, keyword, place, cases });
  return [
    ...FORMS.map((form) => batch(`an option of ${form.name}`, listed(TEXTS, SHORT_TEXTS).map((content) => textCase(content, keyword, form)))),
    batch("lines in an option of a set over several lines", listed(LINES, SHORT_LINES).map((content) => linesCase(content, keyword))),
    batch("the chosen line of a choice", chosenLines(keyword)),
  ];
});

const MISPLACED: readonly [name: string, lines: readonly string[]][] = [
  ["a `layout`", ["layout hud {", '  text "Hi"', "}"]],
  ["a `component`", ["component card {", '  text "Hi"', "}"]],
  ["a `define`", ['define style.hero { color = "red" }']],
];

const misplacedScript = (lines: readonly string[]) => ["scene start", ...indented(lines), "  After.", "end", ""].join("\n");

export const MISPLACED_CASES: readonly ReportedCase[] = KEYWORDS.flatMap((keyword) =>
  (runsFullList(keyword) ? MISPLACED : MISPLACED.slice(0, 1)).map(([name, lines]): ReportedCase => {
    const expects: ExpectedReport = { kind: "the errors of", script: misplacedScript(["Text.", ...lines]) };
    return {
      name,
      keyword,
      place: "a declaration in an option of a set over several lines",
      script: misplacedScript(overLines(keyword, ["Text.", ...lines].join("\n  "), "other")),
      expects,
    };
  }),
);
