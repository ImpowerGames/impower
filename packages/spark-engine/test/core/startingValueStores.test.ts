import { describe, expect, test } from "vitest";
import {
  checkStartingValue,
  fieldAccessor,
  fieldKeyOf,
  fieldPath,
  splitFieldPath,
  paramKey,
  storeKey,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import {
  URI,
  compileSrc,
  example,
  newGame,
  recompile,
  routeTo,
  shown,
} from "../harness/startingValuesGame";
import { requireChunks } from "../harness/compileProgram";
import { presetOrder } from "../../src/game/core/utils/storyPositions";
import { runLines } from "@impower/sparkdown/test/vmReads";
import { storyOf } from "@impower/sparkdown/test/tsVmInternals";

describe("a change of starting values", () => {
  test.each([
    ["2", "3"],
    ["math.huge", "nil"],
    ["math.huge", "-math.huge"],
    ["0", "-0"],
  ])("from %s to %s is a change before the route's first step", (from, to) => {
    const values = (trust: string): StartingValues => ({
      interrogation: {
        [paramKey("hour")]: '"nine"',
        [storeKey("trust")]: trust,
      },
    });
    const { game, compiler } = routeTo(example, 20, values(from));
    expect(game.simulation).toBe("success");
    const doc = compiler.documents.get(URI)!;
    compiler.configure({
      files: [
        {
          uri: URI,
          type: "script",
          name: "main",
          ext: "sd",
          text: example.join("\n"),
          version: (doc as any).version + 1,
          languageId: "sparkdown",
        },
      ],
    } as never);
    game.updateProgram(
      requireChunks(compiler.compile({ textDocument: { uri: URI } }).program),
    );
    const address = game.startAddress;
    expect(game.routeResumption("interrogation", address)).toMatchObject({
      replayOnly: true,
    });
    game.setStartingValues(values(to));
    expect(game.routeResumption("interrogation", address)).toMatchObject({
      replayOnly: false,
    });
    expect(
      game.routeResumption("interrogation", address).resumeFrom,
    ).toBeUndefined();
  });
});

describe("a store's value set by its path", () => {
  test("applies to a table's field a run deleted, after an edit that carries the declarations over", () => {
    const lines = [
      "store bag = { hp = 10 }",
      "scene s",
      "  Before {bag.hp}.",
      "  bag.hp = nil",
      "  After {bag.hp}.",
      "end",
    ];
    const { game, compiler } = routeTo(lines, 5, {
      s: { [storeKey("bag.hp")]: "3" },
    });
    expect(shown(game)).toContain("After nil.");
    recompile(compiler, game, lines.join("\n").replace("Before", "Edited"));
    game.setStartFrom({ file: URI, line: 2 });
    game.simulate();
    expect(shown(game)).toContain("Edited 3.");
  });

  test("makes an edit that carries the declarations over run them no more often than with no value set", () => {
    const lines = [
      "store bag = { hp = 10 }",
      "scene s",
      "  Before {bag.hp}.",
      "end",
    ];
    const afterEdit = (values: StartingValues) => {
      const { game, compiler } = routeTo(lines, 3, values);
      const story = Object.getPrototypeOf(storyOf(game.vm));
      const run = story.runDeclarations;
      let runs = 0;
      story.runDeclarations = function (this: unknown, ...args: unknown[]) {
        runs += 1;
        return run.apply(this, args);
      };
      try {
        recompile(compiler, game, lines.join("\n").replace("Before", "Edited"));
        game.setStartFrom({ file: URI, line: 2 });
        game.simulate();
        return { runs, text: shown(game) };
      } finally {
        story.runDeclarations = run;
      }
    };
    const unset = afterEdit({});
    const set = afterEdit({ s: { [storeKey("bag.hp")]: "3" } });
    expect(unset.text).toContain("Edited 10.");
    expect(set.text).toContain("Edited 3.");
    expect(set.runs).toBe(unset.runs);
  });

  test("lists and applies a typed define's store field by the name the script reads it by", () => {
    const lines = [
      "define character.hero {",
      "  store mood = 1",
      "}",
      "scene s",
      "  Mood {character.hero.mood}.",
      "end",
    ];
    const listed = routeTo(lines, 5).game.startingValueListing("s");
    expect(
      listed.items
        .filter((i: any) => i.group === "stores")
        .map((i: any) => [i.key, i.first]),
    ).toEqual([[storeKey("character.hero.mood"), "1"]]);
    const { game } = routeTo(lines, 5, {
      s: { [storeKey("character.hero.mood")]: "5" },
    });
    expect(shown(game)).toContain("Mood 5.");
  });
});

describe("a define's store fields", () => {
  test("are listed and applied for a type, a leaf two levels down and an instance made with new", () => {
    const lines = [
      "define character.companion {",
      "  store trust = 5",
      "}",
      "define character.O as companion {",
      '  name = "Orion"',
      "}",
      "store pal = new character.companion()",
      "scene s",
      "  Trust {character.O.trust} {pal.trust}.",
      "end",
    ];
    const listed = routeTo(lines, 9).game.startingValueListing("s");
    expect(
      listed.items
        .filter((i: any) => i.group === "stores")
        .map((i: any) => [i.key, i.first]),
    ).toEqual([
      [storeKey("character.companion.trust"), "5"],
      [storeKey("character.O.trust"), "5"],
      [storeKey("pal.trust"), "5"],
    ]);
    const { game } = routeTo(lines, 9, {
      s: {
        [storeKey("character.O.trust")]: "7",
        [storeKey("pal.trust")]: "8",
      },
    });
    expect(shown(game)).toContain("Trust 7 8.");
  });
});

describe("a store's field whose key is not a name", () => {
  const lines = [
    'store bag = { ["23"] = 5, [7] = 1, ["a.b"] = 2, ["007"] = 3, hp = 10 }',
    "scene s",
    '  Value {bag["23"]} {bag[7]} {bag["a.b"]} {bag["007"]} {bag.hp}.',
    "end",
  ];

  test("is listed under its key written as a literal, a numeric-text key as the number", () => {
    const listed = routeTo(lines, 3).game.startingValueListing("s");
    const bag = listed.items.find((i: any) => i.name === "bag");
    expect(bag.first).toBe('{ [23] = 5, [7] = 1, ["a.b"] = 2, ["007"] = 3, hp = 10 }');
    expect(bag.fields.map((f: any) => [f.key, f.name, f.first])).toEqual([
      [storeKey("bag[23]"), "[23]", "5"],
      [storeKey("bag[7]"), "[7]", "1"],
      [storeKey('bag["a.b"]'), '["a.b"]', "2"],
      [storeKey('bag["007"]'), '["007"]', "3"],
      [storeKey("bag.hp"), ".hp", "10"],
    ]);
  });

  test("is listed beside a list's items, which are not fields", () => {
    const script = [
      "store list = { 4, 5, [7] = 1, hp = 2 }",
      "store items = { 4, 5 }",
      "scene s",
      "  Value {list[1]} {list[7]} {items[2]}.",
      "end",
    ];
    const listed = routeTo(script, 4).game.startingValueListing("s");
    const fieldsOf = (name: string) =>
      listed.items.find((i: any) => i.name === name).fields.map((f: any) => f.key);
    expect(fieldsOf("list")).toEqual([storeKey("list[7]"), storeKey("list.hp")]);
    expect(fieldsOf("items")).toEqual([]);
  });

  test("is set by a starting value under that key", () => {
    const { game } = routeTo(lines, 3, {
      s: {
        [storeKey("bag[23]")]: "50",
        [storeKey("bag[7]")]: "70",
        [storeKey('bag["a.b"]')]: "20",
        [storeKey('bag["007"]')]: "30",
        [storeKey("bag.hp")]: "100",
      },
    });
    expect(shown(game)).toContain("Value 50 70 20 30 100.");
  });

  test("is read back from every key form it is written in", () => {
    const keys = [
      "hp",
      "end",
      "a.b",
      "a]b",
      "a[1]",
      'say "hi"',
      "line\nbreak",
      "007",
      "",
      23,
      -1.5,
      1e25,
      -0,
      Infinity,
      -Infinity,
      true,
    ];
    for (const key of keys) {
      expect(fieldKeyOf(fieldAccessor(key))).toEqual(key);
      expect(splitFieldPath(fieldPath("companion.O", key))).toEqual({ store: "companion.O", key });
    }
    expect(["[0/0]", ".end", '["hp"]', "[07]", "[1.0]", ".a.b", "[{ }]"].map(fieldKeyOf)).toEqual(
      Array(7).fill(undefined),
    );
  });

  test("comes after its store in a preset's order", () => {
    const keys = ['store:bag["a.b"]', "store:bag[7]", "store:bag.hp", "store:bagel", "store:bag"];
    expect(
      presetOrder(keys.map((key) => ({ key, value: null }))).map(({ key }) => key),
    ).toEqual(["store:bagel", "store:bag", 'store:bag["a.b"]', "store:bag[7]", "store:bag.hp"]);
  });

  test("is set after its store's own value, whatever order the values are given in", () => {
    const { game } = routeTo(lines, 3, {
      s: {
        [storeKey('bag["a.b"]')]: "20",
        [storeKey("bag[7]")]: "70",
        [storeKey("bag")]: '{ ["23"] = 1, [7] = 1, ["a.b"] = 1, ["007"] = 1, hp = 1 }',
      },
    });
    expect(shown(game)).toContain("Value 1 70 20 1 1.");
  });
});

describe("a first value", () => {
  test("is a literal of the value: -0 keeps its sign, and a reserved key stays in brackets", () => {
    const listed = routeTo(
      [
        "store value = -0",
        'store bag = { ["end"] = 3 }',
        "scene s",
        "  Value {1 / value}.",
        "end",
      ],
      4,
    ).game.startingValueListing("s");
    const firstOf = (name: string) =>
      listed.items.find((i: any) => i.name === name)?.first;
    expect(firstOf("value")).toBe("-0");
    expect(firstOf("bag")).toBe('{ ["end"] = 3 }');
  });
});

describe("a line no route reaches, jumped to with the start's values", () => {
  const runFrom = (lines: string[], line: number, values: StartingValues) => {
    const { program } = compileSrc(lines.join("\n"));
    const game: any = newGame(program);
    game.setStartingValues(values);
    game.jumpTo(program.chunks!.addressAt(URI, line - 1), true);
    return runLines(game.vm);
  };

  test("keeps the scene's parameters past the end of the block the line is in", () => {
    const text = runFrom(
      [
        "scene s(hour)",
        "  done",
        "  if true then",
        "    Inside {hour}.",
        "  end",
        "  Outside {hour}.",
        "end",
      ],
      4,
      { s: { [paramKey("hour")]: '"late"' } },
    );
    expect(text).toContain("Inside late.");
    expect(text).toContain("Outside late.");
  });

  test("binds a parameter set to nil, or not set, as nil, hiding a global of its name", () => {
    const lines = [
      'store hour = "global"',
      "scene s(hour)",
      "  done",
      "  After {hour}.",
      "end",
    ];
    expect(runFrom(lines, 4, { s: { [paramKey("hour")]: "nil" } })).not.toContain(
      "global",
    );
    expect(runFrom(lines, 4, {})).not.toContain("global");
  });
});

describe("a store's type annotation", () => {
  test("that spans lines, or is nil, is the type a value is checked against", () => {
    const { game } = routeTo(
      [
        "store bag: {",
        "  hp: number -- a comment { with a brace",
        "} = { hp = 1 }",
        "store nothing: nil = nil",
        "store toString = 1",
        "scene s",
        "  Hello.",
        "end",
      ],
      7,
    );
    const items = game.startingValueListing("s").items;
    const check = (name: string, text: string) =>
      checkStartingValue(
        items.find((i: any) => i.name === name),
        text,
      );
    expect(check("bag", '"wrong"')).toEqual({
      status: "warning",
      message: "bag is declared as a table. This still applies.",
    });
    expect(check("bag", "{ hp = 2 }").status).toBe("ok");
    expect(check("nothing", "3")).toEqual({
      status: "warning",
      message: "nothing is declared as nil. This still applies.",
    });
    expect(check("toString", '"a"').status).toBe("warning");
  });

  test("is the type a value is checked against, an optional one taking nil", () => {
    const { game } = routeTo(
      [
        "store hp: number",
        "store mood: string? = nil",
        "scene s",
        "  Hello.",
        "end",
      ],
      4,
    );
    const items = game.startingValueListing("s").items;
    const hp = items.find((i: any) => i.name === "hp");
    const mood = items.find((i: any) => i.name === "mood");
    expect([hp.type, hp.declared]).toEqual(["number", true]);
    expect(checkStartingValue(hp, '"high"')).toEqual({
      status: "warning",
      message: "hp is declared as a number. This still applies.",
    });
    expect(checkStartingValue(hp, "3")).toEqual({ status: "ok" });
    expect(checkStartingValue(mood, "nil")).toEqual({ status: "ok" });
    expect(checkStartingValue(mood, "1")).toMatchObject({ status: "warning" });
  });

  test("that is not one literal type, a union or a named type, takes any value", () => {
    const { game } = routeTo(
      [
        "store either: number | string = 1",
        'store pick: "p" | "q", count: number = "p", 5',
        "store box: { x: number }? = nil",
        "store pair: { x: number } | { y: number } = { x = 1 }",
        "store list: Array<number>, label: string = {}, \"a\"",
        "scene s",
        "  Hello.",
        "end",
      ],
      7,
    );
    const items = game.startingValueListing("s").items;
    const check = (name: string, text: string) =>
      checkStartingValue(
        items.find((i: any) => i.name === name),
        text,
      ).status;
    expect(check("either", '"a"')).toBe("ok");
    expect(check("pick", "3")).toBe("ok");
    expect(check("count", '"five"')).toBe("warning");
    expect(check("box", "nil")).toBe("ok");
    expect(check("box", "{ x = 2 }")).toBe("ok");
    expect(check("box", "2")).toBe("warning");
    expect(check("pair", "2")).toBe("ok");
    expect(check("list", '"a"')).toBe("ok");
    expect(check("label", "1")).toBe("warning");
  });

  test("is the one the last compile read, after an edit that changes only the annotation", () => {
    const lines = ["store hp: number = 0", "scene s", "  Hello.", "end"];
    const { game, compiler } = routeTo(lines, 3);
    const typeOf = () =>
      game.startingValueListing("s").items.find((i: any) => i.name === "hp")
        ?.type;
    expect(typeOf()).toBe("number");
    const doc = compiler.documents.get(URI)!;
    compiler.configure({
      files: [
        {
          uri: URI,
          type: "script",
          name: "main",
          ext: "sd",
          text: lines.join("\n").replace("number", "string"),
          version: (doc as any).version + 1,
          languageId: "sparkdown",
        },
      ],
    } as never);
    const result = compiler.compile({ textDocument: { uri: URI } });
    game.updateProgram(requireChunks(result.program));
    expect(typeOf()).toBe("string");
  });
});

