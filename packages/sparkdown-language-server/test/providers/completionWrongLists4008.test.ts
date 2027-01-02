import { describe, expect, test } from "vitest";
import { compileProject, complete, labelsAt } from "./completionHarness";
import { isCoded, reportText } from "@impower/sparkdown/test/reportText";

const STORY = `store gold = 5

function save()
end

scene start
  Hello.
  branch middle
  end
end

scene go
end

branch outside
end
`;

const sorted = (labels: string[]) => [...labels].sort();

const storyTargets = (body: string) => labelsAt(`${STORY}\nscene last\n  ${body}\nend\n`);

const TERMINATORS = ["DONE", "END"];

const withoutTerminators = (labels: string[]) => sorted(labels.filter((label) => !TERMINATORS.includes(label)));

const withLetter = (line: string) => line.replace(/ ?@1/, " g@1");

describe("an empty `->` in Luau code offers a story line's targets, and a terminator only where one is accepted (I-4004)", () => {
  const STORY_LINE = storyTargets("-> @1");
  const TARGETS = withoutTerminators(STORY_LINE);

  test("a story line offers the scenes and the terminators", () => {
    expect(STORY_LINE).toEqual(expect.arrayContaining(["DONE", "END", "start", "go", "last"]));
    expect(STORY_LINE).not.toContain("gold");
    expect(STORY_LINE).not.toContain("save");
  });

  test.each([
    'You {cycle | -> @1 | "b" end}.',
    'You {cycle |->@1| "b" end}.',
    'You {cycle | "b" | -> @1 end}.',
    'You {cycle | "a" -> @1 | "b" end}.',
    'You {match 1 | 1 => -> @1 | "b" end}.',
    'HERO: Hi {cycle | -> @1 | "b" end}',
    'cycle\n    | -> @1\n    | "b"\n  end',
    'You {cycle | cycle | -> @1 | "b" end | "c" end}.',
    'choose\n    * Pick\n      You {cycle | -> @1 | "b" end}.\n  end',
    'choose\n    * Pick\n      cycle\n        | -> @1\n        | "b"\n      end\n  end',
  ])("a story alternator's arm offers the terminators too: %s", (line) => {
    expect(sorted(storyTargets(line)), "empty").toEqual(sorted(STORY_LINE));
    expect(sorted(storyTargets(withLetter(line))), "a letter typed").toEqual(sorted(STORY_LINE));
  });

  test.each([
    ["in a call inside a line", "You {count.visited(-> @1)}."],
    ["in a call inside a line, with no space", "You {count.visited(->@1)}."],
    ["in an unfinished call inside a line", "You {count.visited(-> @1}."],
    ["alone in braces", "You {-> @1}."],
    ["in a marked statement", "& save(-> @1)"],
    ["in a condition", "if count.visited(-> @1) then\n  end"],
    ["in a condition, before a comparison", "if count.visited(-> @1) > 2 then\n  end"],
    ["before another argument", "& save(-> @1, 2)"],
    ["after another argument", "& save(2, -> @1)"],
    ["in a table", "& save({ -> @1 })"],
    ["at the end of a local's line", "local a = -> @1"],
    ["before a comment", "local a = -> @1 -- note"],
    ["in a ternary", "You {if gold == 5 then -> @1 else 2}."],
    ["in a divert's arguments", "-> go(-> @1)"],
    ["after another argument of a divert", "-> go(2, -> @1)"],
    ["in a call in a divert's arguments", "-> go(save(-> @1))"],
    ["in a tunnel's arguments", "->-> go(-> @1)"],
    ["in a thread's arguments", "<- go(-> @1)"],
    ["in the arguments of a choice's divert after a glued set", "choose\n    * Pick .. cycle | a | b .. -> go(-> @1)\n  end"],
    ["in the arguments of a choice's divert", "choose\n    * Pick -> go(-> @1)\n  end"],
    ["in the arguments of an arm's divert", 'cycle\n    | -> go(-> @1)\n    | "b"\n  end'],
    ["in a loop's condition", "while count.visited(-> @1) do\n  end"],
    ["in the arm of an alternator that is an argument", "& save(cycle | -> @1 | 2 end)"],
    ["in the arm of an alternator that is an argument in a line", "You {save(cycle | -> @1 | 2 end)}."],
    ["in the arm of an alternator that is an argument in an arm", 'You {cycle | save(cycle | -> @1 | 2 end) | "b" end}.'],
    ["in a call in an alternator's arm", 'You {cycle | count.visited(-> @1) | "b" end}.'],
    ["in a call in a choice's text", "choose\n    * Pick {count.visited(-> @1)}\n  end"],
    ["in the arm of an argument in a choice's text", "choose\n    * Pick {save(cycle | -> @1 | 2 end)}\n  end"],
    ["in a call in an arm in a choice's text", 'choose\n    * Pick {cycle | count.visited(-> @1) | "b" end}\n  end'],
    ["after an `or` and a `not` in a choice's text", "choose\n    * Pick {gold or not -> @1}\n  end"],
    ["after a `not` in story text in a choice's text", "choose\n    * Pick {@`a {not -> @1}`}\n  end"],
    ["in a call in story text in a choice's text", "choose\n    * Pick {@`a {count.visited(-> @1)}`}\n  end"],
    ["in story text on a line", "You {@`a {-> @1}`}."],
    ["after a `not` in a choice's text", "choose\n    * Pick {not -> @1}\n  end"],
    ["after a comparison in a choice's text", "choose\n    * Pick {gold == -> @1}\n  end"],
    ["in a comparison's first value in a choice's text", "choose\n    * Pick {-> @1 == gold}\n  end"],
    ["before a comparison in an arm in a choice's text", 'choose\n    * Pick {cycle | -> @1 == gold | "b" end}\n  end'],
    ["in the value a choice's `match` compares", 'choose\n    * Pick {match -> @1 | 1 => "a" | other => "b" end}\n  end'],
    ["in the arm of an alternator that is a value", "& local a = cycle | -> @1 | 2 end"],
    ["in the arm of an alternator in a string", '& local a = "x {cycle | -> @1 | 2 end}"'],
  ])("%s", (_, line) => {
    expect(sorted(storyTargets(line)), "empty").toEqual(TARGETS);
    expect(sorted(storyTargets(withLetter(line))), "a letter typed").toEqual(TARGETS);
  });

  test.each([
    ["in an arm in a choice's text", 'choose\n    * Pick {cycle | -> @1 | "b" end}\n  end'],
    ["in an arm that is a choice's whole text", 'choose\n    + {cycle | -> @1 | "b" end}\n  end'],
    ["in a later arm in a choice's text", 'choose\n    * Pick {cycle | "b" | -> @1 end}\n  end'],
    ["after an arm's text in a choice's text", 'choose\n    * Pick {cycle | "a" -> @1 | "b" end}\n  end'],
    ["in an arm in a choice's bracketed text", 'choose\n    * [Pick {cycle | -> @1 | "b" end}]\n  end'],
    ["in an arm in a choice's text after the brackets", 'choose\n    * [Pick] more {cycle | -> @1 | "b" end}\n  end'],
    ["in an arm in a choice's bold text", 'choose\n    * Pick *b {cycle | -> @1 | "b" end}*\n  end'],
    ["in a match arm in a choice's text", 'choose\n    * Pick {match 1 | 1 => -> @1 | "b" end}\n  end'],
    ["in an arm of an arm in a choice's text", 'choose\n    * Pick {cycle | cycle | -> @1 | "b" end | "c" end}\n  end'],
    ["alone in braces in a choice's text", "choose\n    * Pick {-> @1}\n  end"],
    ["in brackets in a choice's text", "choose\n    * Pick {(-> @1)}\n  end"],
    ["in an arm in brackets in a choice's text", 'choose\n    * Pick {(cycle | -> @1 | "b" end)}\n  end'],
    ["in an `if` value in a choice's text", "choose\n    * Pick {if gold == 5 then -> @1 else 2}\n  end"],
    ["in an `else` value in a choice's text", "choose\n    * Pick {if gold == 5 then 2 else -> @1}\n  end"],
    ["in an arm in a string in a choice's text", 'choose\n    * Pick {"x {cycle | -> @1 | 2 end}"}\n  end'],
    ["in braces in a glued arm in a choice's text", "choose\n    * Pick .. cycle | {-> @1} | b ..\n  end"],
    ["after a comparison and an `and` in a choice's text", 'choose\n    * Pick {gold == 5 and -> @1 or "b"}\n  end'],
    ["after a `not` and an `or` in a choice's text", "choose\n    * Pick {not gold or -> @1}\n  end"],
    ["in bold text of a glued arm in a choice's text", "choose\n    * Pick .. cycle | *a {-> @1}* | b ..\n  end"],
    ["in story text in a choice's text", "choose\n    * Pick {@`a {-> @1}`}\n  end"],
    ["in bold story text in a choice's text", "choose\n    * Pick {@`a *b {-> @1}*`}\n  end"],
    ["in an arm in story text in a choice's text", 'choose\n    * Pick {@`a {cycle | -> @1 | "b" end}`}\n  end'],
    ["after an `or` in story text in a choice's text", "choose\n    * Pick {@`a {nil or -> @1}`}\n  end"],
    ["before a cast in a choice's text", "choose\n    * Pick {-> @1 :: any}\n  end"],
    ["before a cast in story text in a choice's text", "choose\n    * Pick {@`a {-> @1 :: any}`}\n  end"],
    ["in a backtick string in a choice's text", "choose\n    * Pick {`a {-> @1}`}\n  end"],
    ["in a glued arm in a choice's text", "choose\n    * Pick .. cycle | -> @1 | b ..\n  end"],
    ["in the last glued arm in a choice's text", "choose\n    * Pick .. cycle | b | -> @1 ..\n  end"],
    ["after an `or` in a choice's text", "choose\n    * Pick {gold or -> @1}\n  end"],
    ["after an `and` in an arm in a choice's text", 'choose\n    * Pick {cycle | gold and -> @1 | "b" end}\n  end'],
  ])("where the compiler refuses a divert, nothing is offered (I-4204): %s", (_, line) => {
    expect(storyTargets(line), "empty").toEqual([]);
    expect(storyTargets(withLetter(line)), "a letter typed").toEqual([]);
  });

  test.each([
    ["in a call", "local a = count.visited(-> @1)"],
    ["in a call, with no space", "local a = count.visited(->@1)"],
    ["at a line's end", "local a = -> @1"],
    ["returned", "return -> @1"],
    ["in an alternator's arm", "cycle | -> @1 | 2 end"],
    ["in an assigned alternator's arm", "local a = cycle | -> @1 | 2 end"],
  ])("inside a function, %s", (_, line) => {
    const top = withoutTerminators(labelsAt(`${STORY}-> @1\n`));
    const inside = (typed: string) => sorted(labelsAt(`${STORY}function f()\n  ${typed}\nend\n`));
    expect(inside(line), "empty").toEqual(top);
    expect(inside(withLetter(line)), "a letter typed").toEqual(top);
  });

  test("the name typed after the mark keeps its offers, and the inserted text follows the space", () => {
    expect(storyTargets("You {count.visited(-> g@1)}.")).toEqual(expect.arrayContaining(["go", "start"]));
    const inserts = (line: string) =>
      complete(`${STORY}\nscene last\n  ${line}\nend\n`).items.find((item) => item.label === "go")?.insertText;
    expect(inserts("You {count.visited(-> @1)}.")).toBe("go");
    expect(inserts("You {count.visited(->@1)}.")).toBe(" go");
  });

  test("the name typed after the mark in a marked statement offers the targets", () => {
    expect(storyTargets("& save(-> g@1)")).toEqual(expect.arrayContaining(["go", "start"]));
  });

  test("a subtraction and a comparison keep offering values", () => {
    expect(storyTargets("You {gold - @1}.")).toContain("gold");
    expect(storyTargets("You {gold > @1}.")).toContain("gold");
    expect(storyTargets("You {gold - @1}.")).not.toContain("DONE");
  });
});

describe("a text command's value is text, so nothing is offered in it (I-4005)", () => {
  test.each([
    "Hello <wait=@1>.",
    "Hello <wait=g@1>.",
    "Hello <wait=gold@1>.",
    "Hello <wait=gold @1>.",
    "Hello <wait=gold a@1>.",
    "Hello <wait= g@1>.",
    "Hello <wait=1, g@1>.",
    "Hello <wait=(g@1)>.",
    "Hello <wait=gold.@1>.",
    "Hello <wait=math.@1>.",
    "Hello <wait=-> @1>.",
    "Hello <speed=g@1>.",
    "HERO: Hello <wait=g@1>.",
    "choose\n    * Pick <wait=g@1>\n  end",
    "choose\n    * Pick <wait=gold @1>\n  end",
  ])("%s", (line) => {
    expect(storyTargets(line)).toEqual([]);
  });

  test("code in braces on the same line keeps its names", () => {
    expect(storyTargets("Hello <wait=1> {g@1}.")).toContain("gold");
  });
});

describe("a layout event's handler name offers the functions and scenes the compiler accepts (I-4006)", () => {
  const layout = (line: string) => labelsAt(`${STORY}\nlayout hud {\n  ${line}\n}\n`);

  test.each([
    'button "a" @click=@1',
    'button "a" @click= @1',
    'button "a" @click=s@1',
    'button "a" @click=save@1',
    'button "a" @click=@1 #color=red',
    'button "a" @click=s@1 #color=red',
    'button @click=@1 "a"',
    'button @click=s@1 "a"',
    'button "a" @click=@1 { text "b" }',
    'button "a" @change=save @click=@1',
    'button "a"\n    @click=@1',
  ])("%s", (line) => {
    const labels = layout(line);
    expect(labels, line).toEqual(expect.arrayContaining(["save", "start", "go"]));
    for (const wrong of ["gold", "hud", "middle", "outside", "math", "print", "true", "DONE", "END"]) expect(labels, line).not.toContain(wrong);
  });

  test("a chosen name replaces the whole name under the cursor, and nothing after it", () => {
    const [before, after] = ['  button "a" @click=', " #color=red"];
    const { items } = complete(`${STORY}\nlayout hud {\n${before}sa@1ve${after}\n}\n`);
    const edit = items.find((item) => item.label === "go")?.textEdit;
    const line = STORY.split("\n").length + 1;
    expect(edit).toEqual({
      newText: "go",
      range: { start: { line, character: before.length }, end: { line, character: before.length + 4 } },
    });
  });

  test("a component's element offers them too", () => {
    const labels = labelsAt(`${STORY}\nreplace component card() {\n  button "a" @click=@1\n}\n`);
    expect(labels).toEqual(expect.arrayContaining(["save", "start", "go"]));
    expect(labels).not.toContain("gold");
  });

  test("code in a handler's braces and a handler call's arguments keep every name", () => {
    expect(layout('button "a" @click={ @1 }')).toContain("gold");
    expect(layout('button "a" @click=save(@1)')).toContain("gold");
  });

  test("an attribute's own name and a prop's value offer no handler", () => {
    expect(layout('button "a" @cl@1')).not.toContain("save");
    expect(layout('button "a" #color=@1')).not.toContain("save");
  });
});

describe("a layout condition with no left operand is still a condition (I-4007)", () => {
  const layout = (lines: string) => sorted(labelsAt(`${STORY}\nlayout hud {\n  ${lines}\n}\n`));
  const IF = layout('if @1 then\n    text "a"\n  end');

  test("an empty `if` offers names", () => {
    expect(IF).toEqual(expect.arrayContaining(["gold", "not", "true"]));
  });

  test.each([
    'if @1 == 5 then\n    text "a"\n  end',
    'if @1== 5 then\n    text "a"\n  end',
    'if gold then\n    text "a"\n  elseif @1 == 5 then\n    text "b"\n  end',
    'match @1 == 5 do\n    case true\n      text "a"\n  end',
    "if @1 == 5",
    "if @1== 5",
    "if gold then\n  elseif @1 == 5",
    "match @1 == 5",
  ])("%s", (lines) => {
    expect(layout(lines)).toEqual(IF);
  });
});

const messagesOf = (source: string) => Object.values(compileProject(source).diagnostics ?? {}).flat().map(reportText);

describe("the compiler reads the four places as completion does (I-4008)", () => {
  test("a mark with no target is an error at the mark", { timeout: 120_000 }, () => {
    for (const line of ["local a = ->", "local a = f(->)", "local a = f(-> , 2)"]) {
      expect(messagesOf(`function f(...)\n  ${line}\n  return a\nend\nscene start\n  Hi.\nend\n`), line).toContain(
        "Expected identifier when parsing expression, got '->'",
      );
    }
  });

  test("a terminator is refused as a value and in a choice's text, and accepted in a story alternator's arm", { timeout: 240_000 }, () => {
    const refusals = (body: string) =>
      messagesOf(`${STORY}\n${body}\n`).filter((message) => message.includes("as variable divert targets") || isCoded(message, "divert-in-choice-text"));
    const story = (line: string) => `scene last\n  ${line}\nend`;
    const code = (line: string) => `function f()\n  ${line}\nend`;
    for (const body of [
      story("You {-> END}."),
      story("& local a = cycle | -> END | 2 end"),
      story('& local a = "x {cycle | -> END | 2 end}"'),
      story('choose\n    * Pick {cycle | -> END | "b" end}\n  end'),
      story('choose\n    * [Pick {cycle | -> END | "b" end}]\n  end'),
      story('choose\n    * [Pick] more {cycle | -> END | "b" end}\n  end'),
      code("return -> END"),
      code("cycle | -> END | 2 end"),
    ]) {
      expect(refusals(body).length, body).toBeGreaterThan(0);
    }
    for (const body of [
      story('You {cycle | -> END | "b" end}.'),
      story('You {match 1 | 1 => -> END | "b" end}.'),
      story('cycle\n    | -> END\n    | "b"\n  end'),
      story('choose\n    * Pick\n      You {cycle | -> END | "b" end}.\n  end'),
    ]) {
      expect(refusals(body), body).toEqual([]);
    }
  });

  test("a handler that names a branch is refused, one that names a function or a scene is not", { timeout: 120_000 }, () => {
    const refusals = (name: string) =>
      messagesOf(`${STORY}\nlayout hud {\n  button "a" @click=${name}\n}\n`).filter((message) =>
        message.includes("missing-handler"),
      );
    expect(refusals("save")).toEqual([]);
    expect(refusals("go")).toEqual([]);
    expect(refusals("middle")).toHaveLength(1);
    expect(refusals("outside")).toHaveLength(1);
  });

  test("a layout condition with no left operand leaves the layout closed", { timeout: 120_000 }, () => {
    for (const head of [
      "if == 5 then",
      "if gold then\n  elseif == 5 then",
      "match == 5 do\n    case true",
      "if == 5",
      "if gold then\n  elseif == 5",
      "match == 5\n    case true",
    ]) {
      const messages = messagesOf(`${STORY}\nlayout hud {\n  ${head}\n    text "a"\n  end\n}\n`);
      expect(
        messages.filter((message) => isCoded(message, "top-level-statement", "unread-layout-line") || /^unclosed-|missing its closing|<eof>/.test(message)),
        head,
      ).toEqual([]);
    }
  });

  test("a layout line that assigns to a name is still refused as one, keyword or not", { timeout: 120_000 }, () => {
    for (const line of ["if = 5", "iffy = 5", "iffy == 5", "matches == 5"]) {
      const messages = messagesOf(`${STORY}\nlayout hud {\n  ${line}\n}\n`);
      expect(messages.some((message) => isCoded(message, "unread-layout-line")), line).toBe(true);
    }
  });
});
