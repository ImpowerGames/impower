import { ProgramStory } from "@impower/sparkdown/src/ts-vm/ProgramStory";
import { MAIN_URI, programCompiler, storyRun } from "@impower/sparkdown/test/program/programHarness";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const BLANKS = ["\u00A0", "\u2003", "\u3000", "\u000B", "\u000C"].map((blank) => ({
  blank,
  name: `U+${blank.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`,
}));

const played = (text: string) => {
  const { program } = programCompiler({ [MAIN_URI]: text }).compile(MAIN_URI);
  return storyRun(new ProgramStory(program.chunks!)).beats.map((beat) => beat.text);
};

const inScene = (body: string) => `scene start\n${body}\nend\n`;

const inDialogue = (lines: string) => inScene(`  GUIDE:\n${lines}\n  Narration.`);

const HEADS = ["GUIDE:", ":", "^:", "$:", "%:", "@title:"];

const LAST_SCENE = "\nscene other\n  Hi.\nend\n";

interface Script {
  name: string;
  written: string;
  formatted?: string;
}

const expectSamePlay = ({ written, formatted = written }: Script) => {
  for (const { blank, name } of BLANKS) {
    const fill = (text: string) => text.replaceAll("~", blank);
    const source = fill(written);
    const once = formatSource(source);
    expect(once, name).toBe(fill(formatted));
    expect(formatSource(once), name).toBe(once);
    expect(played(once), name).toEqual(played(source));
  }
};

const BLOCK_LINES: Script[] = HEADS.flatMap((head) => [
  { name: `after a line under \`${head}\``, written: inScene(`  ${head}\n    A.~\n    B.\n  Narration.`) },
  { name: `alone on a line under \`${head}\``, written: inScene(`  ${head}\n    A.\n    ~\n    B.\n  Narration.`) },
]);

const LINE_ENDS: Script[] = [
  {
    name: "with spaces on both sides",
    written: inDialogue("    A.  ~ ~  \n    B."),
    formatted: inDialogue("    A.  ~ ~\n    B."),
  },
  { name: "after a value", written: inDialogue("    A {1}~\n    B.") },
  { name: "after bold text", written: inDialogue("    **A.~**~\n    B.") },
  { name: "after an image", written: inDialogue("    [[show a]]~\n    B.") },
  { name: "after glue", written: inDialogue("    A. ..~\n    B.") },
  { name: "after a chain mark", written: inDialogue("    A. \\~\n    B.") },
  { name: "after a comment that follows text", written: inDialogue("    A. /* n */ /* m */~\n    B.") },
  { name: "after a comment of two lines that follows text", written: inDialogue("    A. /* n\n    m */~\n    B.") },
  { name: "between an image and text", written: inDialogue("    [[show a]]~A\n    B.") },
  { name: "between a comment and text", written: inDialogue("    ~/* n */~A\n    B.") },
  { name: "at the start of a line that a chain mark continues", written: inScene("  One.~\\\n  ~Two.") },
  { name: "before glue that opens a line", written: inScene("  One.\n  ~..~Two.") },
  { name: "before a divert",written: inScene("  GUIDE:\n    A~-> other") + LAST_SCENE },
  { name: "before an option's divert", written: inScene("  choose\n    * One~-> other\n  end") + LAST_SCENE },
  { name: "after text that has no cue", written: inScene("  One.~\n  Two.") },
  { name: "after an option", written: inScene("  choose\n    * One.~\n    * [Two.]~\n  end\n  Narration.") },
];

const LINES_OF_THEIR_OWN: Script[] = [
  { name: "as the first line", written: inDialogue("    ~\n    A.") },
  { name: "as the last line", written: inDialogue("    A.\n    ~") },
  { name: "as the only line", written: inDialogue("    ~") },
  { name: "twice", written: inDialogue("    A.\n    ~\n    ~\n    B.") },
  { name: "between empty lines", written: inDialogue("    A.\n\n    ~\n") },
  {
    name: "with spaces after it",
    written: inDialogue("    A.\n    ~  \n    B."),
    formatted: inDialogue("    A.\n    ~\n    B."),
  },
  {
    name: "at another indent",
    written: inDialogue("    A.\n      ~\n    B."),
    formatted: inDialogue("    A.\n    ~\n    B."),
  },
  {
    name: "in an arm's dialogue, less deep than its first line",
    written: inScene("  queue\n    | GUIDE:\n        A.\n      ~\n        B.\n    | C.\n  end"),
    formatted: inScene("  queue\n    | GUIDE:\n        A.\n        ~\n        B.\n    | C.\n  end"),
  },
  {
    name: "as the only line of a block after other text",
    written: inScene("  if true then GUIDE:\n      ~\n    B.\n  end"),
    formatted: inScene("  if true then GUIDE:\n      ~\n      B.\n  end"),
  },
  {
    name: "under an `else` that Format Document joins to its `if`",
    written: inScene("  if false then\n    X.\n  else\n    if true then\n      GUIDE:\n        A.\n        ~\n    end\n  end"),
    formatted: inScene("  if false then\n    X.\n  elseif true then\n    GUIDE:\n      A.\n      ~\n  end"),
  },
];

const BLANKS_WITHOUT_MEANING: Script[] = [
  {
    name: "after a comment on a line of its own",
    written: inDialogue("    A.\n    /* n */~\n    /* n\n    m */ /* o */~\n    B."),
    formatted: inDialogue("    A.\n    /* n */\n    /* n\n    m */ /* o */\n    B."),
  },
  {
    name: "after a cue",
    written: inScene("  GUIDE:~\n    A."),
    formatted: inScene("  GUIDE:\n    A."),
  },
  {
    name: "after code",
    written: `function f()~\n  local t = {~\n    1,~\n    2~\n  }~\n  local u = {1,~2~,~}~\n  return #t + #u~\nend~\n\n${inScene("  if true then~\n    {f()}\n  end~")}`,
    formatted: `function f()\n  local t = {\n    1,\n    2,\n  }\n  local u = { 1, 2 }\n  return #t + #u\nend\n\n${inScene("  if true then\n    {f()}\n  end")}`,
  },
  {
    name: "before code that continues the line above",
    written: `function f()\n  local s = "a"\n  ~.. "b"\n  ~~.. "c"\n  local n = 1\n  ~+ 2\n  return s .. n\nend\n\n${inScene("  {f()}")}`,
    formatted: `function f()\n  local s = "a"\n    .. "b"\n    .. "c"\n  local n = 1\n    + 2\n  return s .. n\nend\n\n${inScene("  {f()}")}`,
  },
  {
    name: "alone on a line of code",
    written: `function f()\n  ~\n  local t = {\n    1,\n    ~  \n    2,\n  }\n  return #t\nend\n\n${inScene("  {f()}")}`,
    formatted: `function f()\n\n  local t = {\n    1,\n\n    2,\n  }\n  return #t\nend\n\n${inScene("  {f()}")}`,
  },
  {
    name: "alone on a line between lines of the story",
    written: inScene("  ~\n  One.\n  ~\n  Two.\n  if true then\n    ~\n    Three.\n  end"),
    formatted: inScene("\n  One.\n\n  Two.\n  if true then\n\n    Three.\n  end"),
  },
  {
    name: "after an option's mark",
    written: inScene("  choose\n    *~One.\n    *~~Two.\n    + ~Three.\n  end\n  Narration."),
    formatted: inScene("  choose\n    * One.\n    * Two.\n    + Three.\n  end\n  Narration."),
  },
  {
    name: "before the text of a line that ends a block",
    written: inScene("  GUIDE:\n    A.\n~B."),
    formatted: inScene("  GUIDE:\n    A.\n  B."),
  },
  {
    name: "before code that ends a block",
    written: `store x = 1\n\n${inScene("  GUIDE:\n    A.\n~& x = 2\n  {x}")}`,
    formatted: `store x = 1\n\n${inScene("  GUIDE:\n    A.\n  & x = 2\n  {x}")}`,
  },
];

describe("Format Document and a blank that is not a space or a tab (I-4398)", { timeout: 120_000 }, () => {
  test.each(BLOCK_LINES)("keeps it $name", expectSamePlay);

  test.each(LINE_ENDS)("keeps it $name", expectSamePlay);

  test.each(LINES_OF_THEIR_OWN)("keeps it $name of a block", expectSamePlay);

  test.each(BLANKS_WITHOUT_MEANING)("removes it $name", expectSamePlay);

  test("keeps it on a line that moves while line ends are not trimmed", () => {
    for (const { blank, name } of BLANKS) {
      const source = inDialogue(`      A.${blank} \n      ${blank}\n      B.`);
      const once = formatSource(source, { trimTrailingWhitespace: false });
      expect(once, name).toBe(inDialogue(`    A.${blank} \n    ${blank}\n    B.`));
      expect(played(once), name).toEqual(played(source));
    }
  });

  test("still trims spaces and tabs", () => {
    expect(formatSource(inDialogue("    A. \t\n   \t \n    B.\t"))).toBe(inDialogue("    A.\n\n    B."));
  });
});
