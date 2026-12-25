export type Beat = [text: string, routing: string];

type Line = [level: number, text: string];

export interface ArmScript {
  name: string;
  written: (columns: number) => string;
  formatted: (columns: number) => string;
  beats: Beat[];
  options: string[];
}

export const LEVEL_COLUMNS = [2, 4];

const script = (columns: number, lines: Line[]) =>
  ["store gold = 5", "", ...lines.map(([level, text]) => " ".repeat(level * columns) + text), ""].join("\n");

const lowered = (lines: Line[], by: number): Line[] => lines.map(([level, text]) => [level + by, text]);

const armLines = (first: string, block: string[], after: Line[]): Line[] => [
  [0, "scene start"],
  [1, "cycle"],
  [2, `| ${first}`],
  ...block.map((text): Line => [4, text]),
  ...lowered(after, 2),
  [2, "| Other."],
  [1, "end"],
  [0, "end"],
  [0, ""],
  [0, "scene hall"],
  [1, "The hall."],
  [0, "end"],
];

const unchanged = (name: string, lines: Line[], beats: Beat[], options: string[] = []): ArmScript => {
  const source = (columns: number) => script(columns, lines);
  return { name, written: source, formatted: source, beats, options };
};

const WELCOME: Beat = ["Welcome.", "dialogue:GUIDE"];

const afterDialogue: [name: string, after: Line[], beats: Beat[], options?: string[]][] = [
  ["narration", [[0, "Narration."]], [["Narration.", "action:"]]],
  ["a second cue", [[0, "BOB:"], [1, "Hi."]], [["Hi.", "dialogue:BOB"]]],
  ["a cue with its text on the same line", [[0, "BOB: Hi."]], [["Hi.", "dialogue:BOB"]]],
  ["an if", [[0, "if gold > 1 then"], [1, "Rich."], [0, "end"]], [["Rich.", "action:"]]],
  ["a choose", [[0, "choose"], [1, "* Stay"], [1, "* Leave"], [0, "end"]], [], ["Stay", "Leave"]],
  ["another alternator", [[0, "queue"], [1, "| First."], [1, "| Second."], [0, "end"]], [["First.", "action:"]]],
  ["a statement", [[0, "& gold = 9"], [0, "You have {gold}."]], [["You have 9.", "action:"]]],
  ["an arrow", [[0, "-> hall"]], [["The hall.", "action:"]]],
];

const otherBlocks: [name: string, opener: string, routing: string][] = [
  ["a title", "^:", "title:"],
  ["a heading", "$:", "heading:"],
  ["a transitional", "%:", "transitional:"],
  ["a write", "@hud:", "hud:"],
  ["an action", ":", "action:"],
];

export const AFTER_OPENING_BLOCK: ArmScript[] = [
  ...afterDialogue.map(([name, after, beats, options]) =>
    unchanged(`${name} after dialogue`, armLines("GUIDE:", ["Welcome."], after), [WELCOME, ...beats], options),
  ),
  ...otherBlocks.map(([name, opener, routing]) =>
    unchanged(`narration after ${name} block`, armLines(opener, ["Welcome."], [[0, "Narration."]]), [
      ["Welcome.", routing],
      ["Narration.", "action:"],
    ]),
  ),
  unchanged(
    "an option after dialogue",
    [
      [0, "scene start"],
      [1, "choose"],
      [2, "cycle"],
      [3, "| GUIDE:"],
      [5, "Welcome."],
      [3, "* Buy a horse"],
      [4, "It neighs."],
      [3, "| * Buy a mule"],
      [2, "end"],
      [2, "* Leave"],
      [1, "end"],
      [0, "end"],
    ],
    [WELCOME],
    ["Buy a horse", "Leave"],
  ),
];

const lowers = (name: string, first: string, after: Line[], beats: Beat[]): ArmScript => ({
  name,
  written: (columns) => script(columns, armLines(first, [], after)),
  formatted: (columns) => script(columns, armLines(first, [], lowered(after, 1))),
  beats,
  options: [],
});

export const AFTER_CUE_WITHOUT_BLOCK: ArmScript[] = [
  lowers("narration after a cue with its text on the bar's line", "GUIDE: Welcome.", [[0, "Narration."]], [
    WELCOME,
    ["Narration.", "action:"],
  ]),
  lowers("narration after a cue on a line of its own", "One.", [[0, "GUIDE:"], [1, "Welcome."], [0, "Narration."]], [
    ["One.", "action:"],
    WELCOME,
    ["Narration.", "action:"],
  ]),
];
