export type Beat = [text: string, routing: string];

type Line = [level: number, text: string];

export interface Level {
  name: string;
  unit: string;
}

export interface BlockScript {
  name: string;
  written: Record<string, (level: Level) => string>;
  formatted: (level: Level) => string;
  beats: Beat[];
  options: string[];
}

export const LEVELS: Level[] = [
  { name: "two spaces", unit: "  " },
  { name: "four spaces", unit: "    " },
  { name: "one tab", unit: "\t" },
];

const script =
  (lines: Line[]) =>
  ({ unit }: Level) =>
    ["store gold = 5", "", ...lines.map(([level, text]) => (text ? unit.repeat(level) + text : "")), ""].join("\n");

const lowered = (lines: Line[], by: number): Line[] => lines.map(([level, text]) => [level + by, text]);

type Layout = (opened: number, later: number) => Line[];

const inScene =
  (first: string, opened: Line[], after: Line[]): Layout =>
  (openedLevel, laterLevel) => [
    [0, "scene start"],
    [1, "cycle"],
    [2, `| ${first}`],
    ...lowered(opened, 2 + openedLevel),
    ...lowered(after, 2 + laterLevel),
    [2, "| Other."],
    [1, "end"],
    [0, "end"],
    [0, ""],
    [0, "scene hall"],
    [1, "The hall."],
    [0, "end"],
  ];

const inMenu =
  (first: string, opened: Line[], after: Line[]): Layout =>
  (openedLevel, laterLevel) => [
    [0, "scene start"],
    [1, "choose"],
    [2, "cycle"],
    [3, `| ${first}`],
    ...lowered(opened, 3 + openedLevel),
    ...lowered(after, 3 + laterLevel),
    [3, "| * Buy a mule"],
    [2, "end"],
    [2, "* Leave"],
    [1, "end"],
    [0, "end"],
  ];

const blockScript = (name: string, layout: Layout, beats: Beat[], options: string[] = []): BlockScript => ({
  name,
  written: {
    "with every line one level too high": script(layout(1, 0)),
    "with the later lines at the level of the `|`": script(layout(2, 0)),
  },
  formatted: script(layout(2, 1)),
  beats,
  options,
});

const WELCOME: Beat = ["Welcome.", "dialogue:GUIDE"];
const NARRATION: Beat = ["Narration.", "action:"];

const afterDialogue: [name: string, after: Line[], beats: Beat[], options?: string[]][] = [
  ["narration", [[0, "Narration."]], [NARRATION]],
  ["two lines of narration", [[0, "Narration."], [0, "More."]], [NARRATION, ["More.", "action:"]]],
  ["a second cue", [[0, "BOB:"], [1, "Hi."], [0, "Narration."]], [["Hi.", "dialogue:BOB"], NARRATION]],
  ["a cue with its text on the same line", [[0, "BOB: Hi."], [0, "Narration."]], [["Hi.", "dialogue:BOB"], NARRATION]],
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

export const AFTER_OPENING_BLOCK: BlockScript[] = [
  ...afterDialogue.map(([name, after, beats, options]) =>
    blockScript(`${name} after dialogue`, inScene("GUIDE:", [[0, "Welcome."]], after), [WELCOME, ...beats], options),
  ),
  ...otherBlocks.map(([name, opener, routing]) =>
    blockScript(`narration after ${name} block`, inScene(opener, [[0, "Welcome."]], [[0, "Narration."]]), [
      ["Welcome.", routing],
      NARRATION,
    ]),
  ),
  blockScript(
    "an option after dialogue",
    inMenu("GUIDE:", [[0, "Welcome."]], [[0, "* Buy a horse"], [1, "It neighs."]]),
    [WELCOME],
    ["Buy a horse", "Leave"],
  ),
];

const withLater = (name: string, first: string, after: Line[], beats: Beat[]): BlockScript => {
  const layout = inScene(first, [], after);
  return {
    name,
    written: { "with the later lines at the level of the `|`": script(layout(2, 0)) },
    formatted: script(layout(2, 1)),
    beats,
    options: [],
  };
};

export const AFTER_CUE_WITHOUT_BLOCK: BlockScript[] = [
  withLater("narration after a cue with its text on the `|` line", "GUIDE: Welcome.", [[0, "Narration."]], [
    WELCOME,
    NARRATION,
  ]),
  withLater("narration after a cue on a line of its own", "One.", [[0, "GUIDE:"], [1, "Welcome."], [0, "Narration."]], [
    ["One.", "action:"],
    WELCOME,
    NARRATION,
  ]),
];

const said = (...texts: string[]): Beat[] => [[texts.join("\n"), "dialogue:GUIDE"]];

const kept = (name: string, opened: Line[], after: Line[], beats: Beat[]): BlockScript => ({
  name,
  written: {},
  formatted: script(inScene("GUIDE:", opened, after)(2, 1)),
  beats,
  options: [],
});

const NOTE = "/* A note\nthat goes on. */";

const AFTER_COMMENT_OVER_LINES: BlockScript[] = [
  kept("a comment over two lines before the first line's text", [[0, `${NOTE} Welcome.`]], [[0, "Narration."]], [
    WELCOME,
    NARRATION,
  ]),
  kept(
    "a comment over two lines before the text of the first of two lines",
    [[0, `${NOTE} Welcome.`], [0, "Come in."]],
    [[0, "Narration."]],
    [...said("Welcome.", "Come in."), NARRATION],
  ),
  kept(
    "two comments over two lines before the first line's text",
    [[0, NOTE], [0, `${NOTE} Welcome.`], [0, "Come in."]],
    [[0, "Narration."]],
    [...said("Welcome.", "Come in."), NARRATION],
  ),
  kept(
    "a comment over two lines before the text of each line",
    [[0, `${NOTE} Welcome.`], [0, `${NOTE} Come in.`]],
    [[0, "Narration."]],
    [...said("Welcome.", "Come in."), NARRATION],
  ),
  kept(
    "a comment before the narration after text that follows a comment over two lines",
    [[0, `${NOTE} Welcome.`]],
    [[0, ""], [0, "// A note."], [0, "Narration."]],
    [WELCOME, NARRATION],
  ),
  kept(
    "a comment over two lines before the narration's text",
    [[0, "Welcome."], [0, "Come in."]],
    [[0, `${NOTE} Narration.`], [0, "More."]],
    [...said("Welcome.", "Come in."), NARRATION, ["More.", "action:"]],
  ),
  kept(
    "a comment over two lines before the narration",
    [[0, "Welcome."]],
    [[0, NOTE], [0, "Narration."]],
    [WELCOME, NARRATION],
  ),
  kept(
    "a comment over two lines before every text",
    [[0, `${NOTE} Welcome.`], [0, `${NOTE} Come in.`]],
    [[0, `${NOTE} Narration.`], [0, "More."]],
    [...said("Welcome.", "Come in."), NARRATION, ["More.", "action:"]],
  ),
];

const COMMENT_LINES: [name: string, comment: string][] = [
  ["a comment and a `//` comment", "/* A note. */ // Another."],
  ["two comments", "/* A note. */ /* Another. */"],
  ["a comment over two lines and a `//` comment", `${NOTE} // Another.`],
  ["a comment over two lines and a second comment", `${NOTE} /* Another. */`],
  ["a comment", "/* A note. */"],
  ["a comment over two lines", NOTE],
];

const withBlanksAfterComments = (block: BlockScript): BlockScript => ({
  ...block,
  written: {
    "with blanks after each block comment": (level) => block.formatted(level).replace(/[*][/]$/gm, "$&  "),
    "with a non-breaking space after each block comment": (level) =>
      block.formatted(level).replace(/[*][/]$/gm, "$&\u00a0"),
  },
});

const AROUND_COMMENT_LINES: BlockScript[] = COMMENT_LINES.flatMap(([name, comment]) =>
  [
    kept(`${name} on a line before the first line`, [[0, comment], [0, "Welcome."]], [[0, "Narration."]], [
      WELCOME,
      NARRATION,
    ]),
    kept(`${name} on a line between two lines`, [[0, "Welcome."], [0, comment], [0, "Come in."]], [[0, "Narration."]], [
      ...said("Welcome.", "Come in."),
      NARRATION,
    ]),
  ].map(withBlanksAfterComments),
);

const BEFORE_NARRATION: BlockScript[] = COMMENT_LINES.filter(([, comment]) => comment !== `${NOTE} // Another.`).map(
  ([name, comment]) =>
    withBlanksAfterComments(
      kept(
        `${name} on a line before the narration, after text that follows a comment over two lines`,
        [[0, `${NOTE} Welcome.`]],
        [[0, comment], [0, "Narration."]],
        [WELCOME, NARRATION],
      ),
    ),
);

export const INSIDE_OPENING_BLOCK: BlockScript[] = [
  kept("a blank line before the first line", [[0, ""], [0, "Welcome."]], [[0, "Narration."]], [
    ...said("", "Welcome."),
    NARRATION,
  ]),
  kept("a comment before the first line", [[0, "// A note."], [0, "Welcome."]], [[0, "Narration."]], [WELCOME, NARRATION]),
  kept(
    "a comment over two lines before the first line",
    [[0, "/* A note\nthat goes on. */"], [0, "Welcome."]],
    [[0, "Narration."]],
    [WELCOME, NARRATION],
  ),
  kept(
    "a blank line between two lines",
    [[0, "Welcome."], [0, ""], [0, "Come in."]],
    [[0, "Narration."]],
    [...said("Welcome.", "", "Come in."), NARRATION],
  ),
  kept(
    "a comment between two lines",
    [[0, "Welcome."], [0, "// A note."], [0, "Come in."]],
    [[0, "Narration."]],
    [...said("Welcome.", "Come in."), NARRATION],
  ),
  kept(
    "a blank line and a comment before the narration",
    [[0, "Welcome."]],
    [[0, ""], [0, "// A note."], [0, "Narration."]],
    [WELCOME, NARRATION],
  ),
  kept(
    "a comment before the next arm",
    [[0, "Welcome."]],
    [[0, "/* A note. */"], [0, "// Another."]],
    [WELCOME],
  ),
  kept("a comment before the first line's text", [[0, "/* A note. */ Welcome."]], [[0, "Narration."]], [WELCOME, NARRATION]),
  kept(
    "a comment before each line's text",
    [[0, "/* A note. */ /* Another. */ Welcome."], [0, "/* A third. */ Come in."]],
    [[0, "/* A fourth. */ Narration."]],
    [...said("Welcome.", "Come in."), NARRATION],
  ),
  ...AFTER_COMMENT_OVER_LINES,
  ...AROUND_COMMENT_LINES,
  ...BEFORE_NARRATION,
  {
    ...kept("a line indented further than the first", [[0, "Welcome."], [0, "Come in."]], [[0, "Narration."]], [
      ...said("Welcome.", "Come in."),
      NARRATION,
    ]),
    written: {
      "with that line one level deeper": script(
        inScene("GUIDE:", [[0, "Welcome."], [1, "Come in."]], [[0, "Narration."]])(2, 1),
      ),
      "with the first line one level under the `|`": script(
        inScene("GUIDE:", [[0, "Welcome."], [1, "Come in."]], [[0, "Narration."]])(1, 0),
      ),
    },
  },
];

interface Place {
  name: string;
  before: Line[];
  opening: Line;
  content: number;
  after: Line[];
}

const place = (name: string, before: Line[], opening: Line, content: number, after: Line[] = [[1, "end"]]): Place => ({
  name,
  before,
  opening,
  content,
  after,
});

const MATCH = place("the `=>` of a `match` arm", [[1, "match gold"]], [2, "| 5 =>"], 4, [
  [2, "| other => Other."],
  [1, "end"],
]);

const THEN = place("the `then` of an `if`", [], [1, "if gold > 1 then"], 2);

const PLACES: Place[] = [
  MATCH,
  place("the `=>` of a `plural` arm", [[1, "plural gold"]], [2, "| other =>"], 4),
  THEN,
  place("the `then` of an `elseif`", [[1, "if gold > 9 then"], [2, "Rich."]], [1, "elseif gold > 1 then"], 2),
  place("an `else`", [[1, "if gold > 9 then"], [2, "Rich."]], [1, "else"], 2),
  place("a `do`", [], [1, "do"], 2),
  place("the `do` of a `for`", [], [1, "for i = 1, 1 do"], 2),
  place("a `repeat`", [], [1, "repeat"], 2, [[1, "until true"]]),
  place("a comment", [], [1, "/* A note. */"], 1, []),
  place("a comment after an arm's `|`", [[1, "cycle"]], [2, "| /* A note. */"], 3, [[2, "| Other."], [1, "end"]]),
  place("the `then` of an `if` on an arm's `|` line", [[1, "cycle"]], [2, "| if gold > 1 then"], 4, [
    [3, "end"],
    [2, "| Other."],
    [1, "end"],
  ]),
];

const opensAfter = (
  { name, before, opening: [level, text], content, after }: Place,
  block: string,
  opener: string,
  routing: string,
): BlockScript => {
  const layout = (openedLevel: number, laterLevel: number): Line[] => [
    [0, "scene start"],
    ...before,
    [level, `${text} ${opener}`],
    [openedLevel, "Welcome."],
    [openedLevel, ""],
    [openedLevel, "Come in."],
    [laterLevel, "Narration."],
    ...after,
    [0, "end"],
  ];
  return {
    name: `${block} after ${name}`,
    written: {
      "with every line one level too deep": script(layout(content + 2, content + 1)),
      "with the later line at the level of the opening line": script(layout(level + 1, level)),
    },
    formatted: script(layout(content + 1, content)),
    beats: [["Welcome.\n\nCome in.", routing], NARRATION],
    options: [],
  };
};

const saysAfter = ({ name, before, opening: [level, text], content, after }: Place): BlockScript => {
  const layout = (laterLevel: number): Line[] => [
    [0, "scene start"],
    ...before,
    [level, `${text} GUIDE: Welcome.`],
    [laterLevel, "Narration."],
    ...after,
    [0, "end"],
  ];
  return {
    name: `a cue and its text after ${name}`,
    written: {
      "with the later line one level too deep": script(layout(content + 1)),
      "with the later line at the level of the opening line": script(layout(level)),
    },
    formatted: script(layout(content)),
    beats: [WELCOME, NARRATION],
    options: [],
  };
};

export const CUES_AFTER_OTHER_TEXT: BlockScript[] = PLACES.map((where) =>
  opensAfter(where, "a cue", "GUIDE:", "dialogue:GUIDE"),
);

export const AFTER_OTHER_TEXT: BlockScript[] = [
  ...CUES_AFTER_OTHER_TEXT,
  ...PLACES.map(saysAfter),
  ...[MATCH, THEN].flatMap((where) =>
    otherBlocks.map(([name, opener, routing]) => opensAfter(where, name, opener, routing)),
  ),
];

const silent = (character: string): Beat => ["", `dialogue:${character}`];

const emptyAfter = ({ name, before, opening: [level, text], after }: Place): BlockScript => {
  const layout = (laterLevel: number): Line[] => [
    [0, "scene start"],
    ...before,
    [level, `${text} GUIDE:`],
    [laterLevel, "Narration."],
    ...after,
    [0, "end"],
  ];
  return {
    name: `a cue without lines after ${name}`,
    written: { "with the later line left of the opening line": script(layout(level - 1)) },
    formatted: script(layout(level)),
    beats: [silent("GUIDE"), NARRATION],
    options: [],
  };
};

const emptyIn = (name: string, lines: Line[], beats: Beat[]): BlockScript => ({
  name: `a cue without lines ${name}`,
  written: {},
  formatted: script([[0, "scene start"], ...lines, [0, "end"]]),
  beats,
  options: [],
});

export const AFTER_EMPTY_BLOCK: BlockScript[] = [
  ...PLACES.map(emptyAfter),
  ...COMMENT_LINES.flatMap(([name, comment]) => [
    withBlanksAfterComments(
      emptyIn(
        `but ${name}`,
        [[1, "cycle"], [2, "| GUIDE:"], [4, comment], [2, "Narration."], [2, "| Other."], [1, "end"]],
        [silent("GUIDE"), NARRATION],
      ),
    ),
    withBlanksAfterComments(
      emptyIn(
        `on a line of its own but ${name}`,
        [[1, "if gold > 1 then"], [2, "GUIDE:"], [3, comment], [2, "Narration."], [1, "end"]],
        [silent("GUIDE"), NARRATION],
      ),
    ),
  ]),
  emptyAfter(place("an arm's `|`", [[1, "cycle"]], [2, "|"], 3, [[2, "| Other."], [1, "end"]])),
  emptyIn(
    "before an if and a cue with lines",
    [
      [1, "cycle"],
      [2, "| GUIDE:"],
      [2, "if gold > 1 then"],
      [3, "Rich."],
      [2, "end"],
      [2, "BOB:"],
      [3, "Hi."],
      [2, "| Other."],
      [1, "end"],
    ],
    [silent("GUIDE"), ["Rich.", "action:"], ["Hi.", "dialogue:BOB"]],
  ),
  emptyIn(
    "after the `then` of the second `if` on its line",
    [[1, "if gold > 1 then if gold > 2 then GUIDE:"], [1, "Narration."], [2, "end"], [2, "More."], [1, "end"]],
    [silent("GUIDE"), NARRATION, ["More.", "action:"]],
  ),
  emptyIn(
    "before a line that opens another",
    [[1, "if gold > 1 then GUIDE:"], [1, "do BOB:"], [1, "Narration."], [1, "end"], [1, "More."], [1, "end"]],
    [silent("GUIDE"), silent("BOB"), NARRATION, ["More.", "action:"]],
  ),
  emptyIn(
    "on a line of its own",
    [[1, "if gold > 1 then"], [2, "GUIDE:"], [2, "Narration."], [1, "end"]],
    [silent("GUIDE"), NARRATION],
  ),
];

export const AFTER_LABEL: BlockScript[] = ["friend", "foe", "todo", "heathen", "choose", "repeat"].map((label) => {
  const layout = (deeper: number): Line[] => [
    [0, "scene start"],
    [1, `label ${label} GUIDE:`],
    [1 + deeper, "Welcome."],
    [1, "Narration."],
    [0, "end"],
  ];
  return {
    name: `a cue after the label ${label}`,
    written: { "with the first line one level deeper": script(layout(1)) },
    formatted: script(layout(0)),
    beats: [silent("GUIDE"), ["Welcome.", "action:"], NARRATION],
    options: [],
  };
});
