import { describe, expect, test, vi } from "vitest";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 240_000 });

const HERO = lines(
  "define hero {",
  '  nickname: string? = "Al"',
  "  mood: any = 1",
  "  hp: number = 2",
  "  size = 1",
  '  label = "x"',
  "  later = nil",
  "  stats {",
  "    note: string? = nil",
  "    deep: number = 1",
  "    weight = 2",
  "  }",
  "}",
  "define hero.ann {",
  "}",
);

const override = (...body: string[]) => lines("override hero {", ...body.map((line) => `  ${line}`), "}");

describe.each([
  ["nonstrict", ""],
  ["strict", STRICT],
])("`nil` in an `override` of a kind, in %s (I-4299)", (_mode, head) => {
  test("fits a property that may be nil", async () => {
    for (const property of ["nickname", "mood", "later"]) {
      for (const nil of ["nil", "(nil)", "nil :: any"]) expect(await reports(head + HERO + override(`${property} = ${nil}`) + SCENE)).toEqual([]);
    }
    expect(await reports(head + HERO + override("stats { note = nil }") + SCENE)).toEqual([]);
    expect(await reports(head + HERO + override("declare extra: string? = nil", "declare other = nil") + SCENE)).toEqual([]);
  });

  test("is reported with the type of any other property", async () => {
    expect(await reports(head + HERO + override("hp = nil") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
    expect(await reports(head + HERO + override("size = nil") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
    expect(await reports(head + HERO + override("size = (nil)") + SCENE)).toHaveLength(1);
    expect(await reports(head + HERO + override("label = nil") + SCENE)).toEqual([expect.stringMatching(/^nil: Expected this to be .*string.*, but got 'nil'$/)]);
    expect(await reports(head + HERO + override("stats {", "  deep = nil", "  weight = nil", "}") + SCENE)).toEqual([wrong("nil", "number", "nil"), wrong("nil", "number", "nil")]);
  });

  test("leaves the property known, with the type it had", async () => {
    const scene = inScene("& hero.nickname = nil", '& hero.ann.nickname = "Ann"', "{hero.size} {hero.ann.nickname} {hero.stats.note}");
    expect(await reports(head + HERO + override("nickname = nil", "size = nil :: any", "stats { note = nil }") + scene)).toEqual([]);
    expect(await reports(head + HERO + override("size = nil :: any") + lines("define hero.bob {", '  size = "big"', "}") + SCENE)).toEqual([wrong('"big"', "number", "string")]);
  });

  test("has one report at a name that the kind does not have", async () => {
    for (const [name, body] of [
      ["nicknme", "nicknme = nil"],
      ["nte", "stats { nte = nil }"],
      ["nte", "stats = { nte = (nil) }"],
      ["stat", "stat { note = nil }"],
    ] as const) {
      expect(await reports(head + HERO + override(body) + SCENE)).toEqual([expect.stringContaining(`${name}: Cannot add property \`${name}\` to hero.`)]);
    }
    expect(await reports(head + HERO + lines("override heroo {", "  nickname = nil", "}") + SCENE)).toEqual([expect.stringMatching(/^heroo: /)]);
  });

  test("is reported once in one definition", async () => {
    for (const start of ["define hero.bob {", "override hero.ann {"]) {
      const found = await reports(head + HERO + lines(start, "  hp = nil", "  stats { weight = nil }", "}") + SCENE);
      expect(found).toEqual([expect.stringMatching(/^severity 1 nil: `nil` does not clear/), expect.stringMatching(/^severity 1 nil: `nil` does not clear/)]);
    }
  });
});

test("the reports of an edited program are those of a new one (I-4299)", async () => {
  const session = livingSession({ [MAIN]: STRICT + HERO + override("size = 3") + SCENE });
  expect((await session.step()).found).toEqual([]);
  const steps: [string, string, string[]][] = [
    ["size = 3", "size = nil", [wrong("nil", "number", "nil")]],
    ["size = nil", "nickname = nil", []],
    ['nickname: string? = "Al"', 'nickname: string = "Al"', [wrong("nil", "string", "nil")]],
    ["  nickname = nil\n", "", []],
  ];
  for (const [from, to, expected] of steps) {
    session.edit(MAIN, from, to);
    expect((await session.step()).found).toEqual(expected);
  }
});
