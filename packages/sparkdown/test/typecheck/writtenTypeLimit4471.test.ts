import { describe, expect, test } from "vitest";
import { withTypeDiagnostics } from "../../src/typecheck/typeDiagnostics";
import { newTypeChecks } from "./compiledTypes";
import { inScene, livingSession, SCENE, shown, STRICT, withoutUnused } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;
const MODES = ["", STRICT];
const MOST_BYTES = 64 * 2 ** 20;

const web = (size: number) => {
  const names = Array.from({ length: size }, (_, i) => i);
  return lines(...names.map((name) => `type W${name} = { ${names.map((key) => `k${key}: W${key}?`).join(", ")} }`));
};
const KIND = lines("define item {", "  look: W0? = nil", "}");
const sword = (look: string) => lines("define item.sword {", `  look = ${look}`, "}");

async function reportsOf(text: string): Promise<string[]> {
  const compiler = compilerOf({ [MAIN]: text });
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const checks = newTypeChecks();
  try {
    const outcome = await checks.check(compiler.validation.typeCheckRequest(program)!);
    expect("message" in outcome ? outcome.message : outcome.status).toBe("checked");
    if (outcome.status !== "checked") return [];
    expect(outcome.stats!.check!.linearMemoryBytes).toBeLessThan(MOST_BYTES);
    return withoutUnused(withTypeDiagnostics(program.diagnostics, outcome.diagnostics)?.[MAIN]).map((diagnostic) => shown(text, diagnostic));
  } finally {
    await checks.dispose();
  }
}

const unknownKey = (key: string) => `${key}: ${coded("undeclared-key", { property: key, table: "sword" })}`;

describe("types that refer to each other many times over (I-4471)", { timeout: LIMIT }, () => {
  test.each([9, 14])("%i aliases are checked, whatever a definition gives", async (size) => {
    const mistake = lines("define foe {", "  size = 1", "}", "define foe.rat {", '  size = "x"', "}");
    const wrongNumber = `"x": Expected this to be 'number', but got 'string'`;
    for (const mode of MODES) {
      const given = (look: string) => reportsOf(mode + web(size) + KIND + sword(look) + mistake + SCENE);
      expect(await given("{ k1 = { k2 = { k3 = {} } } }")).toEqual([wrongNumber]);
      expect(await given("{}")).toEqual([wrongNumber]);
      expect(await given("1")).toEqual([`1: Expected this to be 'W0?', but got 'number'`, wrongNumber]);
      expect(await given("{ zz = 1 }")).toEqual([expect.stringMatching(/^zz: unknown-property.*"owner":"item `sword`","property":"zz"/), wrongNumber]);
    }
  });

  test("a list, a map and a block of such a type are checked", async () => {
    for (const mode of MODES) {
      for (const [type, value] of [["{ W0 }", "{ { k1 = {} } }"], ["{ [string]: W0 }", "{ a = { k1 = {} } }"], ["W0 | { W1 }", "{ k1 = {} }"], ["{ near: W0?, far: W1? }", "{ near = {}, far = {} }"]]) {
        const kind = lines("define item {", `  look: ${type} = {}`, "  parts {", `    tip: ${type} = {}`, "    ...: W2", "  }", "}");
        expect(await reportsOf(mode + web(9) + kind + lines("define item.sword {", `  look = ${value}`, "  parts {", `    tip = ${value}`, "  }", "}") + inScene("& print(item.sword.look)", "& print(item.sword.parts.tip)")), type).toEqual([]);
      }
    }
  });

  test("a hundred definitions of a kind with such a type are checked", async () => {
    const many = Array.from({ length: 100 }, (_, i) => lines(`define item.d${i} {`, `  extra${i} = ${i}`, "}")).join("");
    const found = await reportsOf(web(9) + KIND + many + sword("{ k1 = {} }") + inScene("& print(item.sword.look.zz)", "& print(item.d7.extra7)"));
    expect(found.filter((report) => /^zz/.test(report))).toEqual([unknownKey("zz")]);
    expect(found.filter((report) => /could not be checked/.test(report))).toEqual([]);
  });

  test("a misspelt key is still found near the property, and Luau finds one beyond the limit in `strict`", async () => {
    const deep = "item.sword.look.k1.k2.k3.k4.k5.zz";
    const text = web(9) + KIND + lines("define item.sword {}") + inScene("& print(item.sword.zz)", "& print(item.sword.look.zz)", `& print(${deep})`);
    expect(await reportsOf(text)).toEqual([unknownKey("zz"), unknownKey("zz")]);
    const strict = await reportsOf(STRICT + text);
    expect(strict.filter((report) => report.startsWith("zz"))).toEqual([unknownKey("zz"), unknownKey("zz")]);
    expect(strict).toContain(`${deep}: Key 'zz' not found in table 'W5'`);
  });

  test("every key of types that refer to each other a few times over is checked, as deep as the names go", async () => {
    const types = lines(
      "type Color = { red: number }",
      "type Stroke = { width: number, color: Color? }",
      "type Shape = { fill: Color?, stroke: Stroke?, frame: Frame? }",
      "type Frame = { shape: Shape?, tint: Color? }",
    );
    const given = (key: string) => types + lines("define place {", "  view: { back: Shape?, front: Shape? }? = nil", "}", "define place.town {}") + inScene(`& print(place.town.view.front.stroke.color.${key})`, `& print(place.town.view.back.frame.tint.${key})`);
    expect(await reportsOf(given("red"))).toEqual([]);
    expect(await reportsOf(given("zz"))).toEqual(Array(2).fill(`zz: ${coded("undeclared-key", { property: "zz", table: "town" })}`));
  });

  test("an edit that brings the aliases past the limit, and back, answers as a new checker does", async () => {
    const last = "type W3 = { k0: W0?, k1: W1?, k2: W2?, k3: W3? }";
    const session = livingSession({ [MAIN]: web(4) + KIND + sword("{}") + inScene("& print(item.sword.look.zz)") });
    expect((await session.step()).found).toEqual([unknownKey("zz")]);
    const wide = `${last.slice(0, -2)}, ${Array.from({ length: 8 }, (_, i) => `x${i}: X${i}?`).join(", ")} }\n${web(8).replaceAll("W", "X").trimEnd()}`;
    session.edit(MAIN, last, wide);
    expect((await session.step()).found).toEqual([unknownKey("zz")]);
    session.edit(MAIN, wide, last);
    expect((await session.step()).found).toEqual([unknownKey("zz")]);
  });

  describe("at the limit of 2,500 keys for a definition", () => {
    const FITS = 2492;
    const story = (filling: number, reversed = false) => {
      const wide = `type Wide = { near: Leaf?, far: { mid: { leaf: Leaf? }? }?, ${Array.from({ length: filling }, (_, i) => `f${i}: number?`).join(", ")} }`;
      const types = ["type Leaf = { ok: number }", wide];
      const definitions = [lines("define item.sword {}"), lines("define item.axe {}")];
      const reads = ["near.ok", "near.zz", "far.mid.leaf.ok", "far.mid.leaf.zz"].map((path) => `& print(item.sword.look.${path})`);
      return lines(...(reversed ? types.reverse() : types)) + lines("define item {", "  look: Wide? = nil", "}") + (reversed ? definitions.reverse() : definitions).join("") + inScene(...reads);
    };

    test("the nearest keys are known first, and none that the type has is reported", async () => {
      for (const reversed of [false, true]) {
        expect(await reportsOf(story(FITS - 10, reversed))).toEqual([unknownKey("zz"), unknownKey("zz")]);
        expect(await reportsOf(story(FITS, reversed))).toEqual([unknownKey("zz")]);
        expect(await reportsOf(story(FITS + 10, reversed))).toEqual([]);
      }
    });

    test.each([
      ["Wide?", "nil", "look"],
      ["Wide", "{}", "look"],
      ["Wide", "{ f0 = 1 }", "look"],
      ["{ Wide }", "{ { f0 = 1 } }", "look[1]"],
      ["{ inner: Wide }", "{ inner = { f0 = 1 } }", "look.inner"],
    ])("a type `%s` with the default `%s` beyond it takes any key, and the definition's own keys stay known", async (type, value, path) => {
      const wide = `type Wide = { ${Array.from({ length: 3100 }, (_, i) => `f${i}: number?`).join(", ")} }`;
      const text = lines(wide, "define item {", `  look: ${type} = ${value}`, "}", "define item.sword {}") + inScene("& print(item.sword.zz)", `& print(item.sword.${path}.zz)`, `& print(item.sword.${path}.f9)`);
      expect(await reportsOf(text)).toEqual([unknownKey("zz")]);
    });

    test("an edit across it answers as a new checker does", async () => {
      const session = livingSession({ [MAIN]: story(FITS - 10) });
      const last = `f${FITS - 11}: number?`;
      const longer = `${last}, ${Array.from({ length: 10 }, (_, i) => `g${i}: number?`).join(", ")}`;
      expect((await session.step()).found).toHaveLength(2);
      session.edit(MAIN, last, longer);
      expect((await session.step()).found).toHaveLength(1);
      session.edit(MAIN, longer, last);
      expect((await session.step()).found).toHaveLength(2);
    });
  });

  test("a type that refers to itself, and two that refer to each other, are read as deep as before", async () => {
    const reads = (...paths: string[]) => reportsOf(lines("type Tree = { size: number, left: Tree? }", "type Egg = { hen: Hen? }", "type Hen = { egg: Egg? }", "define oak {", "  root: Tree = { size = 1 }", "  egg: Egg? = nil", "}", "define oak.old {}") + inScene(...paths.map((path) => `& print(oak.old.${path})`)));
    const missing = `zz: ${coded("undeclared-key", { property: "zz", table: "old" })}`;
    expect(await reads("root.zz", "root.left.zz", "egg.zz", "egg.hen.zz")).toEqual([missing, missing, missing, missing]);
    expect(await reads("root.left.left.zz", "root.left.left.size", "egg.hen.egg.zz", "egg.hen.egg.hen")).toEqual([]);
  });
});
