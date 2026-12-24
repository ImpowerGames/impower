import { describe, expect, test } from "vitest";
import { compileProject, complete, labelsAt } from "./completionHarness";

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
`;

const sorted = (labels: string[]) => [...labels].sort();

const storyTargets = (body: string) => labelsAt(`${STORY}\nscene last\n  ${body}\nend\n`);

describe("an empty `->` in Luau code offers what it offers on a story line (I-4004)", () => {
  const TARGETS = storyTargets("-> @1");

  test("a story line offers the scenes and the terminators", () => {
    expect(TARGETS).toEqual(expect.arrayContaining(["DONE", "END", "start", "go", "last"]));
    expect(TARGETS).not.toContain("gold");
    expect(TARGETS).not.toContain("save");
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
    ["in an alternator's arm", 'You {cycle | -> @1 | "b" end}.'],
  ])("%s", (_, line) => {
    expect(sorted(storyTargets(line))).toEqual(sorted(TARGETS));
  });

  test.each([
    ["in a call", "local a = count.visited(-> @1)"],
    ["in a call, with no space", "local a = count.visited(->@1)"],
    ["at a line's end", "local a = -> @1"],
    ["returned", "return -> @1"],
  ])("inside a function, %s", (_, line) => {
    const top = labelsAt(`${STORY}-> @1\n`);
    expect(sorted(labelsAt(`${STORY}function f()\n  ${line}\nend\n`))).toEqual(sorted(top));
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
    for (const wrong of ["gold", "hud", "middle", "math", "print", "true", "DONE", "END"]) expect(labels, line).not.toContain(wrong);
  });

  test("a component's element offers them too", () => {
    const labels = labelsAt(`${STORY}\ncomponent card() {\n  button "a" @click=@1\n}\n`);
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
  ])("%s", (lines) => {
    expect(layout(lines)).toEqual(IF);
  });
});

const messagesOf = (source: string) =>
  Object.values(
    (compileProject(source) as { diagnostics?: Record<string, { message: string | { value: string } }[]> }).diagnostics ?? {},
  )
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));

describe("the compiler reads the four places as completion does (I-4008)", () => {
  test("a mark with no target is an error at the mark", { timeout: 120_000 }, () => {
    for (const line of ["local a = ->", "local a = f(->)", "local a = f(-> , 2)"]) {
      expect(messagesOf(`function f(...)\n  ${line}\n  return a\nend\nscene start\n  Hi.\nend\n`), line).toContain(
        "Expected identifier when parsing expression, got '->'",
      );
    }
  });

  test("a handler that names a branch is refused, one that names a function or a scene is not", { timeout: 120_000 }, () => {
    const refusals = (name: string) =>
      messagesOf(`${STORY}\nlayout hud {\n  button "a" @click=${name}\n}\n`).filter((message) =>
        message.includes("for this handler"),
      );
    expect(refusals("save")).toEqual([]);
    expect(refusals("go")).toEqual([]);
    expect(refusals("middle")).toHaveLength(1);
  });

  test("a layout condition with no left operand leaves the layout closed", { timeout: 120_000 }, () => {
    for (const head of ["if == 5 then", "if gold then\n  elseif == 5 then", "match == 5 do\n    case true"]) {
      const messages = messagesOf(`${STORY}\nlayout hud {\n  ${head}\n    text "a"\n  end\n}\n`);
      expect(
        messages.filter((message) => /missing its closing|statement must be inside|<eof>|control block:/.test(message)),
        head,
      ).toEqual([]);
    }
  });

  test("a layout line that assigns to a name is still refused as one, keyword or not", { timeout: 120_000 }, () => {
    for (const line of ["if = 5", "iffy = 5", "iffy == 5", "matches == 5"]) {
      const messages = messagesOf(`${STORY}\nlayout hud {\n  ${line}\n}\n`);
      expect(messages.some((message) => message.includes("control block:")), line).toBe(true);
    }
  });
});
