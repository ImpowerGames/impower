import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { closeMatchesOf } from "../../src/compiler/diagnostics/messageFormatting";
import { UNRESOLVED_PATH_CODES } from "../../src/compiler/diagnostics/unresolvedNames";
import { DEADLINE, disposeAnalyses, newAnalysis } from "../analysis-backend/analysisSession";
import { asScript, guideChapters, guideExamples } from "../compiler/guideExamples";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { check, compilerOf, edit, extended, inFunction, lines, MAIN, missing, OTHER, place, textOf, undeclaredIn } from "./undeclaredPropertyReports";
import { coded, reportText } from "../reportText";

const LIMIT = 240_000;
const REPOSITORY = join(__dirname, "../../../..");
const DEFINITIONS = lines(
  "define character.hero {",
  '  name = "Hero"',
  "  declare stats {",
  "    strength = 3",
  "  }",
  '  declare ["battle cry"] = "Ha!"',
  "  declare greet = function(self)",
  "    return self.name",
  "  end",
  "}",
  "",
  "define character.squire as hero {",
  '  name = "Squire"',
  "}",
  "",
  "define animation.glide {",
  "  timing {",
  "    duration = 1",
  "  }",
  "}",
);

afterAll(disposeAnalyses);

const missingPaths = async (text: string) => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => UNRESOLVED_PATH_CODES.includes(String(code))).map(reportText);
};

const found = (...body: string[]) => check(DEFINITIONS + inFunction(...body));

describe("a property no definition declares", { timeout: LIMIT }, () => {
  test("is reported where a script reads it, on that segment only", async () => {
    expect(await found("print(animation.glide.timing.durration)")).toEqual([missing("durration", "glide", "`duration`")]);
    expect(await found("print(character.hero.mood)")).toEqual([missing("mood", "hero")]);
    expect(await found("print(character.hero.mood.level)")).toEqual([missing("mood", "hero")]);
  });

  test("is reported where a script writes it", async () => {
    expect(await found('character.hero.mood = "happy"')).toEqual([extended("mood", "character `hero`")]);
    expect(await found("character.hero.stats.strenght = 1")).toEqual([extended("strenght", "character `hero`", "`strength`")]);
    expect(await found("character.hero.stats.strenght += 1")).toEqual([extended("strenght", "character `hero`", "`strength`")]);
    expect(await found("animation.glide.mood = character.hero.mood")).toEqual([
      extended("mood", "animation `glide`"),
      missing("mood", "hero"),
    ]);
  });

  test("is reported in brackets, on the quoted name", async () => {
    expect(await found('print(character.hero["battel cry"])')).toEqual([missing("battel cry", "hero", "`battle cry`", '"battel cry"')]);
    expect(await found('print(character["hero"].mood)')).toEqual([missing("mood", "hero")]);
  });

  test("names the path to a property that stands deeper, and no name a `.` cannot reach", async () => {
    expect(await found("print(character.hero.strenght)")).toEqual([missing("strenght", "hero", "`stats.strength`")]);
    expect(await found("print(character.hero.battle_cry)")).toEqual([missing("battle_cry", "hero")]);
  });

  test("is reported where a script calls it as a method", async () => {
    expect(await found("character.hero:gret()")).toEqual([missing("gret", "hero", "`greet`")]);
  });

  test("is reported through a local that holds the definition, until the name holds something else", async () => {
    expect(await found("local h = character.hero", "print(h.mood)", "h.stats.strenght = 1")).toEqual([
      missing("mood", "hero"),
      extended("strenght", "character `hero`", "`strength`"),
    ]);
    expect(await found("local h = character.hero", "do", "  local h = key", "  print(h.mood)", "end")).toEqual([]);
    expect(await found("local h = character.hero", "h = key", "print(h.mood)")).toEqual([]);
  });

  test("is reported in both modes that check, and not in `nocheck`", async () => {
    const written = DEFINITIONS + inFunction("print(character.hero.mood)");
    const inMode = (mode: string) => check(`---\ntypecheck: ${mode}\n---\n${written}`);
    expect(await inMode("nonstrict")).toEqual([missing("mood", "hero")]);
    expect(await inMode("strict")).toEqual([missing("mood", "hero")]);
    expect(await inMode("nocheck")).toEqual([]);
  });

  test("is reported in a scene, its conditions and its text", async () => {
    const scene = lines(
      "scene start",
      "  & character.hero.mood = 1",
      "  if character.hero.moood then",
      "    A line.",
      "  end",
      "  Hello {character.hero.temper}.",
      "end",
    );
    expect((await check(DEFINITIONS + scene)).sort()).toEqual(
      [extended("mood", "character `hero`"), missing("moood", "hero"), missing("temper", "hero")].sort(),
    );
  });

  test("is reported in a definition's methods, and in its values as a path that names nothing", async () => {
    const definitions = lines(
      "define animation.other {",
      "  target = layer.self.zzqx",
      "  timing {",
      "    duration = animation.glide.timing.durration",
      "  }",
      "  declare play = function()",
      "    return character.hero.mood",
      "  end",
      "}",
    );
    expect(await check(DEFINITIONS + definitions)).toEqual([missing("mood", "hero")]);
    expect(await missingPaths(DEFINITIONS + definitions)).toEqual([
      coded("refused-path", { path: "layer.self.zzqx" }),
      coded("refused-path-with-match", { path: "animation.glide.timing.durration", match: "animation.glide.timing.duration" }),
    ]);
  });

  test("is reported in a definition a function holds, as a path that names nothing", async () => {
    const body = ["define character.guest {", "  name = character.hero.mood", "}"];
    expect(await found(...body)).toEqual([]);
    expect(await missingPaths(DEFINITIONS + inFunction(...body))).toEqual([coded("refused-path", { path: "character.hero.mood" })]);
  });

  test("carries its close names, as they are to be written there", async () => {
    const closeIn = async (line: string) => {
      const text = DEFINITIONS + inFunction(line);
      const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
      return undeclaredIn(program).map(({ data }) => [closeMatchesOf(data), (data as { expect?: string } | undefined)?.expect]);
    };
    expect(await closeIn("print(animation.glide.timing.durration)")).toEqual([[["duration"], "durration"]]);
    expect(await closeIn('print(character.hero["battel cry"])')).toEqual([[['"battle cry"'], '"battel cry"']]);
    expect(await closeIn("print(character.hero.strenght)")).toEqual([[["stats.strength"], "strenght"]]);
  });
});

describe("a property a definition has", { timeout: LIMIT }, () => {
  test("is not reported when it is declared, inherited or added with `declare`", async () => {
    expect(
      await found(
        "print(character.hero.name, character.hero.avatar, character.hero.stats.strength)",
        'print(character.hero["battle cry"], character.hero:greet())',
        "print(character.squire.stats.strength, character.squire.name, character.squire:greet())",
        "print(animation.glide.timing.duration, animation.glide.timing.delay)",
        "character.hero.name = 3",
        "character.squire.stats.strength += 1",
      ),
    ).toEqual([]);
  });

  test("is not reported when an `override` declares it or a `replace` leaves out a name the replaced definition has", async () => {
    const read = inFunction("print(character.hero.mood, character.hero.stats)");
    expect(await check(`${DEFINITIONS}override character.hero {\n  declare mood = 1\n}\n${read}`)).toEqual([]);
    expect(await check(`${DEFINITIONS}replace character.hero {\n  name = "New"\n}\n${read}`)).toEqual([missing("mood", "hero")]);
  });

  test("is not reported in an open level or a recursive type", async () => {
    const open = lines(
      "define spell {",
      "  power = 1",
      "  parts {",
      "    ...",
      "    first = 1",
      "  }",
      "}",
      "define spell.fire {",
      "  power = 2",
      "}",
      "define tree {",
      '  ["$recursive"] = true',
      "  one = 1",
      "}",
      "define tree.oak {",
      "  one = 2",
      "}",
    );
    expect(await check(open + inFunction("print(spell.fire.parts.any, spell.fire.parts.first)", "print(tree.oak.zzqx.zzqy)", "print(spell.fire.zzqx)"))).toEqual([
      missing("zzqx", "fire"),
    ]);
  });

  test("is not reported when it is a style property of a keyframe or a key an asset's file gives", async () => {
    const pop = lines("define animation.pop {", "  keyframes {", "    from {", "      opacity = 0", "    }", "  }", "}");
    expect(
      await check(pop + inFunction("print(animation.pop.keyframes.from.background_color, animation.pop.keyframes.from.letter_spacing)", "print(image.portrait.src, image.portrait.ext, image.portrait.languageId, image.portrait.attribute_vocabulary)")),
    ).toEqual([]);
    expect(await found("print(image.portrait.zzqx)")).toEqual([missing("zzqx", "portrait")]);
  });

  test("is not reported in a layout or a component, whatever a `define` of the type says", async () => {
    const trees = lines("component hud {", "  box {", "  }", "}", "define component {", "  width = 1", "}", "define layout {", "  width = 1", "}");
    expect(await check(trees + inFunction("print(component.hud.box, layout.main.stage)"))).toEqual([]);
  });

  test("is not reported when its name is one Sparkdown keeps for itself", async () => {
    expect(await found('print(character.hero["$type"], character.hero["$name"], character.hero["$zzqx"])')).toEqual([]);
  });
});

describe("a value whose definition is not known", { timeout: LIMIT }, () => {
  test("is not reported", async () => {
    expect(
      await found(
        "print(character[key].mood, nowhere.hero.mood, key.hero.mood)",
        "for name, someone in pairs(character) do print(name, someone.mood) end",
        "print(character.hero[key], character.hero.stats[key].mood)",
      ),
    ).toEqual([]);
  });

  test("is not reported when a local, a parameter, a store or a function has the type's name", async () => {
    const parameters = lines("function probe(character, animation)", "  print(character.hero.mood)", "  animation.glide.mood = 1", "end");
    expect(await check(DEFINITIONS + parameters)).toEqual([]);
    expect(await check(DEFINITIONS + lines("scene start(character)", "  & print(character.hero.mood)", "  Hello {character.hero.mood}.", "end"))).toEqual([]);
    expect(await check(DEFINITIONS + lines("scene start", "  & local character = {}", "  Hello {character.hero.mood}.", "end"))).toEqual([]);
    expect(await found("local character = { hero = {} }", "print(character.hero.mood)")).toEqual([]);
    expect(await check(`store character = 1\n${DEFINITIONS}${inFunction("print(character.hero.mood)")}`)).toEqual([]);
    expect(await check(DEFINITIONS + inFunction("function animation() end", "print(animation.glide.zzqx)"))).toEqual([]);
  });

  test("is not reported when a script assigns to the type's name", async () => {
    const read = DEFINITIONS + inFunction("print(character.hero.mood)");
    expect(await check(read, { [OTHER]: inFunction("character = {}").replace("probe", "assign") })).toEqual([]);
    expect(await check(read, { [OTHER]: "store character = 1\n" })).toEqual([]);
    expect(await check(DEFINITIONS + lines("scene start", "  & character = {}", "  Hello {character.hero.mood}.", "end"))).toEqual([]);
  });

  test("is reported by what the definition declares, whatever else is wrong with it", async () => {
    const wrong = lines("define character.wrong {", "  zzqx = 1", '  name = = "W"', "  declare mood = 1", "}");
    expect(await check(wrong + inFunction("print(character.wrong.mood, character.wrong.name)"))).toEqual([]);
    expect(await check(lines("define spell {", "  power = 1", "}", "define spell.fire {", "  zzqx = 1", "}") + inFunction("print(spell.fire.zzqx)"))).toEqual([
      missing("zzqx", "fire"),
    ]);
  });

  test("is not reported when the definition or an override of it declares it", async () => {
    const twice = lines("define character.twin {", "  declare mood = 1", "}", "override character.twin {", "  declare temper = 1", "}");
    expect(await check(twice + inFunction("print(character.twin.mood, character.twin.temper)"))).toEqual([]);
  });

  test("is reported when only a second definition of the name declares it", async () => {
    const twice = lines("define character.twin {", "  declare mood = 1", "}", "define character.twin {", "  declare temper = 1", "}");
    expect(await check(twice + inFunction("print(character.twin.mood, character.twin.temper)"))).toEqual([missing("temper", "twin")]);
  });

  test("keeps the checker's warnings about other values", async () => {
    const text = `---\ntypecheck: strict\n---\n${DEFINITIONS}${inFunction("local point = { x = 1 }", "print(point.y, character.hero.mood)")}`;
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const messages = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => /^(?:undeclared-|UnknownProperty$)/.test(String(code))).map(reportText);
    expect(messages).toHaveLength(2);
    expect(messages).toEqual(expect.arrayContaining([coded("undeclared-key", { property: "mood", table: "hero" }), expect.stringContaining("'y'")]));
  });
});

describe("an edit to a definition", { timeout: LIMIT }, () => {
  test.each([
    ["in the same file", MAIN],
    ["in another file", OTHER],
  ])("updates the warnings of a script it does not touch, %s", async (_name, home) => {
    const reads = lines("scene start", "  & print(character.hero.mood)", "  Hello {character.hero.stats.strenght}.", "end", "scene other", "  & print(1)", "end");
    const files: Record<string, string> = home === MAIN ? { [MAIN]: DEFINITIONS + reads } : { [MAIN]: reads, [OTHER]: DEFINITIONS };
    const compiler = compilerOf(files);
    const checks = newTypeChecks();
    const step = async () => {
      const { program, stats } = await compileTyped(compiler, MAIN, checks);
      const texts = Object.fromEntries(Object.keys(files).map((uri) => [uri, textOf(compiler, uri)]));
      const warm = undeclaredIn(program).map((diagnostic) => place(texts[MAIN]!, diagnostic));
      expect(warm).toEqual(await check(texts[MAIN]!, home === MAIN ? {} : { [OTHER]: texts[OTHER]! }, newTypeChecks()));
      return { warm: warm.sort(), checked: stats!.checkedUnits };
    };
    const mood = missing("mood", "hero");
    const strenght = missing("strenght", "hero", "`strength`");
    expect((await step()).warm).toEqual([mood, strenght]);

    edit(compiler, home, '  name = "Hero"\n', '  name = "Hero"\n  declare mood = 1\n');
    expect(await step()).toEqual({ warm: [strenght], checked: 1 });

    edit(compiler, home, "strength = 3", "strenght = 3");
    expect((await step()).warm).toEqual([]);

    edit(compiler, home, "  declare mood = 1\n", "");
    expect((await step()).warm).toEqual([mood]);

    edit(compiler, home, '"Hero"', '"Heroine"');
    expect(await step()).toEqual({ warm: [mood], checked: 0 });

    edit(compiler, MAIN, "scene start\n", "\n\nscene start\n");
    expect(await step()).toEqual({ warm: [mood], checked: 0 });
  });
});

describe("a checker that starts again", { timeout: LIMIT }, () => {
  test("still knows the definitions it was given", async () => {
    const compiler = compilerOf({ [MAIN]: DEFINITIONS + inFunction("print(character.hero.mood)") });
    const { program } = compiler.compile({ textDocument: { uri: MAIN } });
    const { documents, globalNames, definitionNames, definitions } = compiler.validation.typeCheckRequest(program)!;
    const analysis = await newAnalysis();
    const undeclared = async () =>
      (await analysis.check(documents, globalNames, DEADLINE, definitions, definitionNames)).documents.flatMap(({ diagnostics }) =>
        diagnostics.flatMap((diagnostic) => diagnostic.undeclared ?? []),
      );
    const mood = { type: "character", path: ["hero"], key: "mood" };
    expect(await undeclared()).toEqual([mood]);
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    expect(await undeclared()).toEqual([mood]);
  });
});

describe("scripts written as they should be", { timeout: 600_000 }, () => {
  test.each([
    ["the built-in definitions", "packages/sparkdown/src/compiler/builtins/builtins.sd", false],
    ["the showcase", "docs/sparkle/pico-showcase.sd", true],
  ])("%s raise no such warning", async (_name, path, useBuiltinsPrelude) => {
    const text = readFileSync(join(REPOSITORY, path), "utf8");
    expect(text).toContain("define ");
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }, useBuiltinsPrelude), MAIN);
    expect(undeclaredIn(program).map((diagnostic) => place(text, diagnostic))).toEqual([]);
  });

  test("the guide's examples raise no such warning", async () => {
    const examples = guideChapters().flatMap(guideExamples);
    expect(examples.length).toBeGreaterThan(50);
    const reported: string[] = [];
    for (const { chapter, line, code } of examples) {
      for (const warning of await check(asScript(code))) reported.push(`${chapter}:${line} ${warning}`);
    }
    expect(reported).toEqual([]);
  });
});
