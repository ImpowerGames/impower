import { describe, expect, test } from "vitest";
import { compileScript, placedProblemsOf, placeOf, programSession } from "../program/programHarness";
import { coded } from "../reportText";

const TAIL = `scene go
  Here.
end
`;
const choice = (text: string, body = "You.") => `scene start
  choose
    * ${text}
      ${body}
  end
end
${TAIL}`;
const line = (text: string) => `scene start
  ${text}
end
${TAIL}`;

const problemsIn = (text: string) => placedProblemsOf(compileScript(text).program);

const refused = (text: string, ...targets: string[]) => {
  let from = 0;
  return targets.map((target) => {
    const at = text.indexOf(`-> ${target}`, from);
    expect(at, target).toBeGreaterThanOrEqual(0);
    from = at + 1;
    const before = text.slice(0, at).split("\n");
    return ["error", placeOf(before.length - 1, before[before.length - 1]!.length, `-> ${target}`), coded("divert-in-choice-text", { target })];
  });
};

describe("a divert that a choice's text would show is one error, on the divert (I-4204)", () => {
  test.each<[name: string, text: string, ...targets: string[]]>([
    ["in an option", 'Pick {cycle | -> go | "b" end}', "go"],
    ["in the last option", 'Pick {cycle | "b" | -> go end}', "go"],
    ["in each of two options", "Pick {shuffle | -> go | -> start end}", "go", "start"],
    ["in an option that is the whole text", '{cycle | -> go | "b" end}', "go"],
    ["in an option of a `match`", 'Pick {match 1 | 1 => -> go | other => "b" end}', "go"],
    ["after an option's text", 'Pick {cycle | "a" -> go | "b" end}', "go"],
    ["before an option's text", 'Pick {cycle | -> go "a" | "b" end}', "go"],
    ["to END", 'Pick {cycle | -> END | "b" end}', "END"],
    ["to DONE", 'Pick {cycle | -> DONE | "b" end}', "DONE"],
    ["to a scene that does not exist", 'Pick {cycle | -> nowhere | "b" end}', "nowhere"],
    ["in an option of an option", 'Pick {cycle | cycle | -> go | "b" end | "c" end}', "go"],
    ["in brackets", 'Pick {(cycle | (-> go) | "b" end)}', "go"],
    ["in the text only the menu shows", '[Pick {cycle | -> go | "b" end}]', "go"],
    ["in the text after the brackets", '[Pick] more {cycle | -> go | "b" end}', "go"],
    ["in bold text", 'Pick *b {cycle | -> go | "b" end}*', "go"],
    ["in a character's name", 'HERO{cycle | -> go | "b" end}: Hi', "go"],
    ["in an option of a set between `..` marks", 'Pick .. cycle | {cycle | -> go | "b" end} | c ..', "go"],
    ["in braces in a set between `..` marks", "Pick .. cycle | {-> go} | c ..", "go"],
    ["as an option of a set between `..` marks", "Pick .. cycle | -> go | b ..", "go"],
    ["after an option's text in a set between `..` marks", "Pick .. cycle | a -> go | b ..", "go"],
    ["as the last option of a set between `..` marks", "Pick .. cycle | b | -> go ..", "go"],
    ["as an option of a `match` between `..` marks", "Pick .. match(1) | 1 => -> END | b ..", "END"],
    ["as an option of a set between `..` marks that only the menu shows", "[Pick .. cycle | -> go | b ..]", "go"],
    ["alone in braces", "Pick {-> go}", "go"],
    ["in an `if` value", 'Pick {if true then -> go elseif false then -> start else "b"}', "go", "start"],
    ["after an `or`", "Pick {nil or -> go}", "go"],
    ["before an `or`", 'Pick {-> go or "b"}', "go"],
    ["after an `and`", 'Pick {true and -> go or "b"}', "go"],
    ["after an `or` in an option", 'Pick {cycle | nil or -> go | "b" end}', "go"],
    ["after a comparison and an `and`", 'Pick {1 == 1 and -> go or "b"}', "go"],
    ["in story text", "Pick {@`a *b {nil or -> go}*`}", "go"],
    ["in bold text of a set between `..` marks", "Pick .. cycle | *a {-> go}* | b ..", "go"],
    ["before a cast", "Pick {-> go :: any}", "go"],
    ["in an option in a string", 'Pick {"x {cycle | -> go | 2 end}"}', "go"],
  ])("%s", (_, written, ...targets) => {
    const text = choice(written);
    expect(problemsIn(text)).toEqual(refused(text, ...targets));
  });
});

describe("a divert that a choice's text does not show is not refused (I-4204)", () => {
  test.each([
    ["an option of a story line", line('You {cycle | -> go | "b" end}.')],
    ["an option on a line under the choice", choice("Pick", 'You {cycle | -> go | "b" end}.')],
    ["the choice's own divert", choice('Pick {cycle | "a" | "b" end} -> go')],
    ["the choice's own divert after a set between `..` marks", choice("Pick .. cycle | a | b .. -> go")],
    ["an argument in an option", choice('Pick {cycle | count.visits(-> go) | "b" end}')],
    ["an option of an argument", choice('Pick {tostring(cycle | -> go | "b" end)}')],
    ["a comparison", `store route = -> go\n${choice("Pick {route == -> go}")}`],
  ])("%s", (_, text) => {
    expect(problemsIn(text)).toEqual([]);
  });
});

test("the error follows an edit (I-4204)", () => {
  const session = programSession(choice('Pick {cycle | "a" | "b" end}'));
  const steps: [before: string, after: string, ...targets: string[]][] = [
    ['| "a"', "| -> go", "go"],
    ["scene start", "\nscene start", "go"],
    ["-> go", "-> start", "start"],
    ["* Pick", "* Take", "start"],
    ["-> start", '"a"'],
  ];
  for (const [before, after, ...targets] of steps) {
    session.edit(before, after);
    expect(placedProblemsOf(session.program), `${before} to ${after}`).toEqual(refused(session.text, ...targets));
  }
});
