import { describe, expect, test } from "vitest";
import { inScene, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";
import { coded } from "../reportText";
import { undeclaredKey } from "../missingNames";

const LIMIT = 240_000;
const MODES = ["", STRICT];

const web = (size: number) => {
  const names = Array.from({ length: size }, (_, i) => i);
  return lines(...names.map((name) => `type W${name} = { ${names.map((key) => `k${key}: W${key}?`).join(", ")} }`));
};
const item = (type: string, value = "nil") => lines("define item {", `  look: ${type} = ${value}`, "}", "define item.sword {}");

const unfound = (key: string, meant?: string) => `${key}: ${undeclaredKey(key, "sword", meant)}`;
const unwritable = (key: string) => `${key}: ${coded("undeclared-property", { property: key, owner: "item `sword`" })}`;

const missing = async (text: string) => (await reports(text)).filter((report) => !/ could be nil$/.test(report));

describe("a misspelt key read through types that refer to each other (I-4675)", { timeout: LIMIT }, () => {
  test.each([3, 5])("%i aliases: each read and each write has one message", async (size) => {
    const script = (...body: string[]) => web(size) + item("W0?") + inScene(...body);
    for (const mode of MODES) {
      expect(await missing(mode + script("& print(item.sword.look.k1.zz)", "& print(item.sword.look.k2.zz)"))).toEqual([unfound("zz"), unfound("zz")]);
      expect(await missing(mode + script("& print(item.sword.look.zz)", "& print(item.sword.look.k1.k2.zz)", "& print(item.sword.look.k1.kk2)"))).toEqual([unfound("zz"), unfound("zz"), unfound("kk2", "k2")]);
      expect(await missing(mode + script("& item.sword.look.k1.zz = nil", "& item.sword.look.k1.k2.zz = nil"))).toEqual([unwritable("zz"), unwritable("zz")]);
      expect(await missing(mode + script("& print(item.sword.look.k1.k2)", "& item.sword.look.k1.k2 = nil"))).toEqual([]);
    }
  });

  test.each([3, 5])("%i aliases: Luau's own message stays where a type comes back to itself in `strict`", async (size) => {
    const script = web(size) + item("W0?") + inScene("& print(item.sword.look.k0.zz)", "& print(item.sword.look.k0.k1.zz)", "& item.sword.look.k1.k1.zz = nil");
    expect(await missing(STRICT + script)).toEqual([
      "item.sword.look.k0.zz: Key 'zz' not found in table 'W0'",
      "item.sword.look.k0.k1.zz: Key 'zz' not found in table 'W1'",
      "item.sword.look.k1.k1.zz: Cannot add property 'zz' to table 'W1'",
    ]);
  });

  test.each(["typeof({ size = 1, tone = { hue = 2 } })", "Same<{ size: number, tone: { hue: number } }>"])("a key that `%s` lacks has one message", async (type) => {
    const script = lines("type function Same(t)", "  return t", "end") + item(type, "{ size = 1, tone = { hue = 2 } }") + inScene("& print(item.sword.look.sise)", "& print(item.sword.look.tone.zz)", "& print(item.sword.look.tone.hue)");
    for (const mode of MODES) expect(await missing(mode + script)).toEqual([unfound("sise", "size"), unfound("zz")]);
  });

  test.each(["any", "{ [string]: any }", "{ [string]: { [string]: W1 } }", "{ k1: any }"])("`%s` takes any key", async (type) => {
    const script = web(5) + item(type, "{}") + inScene("& print(item.sword.look.k1.zz)", "& item.sword.look.k1.zz = nil");
    for (const mode of MODES) expect(await missing(mode + script)).toEqual([]);
  });

  test.each<[string, string]>([
    ["{ [string]: W0 }", "{ z = { k1 = {} } }"],
    ["{ [string]: W0, a: W1 }", "{ a = {}, z = { k1 = {} } }"],
    ["{ [string]: { near: W0 } }", "{ z = { near = {} } }"],
  ])("an entry that the default of `%s` names has the keys of the map's type", async (type, value) => {
    const place = type.includes("near") ? "z.near" : "z";
    const script = (...body: string[]) => web(5) + item(type, value) + inScene(...body);
    for (const mode of MODES) {
      expect(await missing(mode + script(`& print(item.sword.look.${place}.k1.k2)`, `& item.sword.look.${place}.k1.k2 = nil`))).toEqual([]);
      expect(await missing(mode + script(`& print(item.sword.look.${place}.k1.zz)`, `& print(item.sword.look.${place}.kk1)`, `& item.sword.look.${place}.k1.k2.zz = nil`))).toEqual([unfound("zz"), unfound("kk1", "k1"), unwritable("zz")]);
    }
  });

  test("a table given to `new` takes any key where the names of its type are not read", async () => {
    const given = (type: string, value: string) => web(5) + item(type) + inScene(`& local made = new item({ look = ${value} })`, "& print(made)");
    expect(await missing(given("W0?", "{ k1 = { zz = {} } }"))).toEqual([]);
    expect(await missing(given("typeof({ size = 1 })?", "{ size = 1, zz = 1 }"))).toEqual([]);
    expect(await missing(given("W0?", "{ zz = {} }"))).toEqual([expect.stringMatching(/^zz: un(?:known|declared)-property.*"property":"zz"/)]);
  });
});
