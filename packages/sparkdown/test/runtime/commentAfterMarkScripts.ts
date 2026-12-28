export interface CommentScript {
  name: string;
  written: (comment: string) => string;
  beats: [text: string, routing: string][];
  options?: string[];
}

const MARKS: [name: string, mark: string, routing: string][] = [
  ["a cue", "GUIDE:", "dialogue:GUIDE"],
  ["an action mark", ":", "action:"],
  ["a heading mark", "$:", "heading:"],
  ["a title mark", "^:", "title:"],
  ["a transitional mark", "%:", "transitional:"],
  ["a write mark", "@place:", "place:"],
];

const DECLARED = `store gold = 5
store turns = 0

define character.GUIDE {
  name = "Guide"
}

layout page {
  place { text }
}

`;

const scene = (lines: string[]) => `${DECLARED}scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const last: [string, string] = ["Last.", "action:"];
const shown: [string, string] = ["Hello.", "action:"];

export const LINE_COMMENT = " // note";

export const COMMENTS = [
  LINE_COMMENT,
  " //",
  " /* note */",
  "/* note */",
  " /* one */ /* two */ // three",
  " /* note */ # tag",
  " /* note\n      more */",
  " /* note\nmore */ // three",
];

export const MARK_SCRIPTS: CommentScript[] = MARKS.flatMap(([name, mark, routing]): CommentScript[] => [
  {
    name: `${name} with a line under it`,
    written: (comment) => scene([`${mark}${comment}`, "  Hello.", "Last."]),
    beats: [["Hello.", routing], last],
  },
  {
    name: `${name} with nothing under it`,
    written: (comment) => scene([`${mark}${comment}`, "Last."]),
    beats: [["", routing], last],
  },
  {
    name: `${name} on an arm's line`,
    written: (comment) => scene(["cycle", `  | ${mark}${comment}`, "      Hello.", "  | Other.", "end", "Last."]),
    beats: [["Hello.", routing], last],
  },
]);

const keyword = (
  name: string,
  lines: (comment: string) => string[],
  beats: [string, string][] = [shown, last],
  options?: string[],
): CommentScript => ({ name, written: (comment) => scene(lines(comment)), beats, options });

export const KEYWORD_SCRIPTS: CommentScript[] = [
  keyword("the `then` of an `if`", (c) => [`if gold > 1 then${c}`, "  Hello.", "end", "Last."]),
  keyword("a `then` with nothing under it", (c) => [`if gold > 1 then${c}`, "end", "Last."], [last]),
  keyword("the `then` of an `elseif`", (c) => [
    "if gold > 9 then", "  No.", `elseif gold > 1 then${c}`, "  Hello.", "end", "Last.",
  ]),
  keyword("`else`", (c) => ["if gold > 9 then", "  No.", `else${c}`, "  Hello.", "end", "Last."]),
  keyword("the `end` of an `if`", (c) => ["if gold > 1 then", "  Hello.", `end${c}`, "Last."]),
  keyword("the `do` of a `for`", (c) => [`for i = 1, 2 do${c}`, "  Hello.", "end", "Last."], [shown, shown, last]),
  keyword(
    "the `do` of a `while`",
    (c) => [`while turns < 2 do${c}`, "  Hello.", "  & turns = turns + 1", "end", "Last."],
    [shown, shown, last],
  ),
  keyword("`do`", (c) => [`do${c}`, "  Hello.", "end", "Last."]),
  keyword("`repeat`", (c) => [`repeat${c}`, "  Hello.", "until true", "Last."]),
  ...["queue", "cycle", "chain", "shuffle", "shuffle queue", "shuffle cycle", "shuffle chain"].flatMap((word) => [
    keyword(`\`${word}\``, (c) => [`${word}${c}`, "  | Hello.", "end", "Last."]),
    keyword(`the \`end\` of a \`${word}\``, (c) => [word, "  | Hello.", `end${c}`, "Last."]),
  ]),
  keyword("the `|` of an arm", (c) => ["cycle", `  |${c}`, "    Hello.", "end", "Last."]),
  keyword("the `|` of an arm with nothing under it", (c) => ["cycle", `  |${c}`, "  | Other.", "end", "Last."], [last]),
  keyword("the value of an `until`", (c) => ["repeat", "  Hello.", "  & turns = turns + 1", `until turns == 2${c}`, "Last."], [
    shown, shown, last,
  ]),
  keyword("a name at the end of an `until`", (c) => ["repeat", "  Hello.", `until gold - 4 and gold${c}`, "Last."]),
  keyword("the value of a `match`", (c) => [`match gold${c}`, "  | 5 => Hello.", "end", "Last."]),
  keyword("a sum in a `match`", (c) => [`match gold + turns${c}`, "  | 5 => Hello.", "end", "Last."]),
  keyword("the value of a `plural`", (c) => [`plural gold${c}`, "  | other => Hello.", "end", "Last."]),
  keyword("the `=>` of a `match`", (c) => ["match gold", `  | 5 =>${c}`, "    Hello.", "end", "Last."]),
  keyword("the `end` of a `match`", (c) => ["match gold", "  | 5 => Hello.", `end${c}`, "Last."]),
  keyword("the `=>` of a `plural`", (c) => ["plural gold", `  | other =>${c}`, "    Hello.", "end", "Last."]),
  keyword("the `end` of a `plural`", (c) => ["plural gold", "  | other => Hello.", `end${c}`, "Last."]),
  keyword("`choose`", (c) => [`choose${c}`, "  Hello.", "  * Stay", "end"], [shown], ["Stay"]),
  keyword("an `if` around an option", (c) => [
    "Hello.", "choose", `  if gold > 1 then${c}`, "    * Stay", `  end${c}`, "  * Go", "end",
  ], [shown], ["Stay", "Go"]),
  keyword("`label NAME`", (c) => [`label spot${c}`, "Hello.", "Last."]),
  keyword("`done`", (c) => ["Hello.", `done${c}`, "label later", "Last."], [shown]),
  keyword("`fin`", (c) => ["Hello.", `fin${c}`, "label later", "Last."], [shown]),
  {
    name: "the `end` of a scene",
    written: (c) => `${DECLARED}scene start\n  Hello.\nend${c}\n`,
    beats: [shown],
  },
  {
    name: "the `end` of a branch",
    written: (c) => `${DECLARED}scene start\n  -> hall\n  branch hall\n    Hello.\n  end${c}\nend\n`,
    beats: [shown],
  },
];

export const DIVISION_SCRIPTS: CommentScript[] = [
  keyword("`//` with no space after it in a `match`", (c) => [`match gold//2${c}`, "  | 2 => Hello.", "end", "Last."]),
  keyword("`//` in the brackets of a `match`", (c) => [`match (gold // 2)${c}`, "  | 2 => Hello.", "end", "Last."]),
  keyword("`//` in the brackets of an `until`", (c) => ["repeat", "  Hello.", `until (gold // 2) == 2${c}`, "Last."]),
  keyword("`//` in a statement", (c) => ["& turns = gold // 2", `if turns // 2 == 1 then${c}`, "  Hello.", "end", "Last."]),
  {
    name: "`//` in a function",
    written: (c) =>
      `${DECLARED}function half(value)
  local count = 0
  repeat
    count = count + 1
  until count // 2 == 1
  return match value // count | 2 => "yes" | other => "no" end
end

scene start
  match half(gold)${c}
    | yes => Hello.
    | other => No.
  end
  Last.
end
`,
    beats: [shown, last],
  },
];

export const CHOSEN_SCRIPTS: CommentScript[] = [
  keyword("the `then` of a `choose`", (c) => ["choose", "  * Stay", `then${c}`, "  Hello.", "end", "Last."]),
  keyword("the `end` of a `choose`", (c) => ["choose", "  * Stay", `end${c}`, "Hello.", "Last."]),
];

export const INLINE_SCRIPTS: CommentScript[] = MARKS.map(([name, mark, routing]) => ({
  name: `${name} with text after the comment`,
  written: (comment) => scene([`${mark}${comment} Hello.`, "Last."]),
  beats: [["Hello.", routing], last],
}));
