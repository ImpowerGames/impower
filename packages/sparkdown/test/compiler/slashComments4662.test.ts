import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { markTags, tagMarks } from "../../src/display/shorthandTags";
import { plainText } from "../../src/display/storyParts";
import { testCompiler, testStory } from "../engineUnderTest";
import { reportText } from "../reportText";

const MAIN = "file:///project/main.sd";
const MODULE = "file:///project/helper.sdm";

function compile(text: string, uri = MAIN, others: Record<string, string> = {}) {
  const compiler = testCompiler();
  const files = Object.entries({ ...others, [uri]: text }).map(([file, source]) => {
    const [, name, ext] = /([^/]+)\.(\w+)$/.exec(file)!;
    return { uri: file, type: "script", name, ext, version: 1, languageId: "sparkdown", text: source };
  });
  compiler.configure({ files } as never);
  const { program } = compiler.compile({ textDocument: { uri } });
  const diagnostics = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => `${d.range.start.line + 1}:${d.range.start.character} ${reportText(d)}`);
  return { program, diagnostics };
}

function play(text: string, others?: Record<string, string>) {
  const { program, diagnostics } = compile(text, MAIN, others);
  expect(diagnostics).toEqual([]);
  const story = testStory(program.chunks!);
  const shown: string[] = [];
  const tags: string[] = [];
  while (story.canContinue) {
    const line = (story.Continue() ?? "").replace(/\n$/, "");
    if (line.trim() !== "") shown.push(line);
    tags.push(...(story.currentTags ?? []));
  }
  return { shown, tags, choices: story.currentChoices.map((choice) => choice.text), program };
}

const scene = (...lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const valueOf = (...body: string[]) =>
  play(["function value(n)", ...body.map((line) => `  ${line}`), "end", "", scene("{value(9)}")].join("\n")).shown;

const EVERY_PLACE = `---
title: The Fare // jotting
/* jotting
   jotting */
author: Ann /* jotting */ Lee
---

// jotting
store coins = 9 // jotting
store fare /* jotting */ = 2

define character.RAFFLES { // jotting
  name = "Raffles" // jotting
  /* jotting
     jotting */
}

function half(whole) // jotting
  /* jotting
     jotting */
  local a = whole /* jotting */ \\ 2//jotting
  return a // jotting
end

define style.hud {
  color = "red" // jotting
  /* jotting */
}

layout hud { /* jotting */
  // jotting
  text "Coins: {coins /* jotting */}" // jotting
  row /* jotting
    jotting */ #color=red {
    text "Fare" /* jotting */
  }
}

component fare_badge(n) { // jotting
  /* jotting */
  text "{n}" // jotting
}

run helper

scene start // jotting
  The stairs creak. // jotting
  The rail creaks.//jotting
  The door /* jotting */ is locked. # creak // jotting
  & coins \\= 2 // jotting
  & coins = coins /* jotting */ + 1
  if coins \\ 2 > 1 then // jotting
    You have {half(coins) /* jotting */} tickets.
  end//jotting
  RAFFLES: /* jotting */ Mind your head. // jotting
  /* jotting
  jotting */
  -> next // jotting
end

scene next /* jotting */
  The end.
  done /* jotting */
end
`;

const HELPER = `// jotting
local fare = 3 // jotting
/* jotting
   jotting */
local price = fare /* jotting */ \\ 2
assert(price == 1)//jotting
`;

test("both comment forms are read in every place, and none reaches the player", () => {
  const { shown, tags, program } = play(EVERY_PLACE, { [MODULE]: HELPER });
  expect(shown).toEqual(["The stairs creak.", "The rail creaks.", "The door is locked.", "You have 2 tickets.", "Mind your head.", "The end."]);
  expect(tags).toEqual(["creak"]);
  expect(program.frontMatter).toEqual({ title: ["The Fare"], author: ["Ann Lee"] });
  expect(JSON.stringify([program.context, program.sparkle, program.styles]).replaceAll("{coins /* jotting */}", "{coins}")).not.toContain("jotting");
});

describe("`//` is no division", () => {
  test.each([
    ["local half = n // 2", "9"],
    ["local half = n//2", "9"],
    ["local half = n \\ 2", "4"],
  ])("`%s` gives %s", (line, value) => {
    expect(valueOf(line, "return half")).toEqual([value]);
  });

  test("`//=` leaves a line that assigns nothing", () => {
    const { diagnostics } = compile(`function value(n)\n  n //= 2\n  return n\nend\n${scene("{value(9)}")}`);
    expect(diagnostics).toEqual(["2:2 Incomplete statement: expected assignment or a function call"]);
  });

  test("`f(a // b)` reports Luau's own error and nothing about the comment", () => {
    const { diagnostics } = compile(`function value(a, b)\n  return tostring(a // b)\nend\n${scene("{value(9, 2)}")}`);
    expect(diagnostics).toContain("3:0 Expected ')' (to close '(' at line 2), got 'end'");
    expect(diagnostics.join("\n")).not.toMatch(/comment|\/\//);
  });

  test("`gold//2` ends the value of `until`, `match` and `plural` at `gold`", () => {
    const text = `store gold = 2\n${scene(
      "repeat", "  Once.", "until gold//2",
      "match gold//2", "  | 2 => Two.", "  | other => Another.", "end",
      "plural gold // 2", "  | one => One coin.", "  | other => Some coins.", "end",
    )}`;
    expect(play(text).shown).toEqual(["Once.", "Two.", "Some coins."]);
  });
});

describe("two slashes in story text", () => {
  test.each([
    ["Visit http://example.com today.", "Visit http:"],
    ["Visit `http://example.com` today.", "Visit http://example.com today."],
    ["Visit http:\\//example.com today.", "Visit http://example.com today."],
    ["Left \\/* and right.", "Left /* and right."],
  ])("`%s` shows `%s`", (line, shown) => {
    expect(play(scene(line)).shown).toEqual([shown]);
  });

  test("`//word//` and `///word///` are comments, and `/word/` is italics", () => {
    expect(play(scene("One //word//", "Two ///word///", "//word//", "Three /word/")).shown).toEqual(["One", "Two", "Three word"]);
  });

  test("a tag of italics is written back as a mark only at strength 1", () => {
    expect(tagMarks("i=1")).toEqual({ tag: "i", marks: "/" });
    expect(tagMarks("i=2")).toBeUndefined();
    expect(markTags("//")).toBeUndefined();
    expect(tagMarks("b=2")).toEqual({ tag: "b", marks: "**" });
  });

  test("a `//` takes the closing brace of a value with it, and a `/* } */` does not", () => {
    expect(compile(`store coins = 2\n${scene("You have {coins // note}.")}`).diagnostics).not.toEqual([]);
    expect(play(`store coins = 2\n${scene("You have {coins /* } */}.")}`).shown).toEqual(["You have 2."]);
  });

  test("options leave their comments out", () => {
    expect(play(scene("choose", "  * One//note", "    A.", "  * Two /* note */ doors // note", "    B.", "end")).choices).toEqual(["One", "Two doors"]);
  });
});

describe("a comment in an alternator's arm", () => {
  test.each([
    ["A .. queue | red /* note */ one | blue .. door.", "A red one door."],
    ["A .. queue | red /* a | b .. c end */ one | blue .. door.", "A red one door."],
    ["A .. queue |red/* note */|blue .. door.", "A red door."],
    ["A .. queue | red | blue .. door. // note | green", "A red door."],
  ])("`%s` shows `%s`", (line, shown) => {
    expect(play(scene(line)).shown).toEqual([shown]);
  });

  test("a `/* */` in an option's arm holds its bars and its glue", () => {
    expect(play(scene("choose", "  * Take .. cycle |a /* x | y .. z */ cup|b .. now", "    Took.", "end")).choices).toEqual(["Take a cup now"]);
  });

  test("arms on lines of their own", () => {
    expect(play(scene("queue", "  | One. // note | x", "  | Two. /* note | y */", "end")).shown).toEqual(["One."]);
  });

  test.each([
    ["a story line", ["A .. queue | red // note | blue .. door.", "Next."]],
    ["a story line's tag", ["A .. queue | red # lamp // note | blue .. door.", "Next."]],
    ["a divert", ["queue | -> start // note | b end", "Next."]],
    ["text on the alternator's own line", ["queue | a // note | b end", "Next."]],
  ])("a `//` takes the other arms and the close with it, which is reported: %s", (_place, lines) => {
    expect(compile(scene(...lines)).diagnostics).toHaveLength(1);
    expect(compile(scene(...lines)).diagnostics).toEqual(compile(scene(lines[0]!.slice(0, lines[0]!.indexOf(" //")), ...lines.slice(1))).diagnostics);
  });

  test("a `//` in an option's arm leaves the option its first arm, and the lines after it are read", () => {
    const { shown, choices } = play(scene("Before.", "choose", "  * Take .. cycle |a // x|b .. now", "    Took.", "  * Other", "    Left.", "end"));
    expect({ shown, choices }).toEqual({ shown: ["Before."], choices: ["Take a", "Other"] });
  });
});

describe("a comment inside or beside an arm's styled text", () => {
  test.each([
    ["A .. queue | *red /* note */ one* | blue .. door.", "A red one door."],
    ["A .. queue | _red *two /* a | b */ one*_ | blue .. door.", "A red two one door."],
    ["A .. queue | red | blue ../* note */ door.", "A red door."],
    ["A .. queue | red | blue ..//note", "A red"],
  ])("`%s` shows `%s`", (line, shown) => {
    expect(play(scene(line)).shown).toEqual([shown]);
  });

  test("a block alternator's arm leaves the comment out", () => {
    expect(play(scene("queue", "  | *Red /* note */ one*. // note", "  | Blue.", "end")).shown).toEqual(["Red one."]);
  });

  test.each(["red `a // b`", "red # lamp `a // b`", "red # lamp /* note */"])("an option's arm `%s` keeps the line after it", (arm) => {
    const { choices } = play(scene("choose", `  * Take .. queue | ${arm} | blue .. door. // note`, "    Gone.", "end"));
    expect(choices).toEqual([arm.includes("#") ? "Take red door." : "Take red a // b door."]);
  });

  test.each(["../* note */ now", ".. /* note */ now"])("an option's alternator ends at its `%s`", (close) => {
    expect(play(scene("choose", `  * Take .. cycle |a|b ${close}`, "    Gone.", "end")).choices).toEqual(["Take a now"]);
  });
});

describe("a comment under an option's mark or label", () => {
  test.each(["// note", "/* note */", "/* note\n      more */", "/* a */ // b"])("`%s` is no option text", (comment) => {
    const labelled = scene("choose", "  * label inn", `    ${comment}`, "    Stay.", "  * Leave.", "end");
    expect(play(labelled).choices).toEqual(["Stay.", "Leave."]);
  });

  test("text after a comment that closes on its line is the option's", () => {
    for (const comment of ["/* note */", "/* note\n      more */"]) {
      expect(play(scene("choose", "  * label inn", `    ${comment} Stay.`, "    Gone.", "end")).choices, comment).toEqual(["Stay."]);
    }
  });

  test.each(["Hello.", "-- note", "-> start"])("`%s` on the label's own line stays out of the option, with a comment before it or without", (surplus) => {
    const read = (gap: string) => {
      const { program, diagnostics } = compile(scene("choose", `  * label inn${gap}${surplus}`, "    Stay.", "end"));
      const story = testStory(program.chunks as never);
      while (story.canContinue) story.Continue();
      return { choices: story.currentChoices.map(({ text }) => text), codes: diagnostics.map((d) => d.split(" ")[1]) };
    };
    expect(read(" ").choices).toEqual(["Stay."]);
    expect(read(" /* note */ ")).toEqual(read(" "));
  });

  test.each(["", " /* note */"])("a comment left open after text on the label's line is reported, with `%s` before the text", (gap) => {
    const { diagnostics } = compile(scene("choose", `  * label inn${gap} Hello. /* open`, "    Stay.", "end"));
    expect(diagnostics).toContainEqual(expect.stringContaining("text-after-keyword"));
    expect(diagnostics).toContainEqual(expect.stringContaining("unclosed-block-comment"));
  });

  test.each([
    ["end", ["choose", "  *", "end@"]],
    ["then", ["choose", "  *", "then@", "  After.", "end"]],
    ["else", ["choose", "  if true then", "    *", "  else@", "    * B", "  end", "end"]],
  ])("`%s` with a comment closes an option with no text", (_word, lines) => {
    const reports = (comment: string) => compile(scene(...lines.map((line) => line.replace("@", comment)))).diagnostics;
    expect(reports("")).toHaveLength(1);
    for (const comment of [" // note", " /* note */", "/* note */", " /* note\n  more */"]) expect(reports(comment), comment).toEqual(reports(""));
  });
});

describe("a comment after a tag", () => {
  test.each([
    ["Hello. # pause // note", ["pause"]],
    ["Hello. # pause//note", ["pause"]],
    ["Hello. # pause /* note */", ["pause"]],
    ["Hello. # long /* note */ pause", ["long pause"]],
    ["Hello. # a # b // note", ["a", "b"]],
    ["Hello. # see http://example.com", ["see http:"]],
    ["Hello. # see http:\\//example.com // note", ["see http://example.com"]],
    ["Hello. # see `http://example.com` now", ["see `http://example.com` now"]],
    ["Hello. # see `http://example.com", ["see `http:"]],
    ["Hello. # see ``a`b // c`` // note", ["see ``a`b // c``"]],
    ["Hello. # see ```a``b // c``` // note", ["see ```a``b // c```"]],
    ["Hello. # see `a``b // c` // note", ["see `a``b // c`"]],
    ["Hello. # see ``a`b // c // note", ["see ``a`b"]],
    ["Hello. # {coins} http:\\//example.com", ["2 http://example.com"]],
    ["Hello. # a \\\\// note", ["a \\"]],
  ])("`%s` has the tags %j", (line, tags) => {
    const played = play(`store coins = 2\n${scene(line)}`);
    expect(played.tags).toEqual(tags);
    expect(played.shown).toEqual(["Hello."]);
  });

  test.each([
    ['Go # see {"http://example.com"}', "Go"],
    ['Go # see {"/*"} now // note', "Go"],
    ['Go [only # see {"http://example.com"}] gone', "Go only"],
    [`Go [only # see {"a // b" .. '/*'} now] gone`, "Go only"],
    ["Go # see {1 /* note */} now", "Go"],
    ["Go # see {[[http://example.com]]}", "Go"],
    ["Go # see {[=[a // ]] /* b]=]} // note", "Go"],
    ["Go [only # see {[[http://example.com]]}] gone", "Go only"],
    ["Go # see ``a`b // c`` // note", "Go"],
    [`Go # see { "a // b" .. tostring({ x = 1 }) } // note`, "Go"],
    [`Go [only # see { "a // b" .. tostring({ x = 1 }) }] gone`, "Go only"],
    [`Go # see { "a" .. { "b // c" }[1] } // note`, "Go"],
    ["Go [only # see { `a]b // c` }] gone", "Go only"],
    ["Go [only # see ``a`b // c``] gone", "Go only"],
  ])("an option's tag reads a value in braces whole: `%s`", (option, label) => {
    expect(play(scene("choose", `  * ${option}`, "    Gone.", "end")).choices).toEqual([label]);
  });

  test("a comment that runs on past a tag's line ends the tag", () => {
    expect(play(scene("Hello. # pause /* note", "note */", "Next.")).tags).toEqual(["pause"]);
  });

  test("an arm's tag ends at its comment", () => {
    expect(play(scene("queue", "  | Red. # lamp // note", "  | Blue.", "end")).tags).toEqual(["lamp"]);
    expect(play(scene("A .. queue | red # lamp /* note */ | blue .. door.")).tags).toEqual(["lamp"]);
    expect(play(scene("queue", "  | Red. # see ``a`b // c`` // note", "  | Blue.", "end")).tags).toEqual(["see ``a`b // c``"]);
    expect(play(scene("A .. queue | red # see ``a`b // c`` | blue .. door.")).tags).toEqual(["see ``a`b // c``"]);
  });
});

describe("the title page", () => {
  const PAGE = (title: string) => `---\ntitle: ${title}\n---\n${scene("Hi.")}`;
  const printed = (title: string) => {
    const { text, styled } = new ScreenplayParser().parse(PAGE(title)).find(({ tag }) => tag === "meta:title")!;
    return { text: text!.replace(/\n$/, ""), shown: plainText(styled!).replace(/\n$/, "") };
  };

  test.each([
    ["The Fare // working title", "The Fare", "The Fare"],
    ["The Fare/* working title */", "The Fare", "The Fare"],
    ["See http://example.com", "See http:", "See http:"],
    ["See `http://example.com`", "See `http://example.com`", "See `http://example.com`"],
    ["See http:\\//example.com", "See http://example.com", "See http:\\//example.com"],
    ["Left \\/* and \\*right\\*", "Left /* and \\*right\\*", "Left \\/* and \\*right\\*"],
    ["The Fare -- working title", "The Fare", "The Fare"],
  ])("`%s` is the title `%s`", (title, value, text) => {
    const { program, diagnostics } = compile(PAGE(title));
    expect(diagnostics).toEqual([]);
    expect(program.frontMatter).toEqual({ title: [value] });
    expect(printed(title).text).toBe(text);
  });

  test("a comment over several lines holds no field", () => {
    const { program } = compile(`---\ntitle: The Fare /* note\nauthor: Ann */\ndraft: 2\n---\n${scene("Hi.")}`);
    expect(program.frontMatter).toEqual({ title: ["The Fare"], draft: ["2"] });
  });

  test.each([
    ["The /* note\n  more */ Fare", ["The Fare"]],
    ["The/* note\n  more */ Fare /* note\n  more */ Again // note", ["The Fare Again"]],
    ["The Fare\n  /* note\n  more */ Subtitle", ["The Fare", "Subtitle"]],
    ["/* note\n  more */ The Fare\n  Subtitle", ["The Fare", "Subtitle"]],
    ["The /* note\n  more */Fare", ["TheFare"]],
    ["The Fare /* note\n  more */\n  Subtitle", ["The Fare", "Subtitle"]],
    ["The Fare /* note\n  more */\n  /* note */ Subtitle", ["The Fare", "Subtitle"]],
    ["The Fare /* note\n  more */\n\n  // note\n  /* note\n  more */ Subtitle", ["The Fare", "Subtitle"]],
    ["The Fare\n  /* note */ Subtitle", ["The Fare", "Subtitle"]],
    ["The Fare\n// note\n/* note */\n  Subtitle", ["The Fare", "Subtitle"]],
    ["// note\n  The Fare\n  Subtitle", ["The Fare", "Subtitle"]],
    ["The Fare /* note\n  more */", ["The Fare"]],
    ["The Fare /* note\n  more */ // note", ["The Fare"]],
  ])("a value goes on where a comment over lines closes: %j", (title, lines) => {
    const { program, diagnostics } = compile(PAGE(title));
    expect(diagnostics).toEqual([]);
    expect(program.frontMatter).toEqual({ title: lines });
    expect(printed(title)).toEqual({ text: lines.join("\n"), shown: lines.join("\n") });
  });

  test("a type-checking mode goes on where a comment over lines closes", () => {
    for (const value of ["/* note\n  more */ strict", "strict /* note\n  more */", "str/* note\n  more */ict", "strict\n  extra", "strict\n  /* note */ extra", "strict\n  /* note\n  more */ extra", "\n  strict\n  /* note\n  more */ extra"]) {
      expect(compile(`---\ntypecheck: ${value}\n---\n${scene("Hi.")}`).diagnostics, value).toEqual([]);
    }
  });

  test.each(["/* note */ Bad", "/* note {x} */ Bad", "/* note\n  more */ Bad"])("text after `%s` at the start of a line belongs to no field", (line) => {
    const { program, diagnostics } = compile(PAGE(`The Fare\n${line}`));
    expect(diagnostics).toEqual([expect.stringContaining('unread-front-matter-line {"line":"Bad"}')]);
    expect(program.frontMatter).toEqual({ title: ["The Fare"] });
    expect(printed(`The Fare\n${line}`)).toEqual({ text: "The Fare", shown: "The Fare" });
  });

  test.each(["/* open", "--[[ open", "// note", "/* note */"])("a line no field reads, with `%s`, leaves the line below to the field", (comment) => {
    const title = `The Fare\n{bad} ${comment}\n  Subtitle`;
    const { program, diagnostics } = compile(PAGE(title));
    expect(diagnostics.filter((d) => d.includes("unread-front-matter-line"))).toEqual(['3:0 unread-front-matter-line {"line":"{bad}"}']);
    expect(program.frontMatter).toEqual({ title: ["The Fare", "Subtitle"] });
    expect(printed(title)).toEqual({ text: "The Fare\nSubtitle", shown: "The Fare\nSubtitle" });
  });

  test("a type-checking mode may have a comment beside it", () => {
    for (const value of ["strict // note", "strict /* note */", "/* note */ strict", "/* note */ strict /* note */ // note"]) {
      expect(compile(`---\ntypecheck: ${value}\n---\n${scene("Hi.")}`).diagnostics, value).toEqual([]);
    }
  });
});

describe("a closed comment inside a line of the title page", () => {
  const messages = (line: string) => compile(`---\n${line}\n---\n${scene("Hi.")}`).diagnostics;

  test("is no part of the type-checking mode", () => {
    for (const mode of ["str/* note */ict", "str /* note */ict"]) {
      expect(messages(`typecheck: ${mode}`), mode).toEqual([]);
      expect(compile(`---\ntitle: ${mode}\n---\n${scene("Hi.")}`).program.frontMatter, mode).toEqual({ title: ["strict"] });
    }
    const [message, ...rest] = messages("typecheck: strict /* note */ extra");
    expect(rest).toEqual([]);
    expect(message).toContain("2:11 unknown-typecheck-mode");
    expect(message).toContain("strict extra");
  });

  test("is no part of the line a message shows", () => {
    for (const [line, column] of [['title = /* note */ "The Fare"', 0], ['/* note */ title = "The Fare" // note', 11]] as const) {
      const parts = JSON.stringify({ keyword: "title", line: 'title = "The Fare"', value: "The Fare" });
      expect(messages(line), line).toEqual([`2:${column} equals-in-front-matter-field ${parts}`]);
    }
  });
});

describe("a layout attribute's value", () => {
  const sourceOf = (line: string) => {
    const { program } = play(`layout hud {\n  ${line}\n}\n${scene("Hi.")}`);
    return (program as any).sparkle.layouts.hud.children[0].props.src?.value;
  };

  test.each([
    ["image #src=https://example.com/a.png", "https:"],
    ['image #src="https://example.com/a.png"', "https://example.com/a.png"],
    ["image #src=art/a.png // note", "art/a.png"],
    ["image #src=art/a.png/* note */", "art/a.png"],
  ])("`%s` holds `%s`", (line, value) => {
    expect(sourceOf(line)).toBe(value);
  });

  const rowOf = (...head: string[]) => {
    const { program } = play(`store n = 4\nlayout hud {\n${head.map((line) => `  ${line}\n`).join("")}    text "Hi"\n  }\n}\n${scene("Hi.")}`);
    return (program as any).sparkle.layouts.hud.children[0];
  };

  test.each([
    "row #width=calc(1px)//note",
    "row #width=calc(1px)/* note */ {",
    "row #width=calc(1px) /* note */ {",
  ])("a value in parentheses ends at the comment in `%s`", (line) => {
    const row = line.endsWith("{") ? rowOf(line) : (play(`layout hud {\n  ${line}\n}\n${scene("Hi.")}`).program as any).sparkle.layouts.hud.children[0];
    expect(row.props.width.value).toBe("calc(1px)");
  });

  test.each([
    ["image #src=url(https://example.com/a.png)", "url(https:"],
    ["image #src=url('https://example.com/a.png')", "url('https://example.com/a.png')"],
    ["image #src=calc(1px // note", "calc(1px"],
    ["image #src=calc(1px /* note */", "calc(1px"],
    ["image #src=a(b(c // note", "a(b(c"],
    ["image #src=rgb(1,2,3//note)", "rgb(1,2,3"],
    ["image #src=hsla(1,2%,3%/*note*/", "hsla(1,2%,3%"],
    ["image #src=rgb(1,2,3/0.5)", "rgb(1,2,3/0.5)"],
  ])("the parentheses of `%s` hold `%s`", (line, value) => {
    expect(sourceOf(line)?.trim()).toBe(value);
  });

  test.each([
    ["on one line", ['row #gap={n} /* note */text "Hi"']],
    ["over two lines", ["row #gap={n} /* note", '*/text "Hi"']],
    ["over two lines, right after a handler in braces", ["row @click={ print(n) }/* note", '*/text "Hi"']],
  ])("an element begins right after a comment that closes %s", (_place, lines) => {
    const { program } = compile(`store n = 4\nlayout hud {\n${lines.map((line) => `  ${line}\n`).join("")}}\n${scene("Hi.")}`);
    expect((program as any).sparkle.layouts.hud.children).toHaveLength(2);
  });

  test("a `//` in a color comments out the rest of its line, and a `/*` is reported when it is open", () => {
    const rowWith = (line: string) => compile(`layout hud {\n  ${line}\n}\n${scene("Hi.")}`);
    const { program } = rowWith("row #color=rgb(255,0,0//note) #gap=8");
    expect(Object.keys((program as any).sparkle.layouts.hud.children[0].props)).toEqual(["color"]);
    expect(rowWith("row #color=rgb(255,0,0/*open").diagnostics).toContainEqual(expect.stringContaining("unclosed-block-comment"));
  });

  test("a prop's call is a call with a comment over lines right after it", () => {
    const valueWith = (gap: string) => {
      const { program } = play(`function twice()\n  return 2\nend\nlayout hud {\n  row #gap={{ twice }}${gap}/* note\n  */ #width=4 {\n    text "Hi"\n  }\n}\n${scene("Hi.")}`);
      const row = (program as any).sparkle.layouts.hud.children[0];
      expect(row.children).toHaveLength(1);
      expect(row.props.width).toMatchObject({ value: 4 });
      const { start: _start, end: _end, ...binding } = row.props.gap.binding;
      return JSON.stringify(binding, (key, value) => (/range|span|location|from|to$/i.test(key) ? undefined : value));
    };
    expect(valueWith("")).toBe(valueWith(" "));
  });

  test.each(["row { box {}}", 'row { text "a" }'])("nothing joins `%s` past a comment over lines", (row) => {
    for (const gap of ["", " "]) {
      const { diagnostics } = compile(`layout hud {\n  ${row}${gap}/* note\n  */ #color=red\n}\n${scene("Hi.")}`);
      expect(diagnostics, gap).toContainEqual(expect.stringContaining("invalid-syntax"));
    }
  });

  test.each(["//note", "/* note */ #gap=2"])("an event's handler ends at `%s`", (comment) => {
    const { program } = play(`store a = { b = nil }\nlayout hud {\n  row @click=a.b${comment}\n}\n${scene("Hi.")}`);
    expect((program as any).sparkle.layouts.hud.children[0].events[0].handler.binding.source).toBe("a.b");
  });

  test.each([
    ["a value in braces", ["row #gap={n} /* note", "  note */ {"]],
    ["a handler in braces", ["row @click={ print(n) } /* note", "  note */ {"]],
  ])("a comment over lines after %s leaves the element its children", (_place, head) => {
    expect(rowOf(...head).children).toHaveLength(1);
  });
});

describe("a comment in the target of an assignment", () => {
  const reassignments = (text: string) => {
    const found: string[] = [];
    createSparkdownParser(MODULE).parse(text).iterate({
      enter: ({ name, from, to }) => {
        if (name === "LuauReassignment") found.push(text.slice(from, to).trim());
      },
    });
    return found;
  };

  test.each(["t[1 /* ] */] = 2", "t[4 / 2 /* ] */] = 2", "value(1 /* ) */).a = 2", "t[value(1 /* ) */)] = 2", "t /* = */ [1] = 2"])("`%s` is one assignment in a function's body", (line) => {
    expect(reassignments(`function fill()\n  ${line}\nend\n`)).toEqual([line]);
    expect(reassignments(`function fill()\n  a = 1 ${line}\nend\n`)).toEqual(["a = 1", line]);
  });

  test("a `//` before a long bracket in a call's arguments opens no assignment", () => {
    expect(reassignments("function fill()\n  value(1 //[[ ) ]]).a = 2\nend\n")).toEqual([]);
  });

  test("a line of a scene assigns, and is not shown", () => {
    const script = `store t: any = { 0, 0, { a = 0 } }\nfunction at(n)\n  return t[n]\nend\n${scene("t[1 /* ] */] = 5", "t[4 / 2 /* ] */] = 6", "at(3 /* ) */).a = 7", "Now {t[1]} {t[2]} {t[3].a}.")}`;
    expect(play(script).shown).toEqual(["Now 5 6 7."]);
  });
});

describe("a comment sign that is text in code", () => {
  test.each([
    ['"a // b /* c"', "a // b /* c"],
    ["'a // b /* c'", "a // b /* c"],
    ["[[a // b /* c]]", "a // b /* c"],
    ["[=[a // ]] /* c]=]", "a // ]] /* c"],
    ["`a // {n /* note */} /* c`", "a // 9 /* c"],
  ])("`%s` is the string `%s`", (string, value) => {
    expect(valueOf(`local s = ${string} // note`, "return s")).toEqual([value.replace(/^`|`$/g, "")]);
  });

  test("a regex literal that ends in an escaped slash is whole", () => {
    const text = "local pattern = @/a\\// // note";
    const found: string[] = [];
    createSparkdownParser(MODULE).parse(text).iterate({
      enter: ({ name, from, to }) => {
        if (name === "LuauRegexLiteral" || name === "LuauLineComment") found.push(text.slice(from, to).trim());
      },
    });
    expect(found).toEqual(["@/a\\//", "// note"]);
  });
});

describe("a `/*` that is never closed", () => {
  const OPENER = "unclosed-block-comment";

  test.each([
    ["a function body", "function f()\n  local a = 1 /* open\n  return a\nend\n"],
    ["a function body, on a line of its own", "function f()\n  /* open\n  return 1\nend\n"],
    ["a function body, after an operator", "function f()\n  local a = 1 + /* open\n  return a\nend\n"],
    ["a type", "function f()\n  local a: number /* open\n  return a\nend\n"],
    ["a define body", 'define character.X {\n  name = "X" /* open\n}\n'],
    ["a layout body", 'layout hud {\n  text "Hi" /* open\n}\n'],
    ["a layout body, after a value in braces", "store n = 4\nlayout hud {\n  row #gap={n} /* open\n}\n"],
    ["a story line", "scene start\n  Hi. /* open\nend\n"],
    ["an arm", "scene start\n  A .. queue | red /* open | blue .. door.\nend\n"],
    ["an arm after a divert", "scene start\n  queue\n    | -> start /* open\n  end\nend\n"],
    ["an `&` line", "store a = 1\nscene start\n  & a = 2 /* open\nend\n"],
  ])("is reported at its opener in %s", (_place, text) => {
    const { diagnostics } = compile(text);
    const line = text.split("\n").findIndex((l) => l.includes("/*"));
    expect(diagnostics.filter((d) => d.includes(OPENER))).toEqual([expect.stringMatching(new RegExp(`^${line + 1}:${text.split("\n")[line]!.indexOf("/*")} `))]);
    expect(diagnostics.join("\n")).not.toMatch(/Expected |unfinished comment/);
  });

  test("is reported at its opener in a module", () => {
    expect(compile("local a = 1 /* open\nreturn a\n", MODULE).diagnostics).toEqual([expect.stringContaining(`1:12 ${OPENER}`)]);
  });

  test("a `--[[` in code keeps Luau's error", () => {
    expect(compile("function f()\n  local a = 1 --[[ open\n  return a\nend\n").diagnostics.join("\n")).toContain("got unfinished comment");
  });
});

describe("`--` comments in code", () => {
  test.each([
    "return n -- note",
    "return n --- note",
    "return n --[[ note ]]",
    "return n --[==[ note // ]==]",
  ])("`%s` is read and not reported", (line) => {
    expect(valueOf(line)).toEqual(["9"]);
  });

  test("they are read beside the slash signs", () => {
    expect(valueOf("local a = n --[[ // ]] \\ 2 // -- note", "return a /* -- */ -- // note")).toEqual(["4"]);
  });

  test.each(["-- note", "--[[ note ]]", "--[[ note ]] // note"])("`%s` is read after a divert's target", (comment) => {
    expect(play(`${scene(`-> next ${comment}`)}scene next\n  Hi.\nend\n`).shown).toEqual(["Hi."]);
  });

  test("`--` in story text is a dash", () => {
    expect(play(scene("She stopped -- and turned.")).shown).toEqual(["She stopped -- and turned."]);
  });
});

describe("a comment over lines beside code", () => {
  test.each([
    ["between two statements", ["local a = n /* note", "  note */ local b = a + 1", "return b"], "10"],
    ["after an operator", ["return n + /* note", "  note */ 1"], "10"],
    ["before an operator", ["return n /* note", "  note */ + 1"], "10"],
    ["between an `if` and its `then`", ["if n > 1 /* note", "  note */ then return 1 end", "return 2"], "1"],
    ["inside a call", ["return math.max(n, /* note", "  note */ 12)"], "12"],
    ["after a type", ["local a: number /* note", "  note */ = n", "return a"], "9"],
    ["between an assignment and its value", ["local a = /* note", "  note */ n", "return a"], "9"],
    ["touching the statement after a value", ["local a = n /* note", "  note */return a"], "9"],
    ["touching the statement after a type", ["local a: number /* note", "  note */a = n", "return a"], "9"],
    ["touching the statement after a reassignment", ["n = n + 1 /* note", "  note */return n"], "10"],
    ["touching the operand after `*`", ["return n */* note", "  note */2"], "18"],
  ])("%s", (_place, body, value) => {
    expect(valueOf(...body)).toEqual([value]);
  });

  test.each([
    ["a field", "small = \"4px\" /* note\n  note */, large = \"8px\""],
    ["a field it touches", "small = \"4px\" /* note\n  note */\n    large = \"8px\""],
  ])("after %s of a define's table", (_place, fields) => {
    expect(compile(`define theme.t {\n  breakpoints {\n    ${fields}\n  }\n}\n${scene("Hi.")}`).diagnostics).toEqual([]);
  });

  test("a `*/` that closes no comment is Luau's own error", () => {
    expect(compile(`function f()\n  local a = 5 */return a\nend\n${scene("{f()}")}`).diagnostics.join("\n")).toContain("got '/'");
  });
});

test("a module's tree has the same nodes for both signs", () => {
  const parser = createSparkdownParser(MODULE);
  const names = (text: string) => {
    const found: string[] = [];
    parser.parse(text).iterate({
      enter: ({ name, from, to }) => {
        found.push(`${from}-${to} ${name}`);
        return !/Comment$/.test(name);
      },
    });
    return found;
  };
  const dashed = 'local a = 1 -- note\n--[[ note ]] local b: T --[[ n\n ]] = f(a --[[ n ]], 2) --[[ n\n ]] g()\nreturn { a, --[[ n ]] b } -- note\n';
  const slashed = dashed.replaceAll("--[[", "/*  ").replaceAll("]]", "*/").replaceAll("--", "//");
  expect(names(slashed)).toEqual(names(dashed));
});
