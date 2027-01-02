import { coupledScreenplay } from "../compiler/fixtures/coupledScreenplay";
import { type Edit, deleteLineEdit, insertEdit, insertEditAt, replaceEdit } from "./incremental";

export type EditStep = (text: string) => Edit;

export interface EditCase {
  name: string;
  source: string;
  steps: readonly EditStep[];
}

export interface SourceEdit {
  name: string;
  source: string;
  edit: (source: string) => Edit;
}

export function bigThenBlock(bodyLines: number): string {
  const body: string[] = [];
  for (let i = 1; i <= bodyLines; i++) {
    body.push(`    L${i}: This is dialogue line number ${i} inside the block.`);
  }
  return [
    "scene Main",
    "  choose",
    "    * Option A",
    "    * Option B",
    "  then", "    label greeting",
    ...body,
    "  end",
    "  done",
    "end",
    "",
  ].join("\n");
}

export const IF_BLOCK = `scene LoseTrust(c: companion)
  if c.trust == 0 then
    {c.name} doesn't trust you at all.
  elseif c.trust == 1 then
    {c.name} barely trusts you.
  else
    & c.trust -= 1
    {c.name} trusts you a little less...
  end
end
`;

export const CHOOSE_THEN = `scene main
  choose
    * Hi
    * Hey
  then
    label greeting
    She nods.
    He waves back slowly.
  end
  done
end
`;

export const FOR_LOOP = `function tally(items)
  total = 0
  for i in items do
    total = total + i
    n += 1
  end
  return total
end
`;

export const WHILE_LOOP = `function drain(stack)
  while #stack > 0 do
    x = stack[#stack]
    log(x)
  end
end
`;

export const NESTED = `scene Branchy
  choose
    * Go
  then
    label g
    if ready then
      for i in list do
        log(i)
      end
    end
    She nods.
  end
  done
end
`;

export const BLOCK_EDITS: SourceEdit[] = [
  { name: "if: edit then-body", source: IF_BLOCK, edit: (s) => replaceEdit(s, "doesn't trust you at all", "DOES NOT trust you") },
  { name: "if: edit elseif-body", source: IF_BLOCK, edit: (s) => replaceEdit(s, "barely trusts you", "hardly trusts you at all now") },
  { name: "if: edit else-body", source: IF_BLOCK, edit: (s) => replaceEdit(s, "a little less", "much much less") },
  { name: "if: edit condition", source: IF_BLOCK, edit: (s) => replaceEdit(s, "c.trust == 0", "c.trust <= 0") },
  { name: "if: bare stmt in else", source: IF_BLOCK, edit: (s) => replaceEdit(s, "c.trust -= 1", "c.trust -= 2") },
  { name: "then: edit body line", source: CHOOSE_THEN, edit: (s) => replaceEdit(s, "She nods.", "She nods slowly.") },
  { name: "then: edit choice", source: CHOOSE_THEN, edit: (s) => replaceEdit(s, "* Hey", "* Heya there") },
  { name: "then: insert into body", source: CHOOSE_THEN, edit: (s) => insertEdit(s, "She nods.", "\n    A pause.") },
  { name: "then: delete body line", source: CHOOSE_THEN, edit: (s) => deleteLineEdit(s, "He waves back") },
  { name: "for: edit body", source: FOR_LOOP, edit: (s) => replaceEdit(s, "total + i", "total + i * 2") },
  { name: "for: edit header", source: FOR_LOOP, edit: (s) => replaceEdit(s, "for i in items", "for i in entries") },
  { name: "while: edit body", source: WHILE_LOOP, edit: (s) => replaceEdit(s, "log(x)", "log(x, x)") },
  { name: "nested: edit innermost for-body", source: NESTED, edit: (s) => replaceEdit(s, "log(i)", "log(i, ready)") },
  { name: "nested: edit then-body after nested if", source: NESTED, edit: (s) => replaceEdit(s, "She nods.", "She nods twice.") },
];

export const editMiddleBodyLine = (s: string): Edit =>
  replaceEdit(
    s,
    "This is dialogue line number 20 inside the block.",
    "This is EDITED dialogue line 20.",
  );

export const IN_BLOCK_SOURCE = bigThenBlock(40);

export const IN_BLOCK_EDITS: { name: string; edit: (s: string) => Edit }[] = [
  { name: "edit a middle body line", edit: editMiddleBodyLine },
  {
    name: "edit the first body line",
    edit: (s) =>
      replaceEdit(
        s,
        "This is dialogue line number 1 inside the block.",
        "First line, edited.",
      ),
  },
  {
    name: "edit the last body line",
    edit: (s) =>
      replaceEdit(
        s,
        "This is dialogue line number 40 inside the block.",
        "Last line, edited.",
      ),
  },
  {
    name: "insert a new body line",
    edit: (s) =>
      insertEdit(
        s,
        "This is dialogue line number 20 inside the block.",
        "\n    Freshly inserted line.",
      ),
  },
  {
    name: "delete a body line",
    edit: (s) => deleteLineEdit(s, "dialogue line number 21"),
  },
];

export const WARMED_BLOCK_EDIT: EditCase = {
  name: "mid-block edit after a warm-up edit",
  source: IN_BLOCK_SOURCE,
  steps: [
    (s) =>
      replaceEdit(
        s,
        "This is dialogue line number 10 inside the block.",
        "This is WARMED dialogue line 10.",
      ),
    editMiddleBodyLine,
  ],
};

const DEPTH_CHANGE_SOURCE = bigThenBlock(30);

export const DEPTH_CHANGE_EDITS: SourceEdit[] = [
  {
    name: "open a nested if mid-body (deepens everything after)",
    source: DEPTH_CHANGE_SOURCE,
    edit: (s) =>
      insertEdit(
        s,
        "This is dialogue line number 10 inside the block.",
        "\n    if ready then",
      ),
  },
  {
    name: "close the block early (insert end mid-body)",
    source: DEPTH_CHANGE_SOURCE,
    edit: (s) =>
      insertEdit(
        s,
        "This is dialogue line number 10 inside the block.",
        "\n  end",
      ),
  },
  {
    name: "delete the block's end (scope extends to EOF)",
    source: DEPTH_CHANGE_SOURCE,
    edit: (s) => deleteLineEdit(s, "  end"),
  },
  {
    name: "delete a nested end (inner scope swallows outer content)",
    source: NESTED,
    edit: (s) => deleteLineEdit(s, "      end"),
  },
  {
    name: "insert a nested for-loop inside the if",
    source: NESTED,
    edit: (s) =>
      insertEdit(s, "if ready then", "\n      while more do\n        x\n      end"),
  },
  {
    name: "dedent: replace a body line with an end + content",
    source: DEPTH_CHANGE_SOURCE,
    edit: (s) =>
      replaceEdit(
        s,
        "    L15: This is dialogue line number 15 inside the block.",
        "  end\n  done2",
      ),
  },
];

const TYPING_TARGET = "This is dialogue line number 20 inside the block.";
const TYPED = " And typed!";
const TYPING_FROM = IN_BLOCK_SOURCE.indexOf(TYPING_TARGET) + TYPING_TARGET.length;

export const TYPING_BURST: EditCase = {
  name: "a typing burst inside a large block",
  source: IN_BLOCK_SOURCE,
  steps: [
    ...Array.from(TYPED, (typed, i) => (): Edit => ({
      from: TYPING_FROM + i,
      to: TYPING_FROM + i,
      insert: typed,
    })),
    () => ({
      from: TYPING_FROM + TYPED.length - 7,
      to: TYPING_FROM + TYPED.length,
      insert: "",
    }),
  ],
};

const ALTERNATING_SOURCE = bigThenBlock(30);

export const ALTERNATING_ENDS: EditCase = {
  name: "edits at alternating ends of the document",
  source: ALTERNATING_SOURCE,
  steps: [
    {
      from: ALTERNATING_SOURCE.indexOf("Option A") + 8,
      to: ALTERNATING_SOURCE.indexOf("Option A") + 8,
      insert: "!",
    },
    {
      from: ALTERNATING_SOURCE.length - 1,
      to: ALTERNATING_SOURCE.length - 1,
      insert: "# trailing note\n",
    },
    replaceEdit(ALTERNATING_SOURCE, "dialogue line number 5", "dialogue line FIVE"),
  ].map((edit) => () => edit),
};

export const TAIL_SOURCE = bigThenBlock(30);

export const TAIL_EDITS: { name: string; edit: (s: string) => Edit }[] = [
  {
    name: "single backspace at EOF",
    edit: (s) => ({ from: s.length - 1, to: s.length, insert: "" }),
  },
  {
    name: "delete the last line",
    edit: (s) => {
      const from = s.lastIndexOf("\n", s.length - 2) + 1;
      return { from, to: s.length, insert: "" };
    },
  },
  {
    name: "delete the last 150 characters",
    edit: (s) => ({ from: s.length - 150, to: s.length, insert: "" }),
  },
  {
    name: "equal-length type-over at EOF",
    edit: (s) => ({ from: s.length - 6, to: s.length, insert: "XXXXX\n" }),
  },
  {
    name: "insert at EOF",
    edit: (s) => ({
      from: s.length,
      to: s.length,
      insert: "A trailing action line.\n",
    }),
  },
];

export const editFifthBodyLine = (s: string): Edit =>
  replaceEdit(s, "dialogue line number 5", "dialogue line number FIVE");

export const WARMED_BACKSPACE: EditCase = {
  name: "backspace at EOF after a warm-up edit",
  source: TAIL_SOURCE,
  steps: [
    (s) => replaceEdit(s, "dialogue line number 10", "dialogue line number TEN"),
    (s) => ({ from: s.length - 1, to: s.length, insert: "" }),
    (s) => replaceEdit(s, "dialogue line number 20", "dialogue line 20 EDIT"),
  ],
};

export const BRANCH_SOURCE = bigThenBlock(40);

export const TAIL_REWRITE_THEN_GROW: EditCase = {
  name: "a tail rewrite, then a scene appended",
  source: BRANCH_SOURCE,
  steps: [
    (s) => ({
      from: s.indexOf("    L30:"),
      to: s.length,
      insert: "  end\n  done\nend\n",
    }),
    (s) => ({
      from: s.length,
      to: s.length,
      insert: "scene Extra()\n  More content here.\nend\n",
    }),
  ],
};

const dialogueLine = (number: number, text: string): EditStep => (s) =>
  replaceEdit(s, `dialogue line number ${number}`, text);

export const ABANDONED_PARSE: EditCase = {
  name: "the edit of a parse abandoned midway",
  source: BRANCH_SOURCE,
  steps: [dialogueLine(20, "dialogue line number XX")],
};

export const AFTER_AN_ABANDONED_PARSE: EditCase = {
  name: "the edit parsed after another's parse was abandoned",
  source: BRANCH_SOURCE,
  steps: [dialogueLine(30, "dialogue line number YY")],
};

export const BRANCH_A: EditCase = {
  name: "one branch off a tree, edited again",
  source: BRANCH_SOURCE,
  steps: [
    dialogueLine(15, "branch A line"),
    (s) => replaceEdit(s, "branch A line", "branch A line more"),
  ],
};

export const BRANCH_B: EditCase = {
  name: "another branch off the same tree",
  source: BRANCH_SOURCE,
  steps: [dialogueLine(25, "branch B line")],
};

export const ABANDONED_BEFORE_A_TAIL_REWRITE: EditCase = {
  name: "the edit abandoned before a tail rewrite",
  source: BRANCH_SOURCE,
  steps: [dialogueLine(10, "dialogue line number QQ")],
};

export const TRAILING_WHITESPACE_RESTART: EditCase = {
  name: "trailing whitespace after a top-level end",
  source: "while x do\n  foo()\nend  \nAn action line here.\nAnother action line.\n",
  steps: [
    (s) => replaceEdit(s, "Another action line.", "Another EDITED line."),
    (s) => replaceEdit(s, "An action line here.", "An action line HERE."),
  ],
};

export const BLANK_LINE_RESTART: EditCase = {
  name: "newlines typed at blank lines inside open scopes",
  source: [
    "function f(...)",
    "  local x, t, f, maker = 1, {}, print, print",
    '    local k = maker "A"',
    '      "B"',
    "    do",
    "      local w = 1",
    "    end",
    "    for k, v in pairs(t) do",
    "      print(k)",
    "end",
  ].join("\n"),
  steps: [157, 127, 136].map((at) => (): Edit => ({ from: at, to: at, insert: "\n" })),
};

const PLAIN_PREFIX = "  Plain line.\n".repeat(20);

const MATCH_SOURCE = `${PLAIN_PREFIX}  match (a
b
c
d
e) | A | B
  Plain line.
`;

const touchPrefix = (s: string) => replaceEdit(s, "  Plain line.", "  Plain lines.");

const closedThreeLinesBelow = (
  name: string,
  opening: string,
  [first, second, last]: [string, string, string],
  closed: string,
): EditCase => ({
  name,
  source: `${PLAIN_PREFIX}${opening}\n${first}\n${second}\n${last}\n  Plain line.\n`,
  steps: [touchPrefix, (s) => replaceEdit(s, last, closed)],
});

export const READ_PAST_LINE_CASES: EditCase[] = [
  {
    name: "a match header loses the bar after its condition",
    source: MATCH_SOURCE,
    steps: [touchPrefix, (s) => replaceEdit(s, "e) |", "e) +")],
  },
  {
    name: "a match header gains a bar after its condition",
    source: MATCH_SOURCE.replace("e) |", "e) +"),
    steps: [touchPrefix, (s) => replaceEdit(s, "e) +", "e) |")],
  },
  closedThreeLinesBelow("a choice's label", "+ (abc", ["  First.", "  Second.", "  Third."], "  Third.)"),
  closedThreeLinesBelow("a text command", "Hello <wait", ["First.", "Second.", "Third."], "Third>"),
  closedThreeLinesBelow("a parenthetical line", "HERO:\n  (whis", ["  First.", "  Second.", "  Third."], "  Third.)"),
  closedThreeLinesBelow("an image command", "[[show bg", ["First.", "Second.", "Third."], "Third.]]"),
  closedThreeLinesBelow("an audio command", "((play music", ["First.", "Second.", "Third."], "Third.))"),
  closedThreeLinesBelow("a choice's braces", "+ Choice\n{a", ["b", "c", "d"], "d}"),
  closedThreeLinesBelow(
    "a choose block's then clause",
    "scene main\n  choose\n    * Hi\n  then (greet",
    ["    a", "    b", "    c"],
    "    c)",
  ),
  closedThreeLinesBelow("a rich text tag", 'Go <color="red', ["First.", "Second.", "Third."], 'Third.">x'),
];

const OPERAND_PREFIX = "  Plain line.\n".repeat(12);

const operandSource = (between: string, next = "  local r = 1") => `${OPERAND_PREFIX}  local q =${between}
${next}
  Plain line.
`;

export const splitNextKeyword = (s: string) => insertEditAt(s, "  local r", 3, "\n");

export const LATER_OPERAND_EDITS: SourceEdit[] = [
  { name: "split the next statement's keyword", source: operandSource(""), edit: splitNextKeyword },
  { name: "finish a keyword on the next line", source: operandSource("", "  l"), edit: (s) => insertEditAt(s, "  l\n  Plain", 3, "ocal r = 1") },
  { name: "split the keyword after blank lines", source: operandSource("\n\n\n"), edit: splitNextKeyword },
  { name: "split the keyword after comment lines", source: operandSource("\n  -- note\n  -- more\n  -- most"), edit: splitNextKeyword },
  { name: "split the keyword after a comment that spans lines", source: operandSource("\n--[[ a\nb\n]]"), edit: splitNextKeyword },
  { name: "split the keyword after a comment that opens on the operator's line", source: operandSource(" --[[ a\nb ]]"), edit: splitNextKeyword },
  { name: "delete the next statement", source: operandSource(""), edit: (s) => replaceEdit(s, "  local r = 1\n", "") },
  { name: "close a comment that spans lines from inside it", source: operandSource("\n--[[ a\nb\nc\nd\ne\nf\n]]"), edit: (s) => replaceEdit(s, "\ne\n", "\n]] l\n") },
  { name: "type on a blank line under blank lines from the document's start", source: "\n" + "  \n".repeat(100) + "  local q =\n  local r = 1\n", edit: (s) => insertEditAt(s, "  \n  local q", 0, " ") },
];

export const SPLIT_KEYWORD_IN_FUNCTION: EditCase = {
  name: "split the keyword inside a function body",
  source: `${OPERAND_PREFIX}function f()
  local q =
  -- note
  -- more
  -- most
  local r = 1
  return r
end
`,
  steps: [(s) => insertEditAt(s, "  return r", 10, " "), splitNextKeyword],
};

export const FINISH_KEYWORD_PAST_A_SLICE: EditCase = {
  name: "finish a keyword after the operator's line ends a slice of the document",
  source: "  Plain line.\n".repeat(1170) + "  local q =\n  l\n  Plain line.\n",
  steps: [(s) => insertEditAt(s, "  l\n  Plain", 3, "ocal r = 1")],
};

export const TRAILING_COMMA_SOURCE = `function f(ok)
  local a, g = 1, -- note
    2
  if ok then
    local b, c = 3,

      4
  end
  repeat
    local d = 5
  until true
  return a + g
end
store hp = 100
The hero has {hp} health.
`;

export const TRAILING_COMMA_EDITS: [string, (src: string) => Edit][] = [
  ["delete the continued value", (s) => deleteLineEdit(s, "    2\n")],
  ["edit the continued value", (s) => replaceEdit(s, "    2\n", "    2 + 3\n")],
  ["delete the comma", (s) => replaceEdit(s, "1, -- note", "1 -- note")],
  ["delete the comment", (s) => replaceEdit(s, "1, -- note", "1,")],
  ["delete the value after a blank line", (s) => deleteLineEdit(s, "      4\n")],
  ["add a comma before `until`", (s) => replaceEdit(s, "local d = 5", "local d = 5,")],
  ["add a comma before prose", (s) => replaceEdit(s, "store hp = 100", "store hp = 100,")],
  ["type a value after a new comma", (s) => replaceEdit(s, "local d = 5\n", "local d, e = 5,\n    6\n")],
];

export const REASSIGNMENT_SOURCE = `function f(ok)
  local a, g = 0, 0
  a, g = 1, -- note
    2
  if ok then
    a, g = 3,

      4
  else
    a = 5
  end
  repeat
    g = 6
  until true
  return a + g
end
store hp, mp = 100, 50

scene start
  hp, mp = 90, 40
  The hero has {hp} health.
end
`;

export const REASSIGNMENT_EDITS: [string, (src: string) => Edit][] = [
  ["delete the continued value", (s) => deleteLineEdit(s, "    2\n")],
  ["edit the continued value", (s) => replaceEdit(s, "    2\n", "    2 + 3\n")],
  ["delete the comma", (s) => replaceEdit(s, "1, -- note", "1 -- note")],
  ["delete the comment", (s) => replaceEdit(s, "1, -- note", "1,")],
  ["delete the value after a blank line", (s) => deleteLineEdit(s, "      4\n")],
  ["add a comma before `else`", (s) => replaceEdit(s, "    a = 5\n", "    a, g = 5,\n")],
  ["add a comma before `until`", (s) => replaceEdit(s, "g = 6", "a, g = 6,")],
  ["add a comma before prose", (s) => replaceEdit(s, "hp, mp = 90, 40", "hp, mp = 90,")],
  ["type a value after a new comma", (s) => replaceEdit(s, "    g = 6\n", "    a, g = 6,\n      7\n")],
  ["break the target list after its comma", (s) => replaceEdit(s, "  a, g = 1, -- note\n", "  a,\n    g = 1, -- note\n")],
  ["type a comma that ends a target", (s) => replaceEdit(s, "    a = 5\n", "    a,\n      g = 5, 6\n")],
];

export const CUE = "    CHARACTER:\n      What do they say?\n\n";

export const LONG_CLAUSE_CUES = 300;

export const LONG_CLAUSE = [
  "scene room",
  "  Somebody tosses a bag --",
  "",
  "  choose",
  "    + [Success!]",
  "      The catch lands.",
  "",
  "    + [Fail...]",
  "      The catch misses.",
  "  then",
  "",
  Array.from(
    { length: LONG_CLAUSE_CUES },
    (_, i) => `    SPEAKER_${i}:\n      (aside ${i})\n      Line number ${i}.\n`,
  ).join("\n"),
  "  end",
  "end",
  "",
].join("\n");

export const LONG_CLAUSE_FROM = LONG_CLAUSE.indexOf("  then");
export const LONG_CLAUSE_TO = LONG_CLAUSE.indexOf("  end\nend");

const insertCueAt = (find: string): EditStep => (s) => {
  const at = s.indexOf(find);
  return { from: at, to: at, insert: CUE };
};

export const CUE_DEEP_IN_A_CLAUSE: EditCase = {
  name: "a cue inserted deep in a long clause, then typed in",
  source: LONG_CLAUSE,
  steps: [
    insertCueAt(`    SPEAKER_${LONG_CLAUSE_CUES / 2}:`),
    (s) => insertEditAt(s, "What do they say?", 4, "x"),
  ],
};

export const CUE_IN_A_CHOICE: EditCase = {
  name: "a cue inserted in a choice above a long clause",
  source: LONG_CLAUSE,
  steps: [insertCueAt("      The catch lands.")],
};

export const CLAUSE_EDIT_SEEDS = [1, 2, 3];

export const randomClauseEdits = (seed: number): EditCase => {
  let state = seed;
  const rand = () => {
    state = (Math.imul(state, 1103515245) + 12345) | 0;
    return ((state >>> 0) % 1_000_000) / 1_000_000;
  };
  const inserts = ["x", " ", "\n", "(", ")", ":", "{", "}", "*", "_", CUE, ""];
  const edits = Array.from({ length: 12 }, (): Edit => {
    const at = LONG_CLAUSE_FROM + Math.floor(rand() * (LONG_CLAUSE_TO - LONG_CLAUSE_FROM));
    const insert = inserts[Math.floor(rand() * inserts.length)]!;
    return { from: at, to: insert === "" ? at + 1 : at, insert };
  });
  return {
    name: `a random chain of edits through a long clause's cues, seed ${seed}`,
    source: LONG_CLAUSE,
    steps: edits.map((edit) => () => edit),
  };
};

export const EDIT_ABOVE_A_CLAUSE: EditCase = {
  name: "an edit above a long clause",
  source: `A line above.\n\n${LONG_CLAUSE}`,
  steps: [() => ({ from: 0, to: 0, insert: "x" })],
};

export const ROOM_SCENES = 40;
export const ROOM_CUES = 20;

export function roomScene(n: number): string {
  const cues = Array.from(
    { length: ROOM_CUES },
    (_, i) => `    SPEAKER_${n}_${i}:\n      (aside ${i})\n      Line ${n} number ${i}.\n`,
  ).join("\n");
  return [
    `scene room_${n}`,
    "  Somebody tosses a bag --",
    "",
    "  choose",
    "    + [Success!]",
    "      The catch lands.",
    "",
    "    + [Fail...]",
    "      The catch misses.",
    "  then",
    "",
    cues,
    "  end",
    "end",
    "",
  ].join("\n");
}

export const ROOMS = Array.from({ length: ROOM_SCENES }, (_, n) => roomScene(n)).join("\n");

const MIDDLE_ROOM = ROOM_SCENES / 2;

export const ROOM_CUE_AT = ROOMS.indexOf(`    SPEAKER_${MIDDLE_ROOM}_${ROOM_CUES / 2}:`);
export const ROOM_TYPED_AT = ROOMS.indexOf(`Line ${MIDDLE_ROOM} number ${ROOM_CUES / 2}.`) + 4;

const typedInRoom = (insert: string, after = 0): EditStep => () => ({
  from: ROOM_TYPED_AT + after,
  to: ROOM_TYPED_AT + after,
  insert,
});

export const ROOM_TYPED: EditCase = {
  name: "a character typed in the middle scene of many",
  source: ROOMS,
  steps: [typedInRoom("x")],
};

export const ROOM_DISCARDED: EditCase = {
  name: "text typed in a state that is then discarded",
  source: ROOMS,
  steps: [typedInRoom("discarded")],
};

export const ROOM_CUE_THEN_TYPED: EditCase = {
  name: "a cue inserted in the middle scene of many, then typed after",
  source: ROOMS,
  steps: [
    () => ({ from: ROOM_CUE_AT, to: ROOM_CUE_AT, insert: CUE }),
    typedInRoom("y", CUE.length),
  ],
};

export const ROOM_TYPED_FROM_A_STALE_BASE: EditCase = {
  name: "a character typed from a base two states back",
  source: ROOMS,
  steps: [typedInRoom("z")],
};

export const ROOM_EDITS: EditCase[] = [
  ROOM_TYPED,
  ROOM_DISCARDED,
  ROOM_CUE_THEN_TYPED,
  ROOM_TYPED_FROM_A_STALE_BASE,
];

export const COUPLED_SCREENPLAY = coupledScreenplay();

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FUZZ_INSERTS = ["x", " ", "\n", "\n\n", "scene A\n", "end\n", "@ Bob\n", "Hi there.\n", "{", "}", "(", ")", "\"", "--", "# t", "~ x = 1\n", "> A\n", "\t"];

function randomChange(rand: () => number, text: string): Edit {
  const kind = Math.floor(rand() * 4);
  const pos = Math.floor(rand() * (text.length + 1));
  const insert = FUZZ_INSERTS[Math.floor(rand() * FUZZ_INSERTS.length)]!;
  if (kind === 0) return { from: pos, to: pos, insert };
  const to = Math.min(text.length, pos + 1 + Math.floor(rand() * 20));
  if (kind === 1) return { from: pos, to, insert: "" };
  if (kind === 2) return { from: pos, to, insert: text.slice(pos, to - 1) + insert };
  return { from: text.length, to: text.length, insert };
}

export const fuzzedSingleChanges = (): Edit[] => {
  const rand = mulberry32(1811);
  return Array.from({ length: 300 }, () => randomChange(rand, COUPLED_SCREENPLAY));
};

export const fuzzedTransactions = (): Edit[][] => {
  const text = COUPLED_SCREENPLAY;
  const rand = mulberry32(366);
  return Array.from({ length: 200 }, () => {
    const count = 2 + Math.floor(rand() * 3);
    const changes: Edit[] = [];
    let floor = 0;
    for (let k = 0; k < count && floor < text.length; k++) {
      const from = floor + Math.floor(rand() * ((text.length - floor) / (count - k)));
      const to = Math.min(text.length, from + Math.floor(rand() * 8));
      changes.push({ from, to, insert: FUZZ_INSERTS[Math.floor(rand() * FUZZ_INSERTS.length)]! });
      floor = to + 1;
    }
    return changes;
  });
};

export const NAMED_TRANSACTIONS: [string, Edit[]][] = [
  ["appends a scene at the end", [{ from: COUPLED_SCREENPLAY.length, to: COUPLED_SCREENPLAY.length, insert: "\nscene Z\nHi.\nend\n" }]],
  ["deletes the document tail", [{ from: COUPLED_SCREENPLAY.length - 10, to: COUPLED_SCREENPLAY.length, insert: "" }]],
  ["edits the start and the end together", [{ from: 0, to: 0, insert: "x" }, { from: COUPLED_SCREENPLAY.length, to: COUPLED_SCREENPLAY.length, insert: "\nend\n" }]],
  ["edits two distant middle points", [{ from: 40, to: 45, insert: "" }, { from: Math.floor(COUPLED_SCREENPLAY.length / 2), to: Math.floor(COUPLED_SCREENPLAY.length / 2), insert: "\n@ Bob\n" }]],
];

const oneStep = (cases: readonly SourceEdit[]): EditCase[] =>
  cases.map(({ name, source, edit }) => ({ name, source, steps: [edit] }));

export const EDIT_CASES: EditCase[] = [
  ...oneStep(BLOCK_EDITS),
  ...oneStep(IN_BLOCK_EDITS.map((c) => ({ ...c, source: IN_BLOCK_SOURCE }))),
  WARMED_BLOCK_EDIT,
  ...oneStep(DEPTH_CHANGE_EDITS),
  TYPING_BURST,
  ALTERNATING_ENDS,
  ...TAIL_EDITS.map(({ name, edit }) => ({
    name,
    source: TAIL_SOURCE,
    steps: [edit, editFifthBodyLine],
  })),
  WARMED_BACKSPACE,
  TAIL_REWRITE_THEN_GROW,
  ABANDONED_PARSE,
  AFTER_AN_ABANDONED_PARSE,
  BRANCH_A,
  BRANCH_B,
  ABANDONED_BEFORE_A_TAIL_REWRITE,
  TRAILING_WHITESPACE_RESTART,
  BLANK_LINE_RESTART,
  ...READ_PAST_LINE_CASES,
  ...oneStep(LATER_OPERAND_EDITS),
  SPLIT_KEYWORD_IN_FUNCTION,
  FINISH_KEYWORD_PAST_A_SLICE,
  ...oneStep(TRAILING_COMMA_EDITS.map(([name, edit]) => ({ name, source: TRAILING_COMMA_SOURCE, edit }))),
  ...oneStep(REASSIGNMENT_EDITS.map(([name, edit]) => ({ name, source: REASSIGNMENT_SOURCE, edit }))),
  CUE_DEEP_IN_A_CLAUSE,
  CUE_IN_A_CHOICE,
  ...CLAUSE_EDIT_SEEDS.map(randomClauseEdits),
  EDIT_ABOVE_A_CLAUSE,
  ...ROOM_EDITS,
];

export interface Transaction {
  name: string;
  source: string;
  changes: readonly Edit[];
}

const numbered = (name: string, transactions: readonly (readonly Edit[])[]): Transaction[] =>
  transactions.map((changes, i) => ({
    name: `${name} ${i + 1}`,
    source: COUPLED_SCREENPLAY,
    changes,
  }));

export const TRANSACTIONS: Transaction[] = [
  ...numbered("fuzzed single change", fuzzedSingleChanges().map((change) => [change])),
  ...numbered("fuzzed transaction", fuzzedTransactions()),
  ...NAMED_TRANSACTIONS.map(([name, changes]) => ({
    name: `a transaction that ${name}`,
    source: COUPLED_SCREENPLAY,
    changes,
  })),
];
