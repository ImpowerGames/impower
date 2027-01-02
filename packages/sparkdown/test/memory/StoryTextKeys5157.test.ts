import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { lines, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const NAMES = ["store name = @`*Ace*`", "store other = @`*Ace*`", "store points = {}"];

const sourceOf = (body: readonly string[], declared: readonly string[] = []): string =>
  lines(...NAMES, ...declared, "scene start", ...body.map((line) => `  ${line}`), "end");

const played = (body: readonly string[], context: RecordingContext, declared: readonly string[] = []): string[] => {
  const { beats, stop } = playOn(memoryStory(sourceOf(body, declared), context));
  expect(stop).toMatchObject({ kind: "ended", ending: "out" });
  return beats;
};

const KEY_OF = ["function key_of(text)", "  local keyed = { [text] = true }", "  for key in pairs(keyed) do", "    return key", "  end", "end"];

describe("a story text as the key of a table (I-5157)", () => {
  test("is one key with an equal text that is written again", (context) => {
    const body = ["& points[name] = 1", "{points[name]} {points[other]} {points[@`*Ace*`]}", "& points[other] = 2", "{points[name]}"];

    expect(played(body, context)).toEqual(["1 1 1", "2"]);
  });

  test("is one key with the string that it shows", (context) => {
    const body = [
      "& points[name] = 1",
      '{points["Ace"]} {points.Ace}',
      '& points["Ace"] = 2',
      "{points[name]}",
      '{name == "Ace"} {rawequal(name, "Ace")}',
    ];

    expect(played(body, context)).toEqual(["1 1", "2", "false false"]);
  });

  test("is one key with the same words unstyled and in bold", (context) => {
    const body = [
      "& points[name] = 1",
      "{points[@`Ace`]} {points[@`**Ace**`]}",
      "& points[@`**Ace**`] = 2",
      "{points[name]}",
      "{name == @`Ace`} {name == @`**Ace**`}",
    ];

    expect(played(body, context)).toEqual(["1 1", "2", "false false"]);
  });

  test("is given by pairs as the string that it shows", (context) => {
    const body = ["& points[name] = 1", "for key, value in pairs(points) do", '  {key} {type(key)} {key == "Ace"} {value}', "end"];

    expect(played(body, context)).toEqual(["Ace string true 1"]);
  });

  test("is found after a save and its load", (context) => {
    const story = memoryStory(sourceOf(["One.", "& points[name] = 1", "Two.", "{points[name]} {points[other]} {points.Ace}"]), context);
    expect([runText(story), runText(story)]).toEqual(["One.", "Two."]);
    expect(story.perform({ op: "toSave", gameVersion: "", as: "at-two" })).toEqual({ op: "toSave", ok: true });
    expect(runText(story)).toBe("1 1 1");
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true });
    expect(runText(story)).toBe("1 1 1");
  });

  test("is the string that tostring gives for a text with an escape, a tag or a directive", (context) => {
    const texts = ["@`a \\*b\\*`", "@`a <wait:1>b`", "@`a [[show hero]]b`", "@`a (why *not*)`", "@``"];
    const body = texts.flatMap((written, index) => [`& local text${index} = ${written}`, `{key_of(text${index}) == tostring(text${index})} {key_of(text${index})}.`]);

    expect(played(body, context, KEY_OF)).toEqual(["true a *b*.", "true a b.", "true a b.", "true a (why not).", "true ."]);
  });

  test("is one entry of a constructor with the string", (context) => {
    const body = ['& points = { [name] = 1, [other] = 2, ["Ace"] = 3 }', "& local count = 0", "for key in pairs(points) do", "  & count += 1", "end", "{count} {points[name]}"];

    expect(played(body, context)).toEqual(["1 3"]);
  });

  test("is where next goes on from", (context) => {
    const body = ["& points = { Ace = 1 }", "{next(points, name) == nil}"];

    expect(played(body, context)).toEqual(["true"]);
  });

  test("names a global, a definition and a field of one", (context) => {
    const declared = ["define hero { store power = 1 }", "define hero.max { power = 3 }"];
    const body = [
      "{hero[@`*max*`].power} {hero.max[@`*power*`]}",
      "& hero.max[@`*power*`] = 9",
      "{hero.max.power}",
      "& _G[@`*points*`] = 4",
      "{points} {_G[@`*points*`]}",
    ];

    expect(played(body, context, declared)).toEqual(["3 3", "9", "4 4"]);
  });

  test("reaches a function that answers for a table as the text itself", (context) => {
    const declared = [
      "store seen = nil",
      "function answer(_, key)",
      "  return type(key)",
      "end",
      "function take(_, key)",
      "  seen = type(key)",
      "end",
    ];
    const body = ["& local proxy = setmetatable({}, { __index = answer, __newindex = take })", "& proxy[name] = 1", "{proxy[name]} {seen}"];

    expect(played(body, context, declared)).toEqual(["table table"]);
  });

  test("is the key that rawget reads and rawset writes", (context) => {
    const body = ["& points = { Ace = 1 }", "{rawget(points, name)}", "{pcall(rawset, points, name, 2)} {points.Ace}"];

    expect(played(body, context)).toEqual(OVER_TYPESCRIPT_VM ? ["nil", "false 1"] : ["1", "true 2"]);
  });
});

describe("two story texts that == holds equal (I-5157)", () => {
  test("are one value to rawequal", (context) => {
    const body = ["{rawequal(name, other)} {rawequal(name, name)} {rawequal(name, @`**Ace**`)}"];

    expect(played(body, context)).toEqual([OVER_TYPESCRIPT_VM ? "false true false" : "true true false"]);
  });

  test("are one value to the functions and methods that look for a value", (context) => {
    const body = [
      "& local list = { @`**Ace**`, \"Ace\", name }",
      "{list:find(other)} {table.find(list, other)} {list:some({ other })} {list:every({ other })}",
      "& local both = list:union({ other })",
      "& local shared = list:intersection({ other })",
      "& local left = list:difference({ other })",
      "{#both} {#shared} {#left}",
    ];

    expect(played(body, context)).toEqual(OVER_TYPESCRIPT_VM ? ["nil nil false false", "4 0 3"] : ["3 3 true true", "3 1 2"]);
  });
});
