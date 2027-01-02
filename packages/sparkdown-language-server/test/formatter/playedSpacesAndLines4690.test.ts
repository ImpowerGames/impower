import { recordedScript, storyRun, type RecordingContext } from "@impower/sparkdown/test/program/programHarness";
import { describe, expect, test, type TestContext } from "vitest";
import { formatSource, type FormatOptions } from "./formatSource";

const played = (text: string, context: TestContext) => {
  const { beats, menus } = storyRun(recordedScript(text, context as unknown as RecordingContext));
  return {
    beats: beats.map((beat) => beat.text),
    menus: menus.map((menu) => menu.choices.map((choice) => choice.text)),
  };
};

interface Script {
  name: string;
  written: string;
  formatted?: string;
}

const expectSamePlay = ({ written, formatted = written }: Script, context: TestContext) => {
  const once = formatSource(written);
  expect(once).toBe(formatted);
  expect(formatSource(once)).toBe(once);
  expect(played(once, context)).toEqual(played(written, context));
};

const inScene = (body: string) => `scene start\n${body}\nend\n`;
const inDialogue = (lines: string) => inScene(`  GUIDE:\n${lines}\n  Narration.`);
const inChoose = (option: string) => inScene(`  choose\n    ${option}\n      Body.\n    * Leave\n  end\n  After.`);
const OTHER = "\nscene other\n  Hi.\nend\n";

const EMPTY_LINES: Script[] = [
  { name: "two", written: inDialogue("    A.\n\n\n    B.") },
  { name: "three", written: inDialogue("    A.\n\n\n\n    B.") },
  { name: "two lines of spaces", written: inDialogue("    A.\n    \n    \n    B."), formatted: inDialogue("    A.\n\n\n    B.") },
  { name: "an empty line and a line of spaces", written: inDialogue("    A.\n\n    \n    B."), formatted: inDialogue("    A.\n\n\n    B.") },
  { name: "one", written: inDialogue("    A.\n\n    B.") },
  { name: "two before the first line", written: inDialogue("\n\n    A.") },
  { name: "two beside comments", written: inDialogue("    A.\n\n\n    // note\n\n\n    B.") },
  { name: "two before a comment that ends the block", written: inDialogue("    A.\n\n\n    // note\n") },
  { name: "two before an image", written: inDialogue("    A.\n\n\n    [[show a]]") },
  { name: "two after a chain mark", written: inDialogue("    A. \\\n\n\n    B.") },
  { name: "two after a break", written: inDialogue("    A. >\n\n\n    B.") },
  { name: "two under a title", written: inScene("  @title:\n    A.\n\n\n    B.") },
  { name: "two under a colon", written: inScene("  :\n    A.\n\n\n    B.") },
  { name: "two in a block that opens in an arm", written: inScene("  queue\n    | GUIDE:\n        A.\n\n\n        B.\n    | C.\n  end") },
  { name: "two in a block that opens after `then`", written: inScene("  if true then GUIDE:\n      A.\n\n\n      B.\n  end") },
  { name: "one before a comment and a line of spaces that ends the block", written: inDialogue("    A.\n\n    // note\n  ") },
  { name: "one before two comments on a line and a line of spaces that ends the block", written: inDialogue("    A.\n\n    /* a */ // b\n  ") },
  { name: "one before a comment of two lines and a line of spaces that ends the block", written: inDialogue("    A.\n\n    /* a\n    b */\n  ") },
  { name: "one before a comment and an empty line that the block holds", written: inDialogue("    A.\n\n    // note\n") },
];

const EMPTY_LINES_WITHOUT_MEANING: Script[] = [
  { name: "between lines of the story", written: inScene("  A.\n\n\n  B."), formatted: inScene("  A.\n\n  B.") },
  { name: "in a block that holds nothing else", written: inDialogue("\n"), formatted: inDialogue("") },
  { name: "of spaces in a block that holds nothing else", written: inDialogue("    \n    "), formatted: inDialogue("") },
  { name: "after a block", written: inDialogue("    A.\n\n"), formatted: inDialogue("    A.\n") },
  { name: "of spaces after a block whose last line ends in a comment", written: inDialogue("    A. // note\n  \n"), formatted: inDialogue("    A. // note\n") },
  {
    name: "in a value of a block",
    written: inDialogue("    A {\n    1\n\n\n      + 1\n    }"),
    formatted: inDialogue("    A {\n    1\n\n      + 1\n    }"),
  },
  {
    name: "between an option and its lines",
    written: inScene("  choose\n    * One.\n\n\n      Body.\n  end"),
    formatted: inScene("  choose\n    * One.\n\n      Body.\n  end"),
  },
];

const LINE_ENDS: Script[] = [
  { name: "trims it after a chain mark in a block", written: inDialogue("    A. \\ \n    B."), formatted: inDialogue("    A. \\\n    B.") },
  { name: "trims it after a chain mark with no cue", written: inScene("  A. \\ \n  B."), formatted: inScene("  A. \\\n  B.") },
  { name: "keeps it after a chain mark with no blank before it in a block", written: inDialogue("    A.\\ \n    B.") },
  { name: "keeps it after a chain mark alone on a line of a block", written: inDialogue("    A.\n    \\ \n    B.") },
  { name: "keeps it after an option's cue", written: inChoose("* GUIDE: ") },
  { name: "keeps it after the cue of an option with a label", written: inChoose("+ label again\n      GUIDE: ") },
  { name: "keeps one of several after an option's cue", written: inChoose("* GUIDE:   "), formatted: inChoose("* GUIDE: ") },
  { name: "adds none after an option's text that ends in a colon", written: inChoose("* GUIDE:") },
  { name: "trims it after an option's text", written: inChoose("* One. "), formatted: inChoose("* One.") },
  { name: "trims it after the cue of a block", written: inScene("  GUIDE: \n    A."), formatted: inScene("  GUIDE:\n    A.") },
];

const DIVERT_LINES = [
  ...["A. -> other", "A.-> other", "A -> other", "A-> other", "{1}-> other", "**A.**-> other", "A ( -> other", "A. /* n */-> other", "A.. -> other"].map(
    (line) => ({ line, formatted: line }),
  ),
  { line: "A.  -> other", formatted: "A. -> other" },
  { line: "A.\t-> other", formatted: "A. -> other" },
  { line: "A  -> other", formatted: "A -> other" },
];

const DIVERTS: Script[] = [
  ...DIVERT_LINES.flatMap(({ line, formatted }) =>
    ["  ", "  GUIDE: ", "  GUIDE:\n    ", "  if true then\n    ", "  choose\n    * ", "  choose\n    * GUIDE: "].map((head) => {
      const fill = (text: string) => inScene(`${head}${text}${/choose|then/.test(head) ? "\n  end" : ""}`) + OTHER;
      return { name: `${JSON.stringify(head)} ${JSON.stringify(line)}`, written: fill(line), formatted: fill(formatted) };
    }),
  ),
  { name: "an option with text the menu alone shows", written: `${inScene("  choose\n    * One.[ Two.]-> other\n  end")}${OTHER}` },
  { name: "an option with text the story alone shows", written: `${inScene("  choose\n    * [One.]Two-> other\n  end")}${OTHER}` },
  { name: "an option with a cue and text", written: `${inScene("  choose\n    * GUIDE: One.[]-> other\n  end")}${OTHER}` },
  { name: "an arm", written: `${inScene("  queue\n    | A. -> other\n    | B-> other\n  end")}${OTHER}` },
];

const DIVERTS_AFTER_NO_PLAYED_TEXT: Script[] = ["* [One.]", "* GUIDE: [One.]"].flatMap((option) =>
  ["", " ", "  "].map((space) => {
    const fill = (between: string) => `${inScene(`  choose\n    ${option}${between}-> other\n  end`)}${OTHER}`;
    return { name: JSON.stringify(`${option}${space}->`), written: fill(space), formatted: fill(" ") };
  }),
);

const SPACES_AFTER_ARROWS: Script[] = ["", "   "].map((space) => ({
  name: JSON.stringify(`->${space}other`),
  written: `${inScene(`  One.->${space}other`)}${OTHER}`,
  formatted: `${inScene("  One.-> other")}${OTHER}`,
}));

const TEXT_SPACES: Script[] = [
  { name: "an image and text", written: inDialogue("    [[show a]]A\n    [[show a]] B") },
  { name: "an image and glue", written: inDialogue("    [[show a]] .. A\n    B") },
  { name: "a chain mark and another", written: inScene("  A. \\ \\\n  B.") },
  { name: "a chain mark and dots", written: inScene("  GUIDE: A. \\ .. B.") },
];

describe("Format Document keeps the empty lines a block plays (I-4686)", { timeout: 60_000 }, () => {
  test.for(EMPTY_LINES)("$name", expectSamePlay);

  test.for(EMPTY_LINES_WITHOUT_MEANING)("and makes one of those $name", expectSamePlay);
});

describe("Format Document and a space at the end of a line (I-4687)", { timeout: 60_000 }, () => {
  test.for(LINE_ENDS)("$name", expectSamePlay);
});

describe("Format Document neither adds nor removes the space in a line's text", { timeout: 60_000 }, () => {
  test.for(DIVERTS)("before a divert: $name (I-4688)", expectSamePlay);

  test.for(DIVERTS_AFTER_NO_PLAYED_TEXT)("but writes one before a divert that no played text comes before: $name", expectSamePlay);

  test.for(SPACES_AFTER_ARROWS)("and writes one after the arrow: $name", expectSamePlay);

  test.for(TEXT_SPACES)("between $name", expectSamePlay);
});

const OPTION_SETS: Required<Pick<FormatOptions, "trimTrailingWhitespace" | "insertFinalNewline" | "trimFinalNewlines">>[] = [
  false,
  true,
].flatMap((trimTrailingWhitespace) =>
  [false, true].flatMap((insertFinalNewline) =>
    [false, true].map((trimFinalNewlines) => ({ trimTrailingWhitespace, insertFinalNewline, trimFinalNewlines })),
  ),
);

const FILE_ENDS = [
  "Two. ",
  "scene a {\n  Two. ",
  "scene a {\n  One.\n}\nend\n  ",
  "One.\n  ",
  "One.\nTwo.\n   ",
  "One.\n\n\n",
  "One.\n\n\n  ",
  "One.\n\nTwo.",
  "GUIDE:\n  A.\n\n  ",
  "GUIDE:\n  A.\n\n\n  B.",
  "# tag\n  ",
  "One.\n/* note\n\n  ",
  "choose\n  *",
  "* GUIDE: ",
  "local x = 'a'",
  "function f()\nend  ",
  "---\ntitle: a\n---\n  ",
  "  ",
  "",
];

describe("Format Document settles the end of the file in one run (I-4689)", () => {
  test.for(OPTION_SETS)(
    "trim line ends $trimTrailingWhitespace, insert a final newline $insertFinalNewline, trim final newlines $trimFinalNewlines",
    (options) => {
      const once = FILE_ENDS.map((source) => formatSource(source, options));
      expect(once.map((source) => formatSource(source, options))).toEqual(once);
    },
  );

  test("adds the final newline after the last line's text", () => {
    const insert = { trimTrailingWhitespace: true, insertFinalNewline: true, trimFinalNewlines: false };
    expect(formatSource("Two. ", insert)).toBe("Two.\n");
    expect(formatSource("Two. ", { ...insert, trimTrailingWhitespace: false })).toBe("Two. \n");
    expect(formatSource("One.\n  ", insert)).toBe("One.\n");
  });

  test("trims the final empty lines while no final newline is inserted", () => {
    const trim = { trimTrailingWhitespace: false, insertFinalNewline: false, trimFinalNewlines: true };
    expect(formatSource("One.\n\n\n", trim)).toBe("One.\n");
    expect(formatSource("One.\n\n  ", trim)).toBe("One.\n");
    expect(formatSource("One.", trim)).toBe("One.");
  });

  test("trims no empty line above a last line that has text", () => {
    expect(formatSource("One.\n\nTwo.")).toBe("One.\n\nTwo.\n");
    expect(formatSource("GUIDE:\n  A.\n\n\n  B.")).toBe("GUIDE:\n  A.\n\n\n  B.\n");
  });
});
