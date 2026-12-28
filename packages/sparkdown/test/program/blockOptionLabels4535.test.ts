import { describe, expect, it } from "vitest";
import { labelBetweenOptionsMessage } from "../../src/compiler/diagnostics/compilerDiagnostics";
import { divergedFields, fieldSig } from "../compiler/programSignature";
import {
  compileScript,
  errorsOf,
  placedErrorsOf,
  programSession,
  recordedScript,
  storyRun,
  warningsOf,
  type RecordingContext,
} from "./programHarness";

const indented = (lines: string[], by = "  ") => lines.map((line) => `${by}${line}`);

const script = (menu: string[]) =>
  [
    "store yes = true",
    "store no = false",
    "store round = 0",
    "store one = 1",
    "scene start",
    "  Before {count.visited(-> sore)} {count.visits(-> sore)}.",
    "  choose",
    ...indented(menu, "    "),
    "    * Last",
    "  end",
    "  After {count.visited(-> sore)} {count.visits(-> sore)}.",
    "end",
    "scene elsewhere",
    "  -> start.sore",
    "end",
    "",
  ].join("\n");

const messagesOf = (text: string) => {
  const { program } = compileScript(text);
  return [...errorsOf(program), ...warningsOf(program)];
};

const played = (text: string, context: RecordingContext, picks: number[], from = "start") => {
  const { beats, menus, errors } = storyRun(recordedScript(text, context), picks, { from });
  expect(errors).toEqual([]);
  return {
    beats: beats.map((beat) => beat.text.trim()),
    menus: menus.map((menu) => menu.choices.map((choice) => choice.text)),
  };
};

const options = (value = "") => [
  `* Ask${value}`,
  "  label sore",
  `  Asked${value}.`,
  "* Wait",
  "  Waited.",
];

interface Block {
  name: string;
  lines: string[];
  offered?: string[];
  outside?: string;
}

const BLOCKS: Block[] = [
  { name: "an `if`", lines: ["if yes then", ...indented(options()), "end"] },
  { name: "an `elseif`", lines: ["if no then", "  * Never", "elseif yes then", ...indented(options()), "end"] },
  { name: "an `else`", lines: ["if no then", "  * Never", "else", ...indented(options()), "end"] },
  { name: "a `do`", lines: ["do", "  local seven = 7", ...indented(options(" {seven}")), "end"], offered: [" 7"], outside: " nil" },
  { name: "a `for`", lines: ["for i = 1, 3 do", ...indented(options(" {i}")), "end"], offered: [" 1", " 2", " 3"], outside: " nil" },
  { name: "a `for … in`", lines: ["for _, v in ipairs({4, 5}) do", ...indented(options(" {v}")), "end"], offered: [" 4", " 5"], outside: " nil" },
  { name: "a `while`", lines: ["while round < 2 do", "  round += 1", ...indented(options()), "end"], offered: ["", ""] },
  { name: "a `repeat`", lines: ["repeat", "  round += 1", ...indented(options()), "until round >= 2"], offered: ["", ""] },
  { name: "a `queue`", lines: ["queue", "  |", ...indented(options(), "    "), "end"] },
  { name: "a `cycle`", lines: ["cycle", "  |", ...indented(options(), "    "), "  |", "    * Never", "end"] },
  { name: "a `chain`", lines: ["chain", "  |", ...indented(options(), "    "), "end"] },
  { name: "a `shuffle`", lines: ["shuffle", "  |", ...indented(options(), "    "), "end"] },
  { name: "a `match`", lines: ["match one", "  | 2 =>", "    * Never", "  | 1 =>", ...indented(options(), "    "), "end"] },
  { name: "a `plural`", lines: ["plural one", "  | one =>", ...indented(options(), "    "), "  | other =>", "    * Never", "end"] },
  {
    name: "an `if` in a `for`",
    lines: ["for i = 1, 3 do", "  if i > 1 then", ...indented(options(" {i}"), "    "), "  end", "end"],
    offered: [" 2", " 3"],
    outside: " nil",
  },
];

describe("a `label` under an option inside a block of a `choose`", () => {
  it.for(BLOCKS)("counts the picks of its option, in $name", ({ lines, offered = [""] }, context) => {
    const text = script(lines);
    expect(messagesOf(text)).toEqual([]);
    const menus = [[...offered.flatMap((value) => [`Ask${value}`, "Wait"]), "Last"]];
    const last = offered.length - 1;
    expect(played(text, context, [2 * last])).toEqual({
      beats: ["Before false 0.", `Ask${offered[last]}`, `Asked${offered[last]}.`, "After true 1."],
      menus,
    });
    expect(played(text, context, [2 * last + 1])).toEqual({
      beats: ["Before false 0.", "Wait", "Waited.", "After false 0."],
      menus,
    });
  });

  it.for(BLOCKS)("takes a jump to the lines after it and not to its option's text, in $name", ({ lines, outside = "" }, context) => {
    expect(played(script(lines), context, [], "elsewhere")).toEqual({
      beats: [`Asked${outside}.`, "After true 1."],
      menus: [],
    });
  });

  const ALTERNATING = script([
    "if yes then",
    "  * First",
    "    Opening.",
    "    label sore",
    "    From sore.",
    "    label deeper",
    "    From deeper.",
    "  * Second",
    "    label second",
    "  * Third",
    "    label third",
    "    From third.",
    "end",
  ]);

  it.for([
    ["First", 0, ["Opening.", "From sore.", "From deeper.", "After true 1."]],
    ["Second", 1, ["After false 0."]],
    ["Third", 2, ["From third.", "After false 0."]],
    ["Last", 3, ["After false 0."]],
  ] as [string, number, string[]][])("plays with the option above it when options and labels alternate: %s", ([option, pick, beats], context) => {
    expect(played(ALTERNATING, context, [pick]).beats).toEqual(["Before false 0.", option, ...beats]);
  });

  it.for([
    ["sore", ["From sore.", "From deeper.", "After true 1."]],
    ["deeper", ["From deeper.", "After false 0."]],
    ["second", ["After false 0."]],
    ["third", ["From third.", "After false 0."]],
  ] as [string, string[]][])("ends a jump with its option's lines when options and labels alternate: %s", ([label, beats], context) => {
    expect(played(ALTERNATING, context, [], `start.${label}`).beats).toEqual(beats);
  });

  const NESTED = script([
    "if yes then",
    "  * Ask",
    "    label sore",
    "    choose",
    "      if yes then",
    "        * Inner",
    "          label inner",
    "          From inner.",
    "        * Other",
    "      end",
    "    then",
    "      Inner then.",
    "    end",
    "  * Wait",
    "end",
  ]);

  it("stands over a menu of its option's own", (context) => {
    expect(messagesOf(NESTED)).toEqual([]);
    expect(played(NESTED, context, [0, 0])).toEqual({
      beats: ["Before false 0.", "Ask", "Inner", "From inner.", "Inner then.", "After true 1."],
      menus: [["Ask", "Wait", "Last"], ["Inner", "Other"]],
    });
    expect(played(NESTED, context, [1], "start.sore")).toEqual({
      beats: ["Other", "Inner then.", "After true 1."],
      menus: [["Inner", "Other"]],
    });
  });

  it("belongs to the inner menu's option when it stands under that one", (context) => {
    expect(played(NESTED, context, [], "start.inner")).toEqual({
      beats: ["From inner.", "Inner then.", "After false 0."],
      menus: [],
    });
  });

  it("stands before a block that holds the next options", (context) => {
    const text = script(["if yes then", "  * Ask", "    label sore", "    Asked.", "  for i = 1, 2 do", "    * Round {i}", "  end", "end"]);
    expect(messagesOf(text)).toEqual([]);
    expect(played(text, context, [0])).toEqual({
      beats: ["Before false 0.", "Ask", "Asked.", "After true 1."],
      menus: [["Ask", "Round 1", "Round 2", "Last"]],
    });
    expect(played(text, context, [], "elsewhere").beats).toEqual(["Asked.", "After true 1."]);
  });
});

describe("a `label` at the options' own level inside a block of a `choose`", () => {
  const LEVELS: [string, string[]][] = [
    ["in an `if`", ["if yes then", "  * Ask", "    Asked.", "  label sore", "  * Wait", "end"]],
    ["left of the options", ["if yes then", "  * Ask", "label sore", "  * Wait", "end"]],
    ["in a loop", ["for i = 1, 2 do", "  * Ask", "  label sore", "  * Wait", "end"]],
    ["before a block that holds the next option", ["if yes then", "  * Ask", "  label sore", "  if yes then", "    * Wait", "  end", "end"]],
    ["in an arm", ["cycle", "  |", "    * Ask", "    label sore", "    * Wait", "end"]],
    ["in an arm whose option follows its `|`", ["cycle", "  | * Ask", "    label sore", "    * Wait", "end"]],
    ["in an arm whose option follows its key", ["match one", "  | 1 => * Ask", "      label sore", "      * Wait", "end"]],
    ["in a menu written before the options", ["choose", "  if yes then", "    * Ask", "    label sore", "    * Wait", "  end", "end"]],
  ];

  it.each(LEVELS)("is one error on the label %s", (_, menu) => {
    const text = script(menu);
    const lines = text.split("\n");
    const line = lines.findIndex((written) => written.trim() === "label sore");
    const from = lines[line]!.indexOf("label");
    const { program } = compileScript(text);
    expect(placedErrorsOf(program)).toEqual([
      [`${line}:${from}-${line}:${from + "label sore".length}`, labelBetweenOptionsMessage("sore")],
    ]);
  });

  it.each([
    ["the last option of an `if`, before an `else` with options", ["if yes then", "  * Ask", "  label sore", "else", "  * Wait", "end"]],
    ["the last option of an `if`, before an `elseif` with options", ["if yes then", "  * Ask", "  label sore", "elseif no then", "  * Wait", "end"]],
    ["the last option of an arm, before an arm with options", ["cycle", "  | * Ask", "    label sore", "  | * Wait", "end"]],
    ["an option that follows its arm's key, laid out by Format Document", ["match one", "  | 1 => * Ask", "        label sore", "      * Wait", "end"]],
  ])("is no error under %s", (_, menu) => {
    expect(messagesOf(script(menu))).toEqual([]);
  });

  it("is no error once the label is indented with tabs under its option", () => {
    expect(messagesOf(script(["if yes then", "\t* Ask", "\t\tlabel sore", "\t* Wait", "end"]))).toEqual([]);
  });

  it("is no error when its indent and the option's mix tabs and spaces so that neither begins the other", () => {
    expect(messagesOf(script(["if yes then", "  * Ask", "\tlabel sore", "  * Wait", "end"]))).toEqual([]);
  });

  it("gives the program and messages of a new compile as the label moves in and out", () => {
    const at = (indent: string) => `* Ask\n${indent}label sore\n        Asked.`;
    const session = programSession(
      script(["if yes then", "  * Ask", "    label sore", "    Asked.", "  * Wait", "    Waited.", "end"]),
    );
    const steps: [string, string, number][] = [
      [at("        "), at("      "), 1],
      ["Waited.", "Waited a while.", 1],
      [at("      "), at("         "), 0],
      ["        Asked.", "        Asked again.", 0],
      ["\n         label sore", "", 0],
      ["* Ask\n", "* Ask\n        label sore\n", 0],
    ];
    for (const [before, after, errors] of steps) {
      session.edit(before, after);
      const fresh = compileScript(session.text).program;
      expect(divergedFields(fieldSig(fresh), fieldSig(session.program)), session.text).toEqual([]);
      const messages = errorsOf(session.program).map(([, message]) => message);
      expect(messages.filter((message) => message === labelBetweenOptionsMessage("sore")), session.text).toHaveLength(errors);
    }
  });
});
