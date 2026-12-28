import { afterAll, describe, expect, test } from "vitest";
import { closeMatchesOf } from "../../src/compiler/diagnostics/messageFormatting";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER, undeclaredIn } from "./undeclaredPropertyReports";
import { coded } from "../reportText";
import { undeclaredKey } from "../missingNames";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };
const KINDS = lines(
  "define item {",
  "  sharpness = 1",
  "  timing {",
  "    duration = 1",
  "  }",
  "}",
  "define item.sword {",
  "  sharpness = 2",
  "}",
  "define weapon {",
  "  power = 1",
  "}",
  "define weapon.axe {",
  "  power = 2",
  "}",
);

afterAll(disposeAnalyses);

const missing = (key: string, kind = "item", near = "", written = key) => `${written}: ${undeclaredKey(key, kind, near)}`;
const swrd = missing("swrd", "item", "sword");

describe.each(Object.entries(MODES))("a misspelt definition name in %s (I-4358)", { timeout: LIMIT }, (_mode, head) => {
  const found = async (...parts: string[]) => (await reports(head + KINDS + parts.join(""))).sort();

  test.each<[string, string, string[]]>([
    ["a story line", inScene("Got {item.swrd}."), [swrd]],
    ["a story line that reads a property of it", inScene("Got {item.swrd.sharpness}."), [swrd]],
    ["a choice", inScene("choose", "  * Take {item.swrd}", "    One.", "  * Take {item.swrd.sharpness}", "    Two.", "end"), [swrd, swrd]],
    ["a local's value", inScene("& local n = item.swrd", "Got {n}."), [swrd]],
    ["a write of its property", inScene("& item.swrd.sharpness = 5"), [swrd]],
    ["a condition", inScene("if item.swrd then", "  Yes.", "else", "  No.", "end"), [swrd]],
    ["a function", lines("function f()", "  return item.swrd.sharpness", "end") + inScene("Got {f()}."), [swrd]],
    ["a definition's function", lines("define box {", "  n = 1", "  function open()", "    return item.swrd", "  end", "}") + inScene("Hi."), [swrd]],
    ["a layout", lines("layout hud {", '  text "{item.swrd.sharpness}"', "}") + inScene("Hi."), [swrd]],
    ["the subject and an arm of a match", inScene("match item.swrd", "  | 1 => One {item.swrd}.", "end"), [swrd, swrd]],
    ["a `new`", inScene("& local made = new item.swrd()", "Got {made}."), [swrd]],
    ["a method call on it", inScene("& item.swrd:use()"), [swrd]],
    ["a local that holds the kind", inScene("& local kind = item", "Got {kind.swrd}."), [swrd]],
    ["a kind that a type joins with other tables", lines("function f(kind: (typeof(item) & { extra: number }) & { more: number })", "  return kind.swrd", "end") + inScene("Got {f(item)}."), [swrd]],
    ["brackets", inScene('Got {item["swrd"]}.'), [missing("swrd", "item", "sword", '"swrd"')]],
    ["a built-in kind", inScene("Got {animation.fadin.timing}."), [missing("fadin", "animation", "fadein")]],
    ["a property of the kind", inScene("Got {item.sharpnes}."), [missing("sharpnes", "item", "sharpness")]],
    ["a name that is close to none", inScene("Got {item.umbrella}."), [missing("umbrella")]],
    ["a name that a compound assignment needs", inScene("& item.swrd += 1"), [`swrd: ${coded("undeclared-property-with-match", { property: "swrd", owner: "item", match: "sword" })}`]],
  ])("is reported once in %s", async (_place, script, expected) => {
    expect(await found(script)).toEqual(expected);
  });

  test("has only the message of a definition's value there", async () => {
    const value = lines("define box {", "  held = item.sword", "}", "define box.a {", "  held = item.swrd", "}") + inScene("Hi.");
    expect(await found(value)).toEqual([`item.swrd: ${coded("unresolved-path-with-match", { path: "item.swrd", match: "item.sword" })}`]);
  });

  test("has only the message of a value that names a built-in kind there", async () => {
    const values = lines("define shadow.a {", "  declare tint = color.reed", "  declare pace = ease.lineer", "}") + inScene("Hi.");
    expect(await found(values)).toEqual([expect.stringContaining(`lineer: ${coded("unresolved-name", { type: "ease", name: "lineer" })}`), expect.stringContaining(`reed: ${coded("unresolved-name", { type: "color", name: "reed" })}`)]);
  });

  test.each<[string, string, string?]>([
    ["exists", inScene("Got {item.sword.sharpness} {item.sharpness} {item.timing.duration} {animation.fadein.timing.duration}.")],
    ["another file defines", inScene("Got {item.lamp.sharpness}."), lines("define item.lamp {", "  sharpness = 3", "}")],
    ["a definition in a function gives", lines("function f()", "  define item.lamp {", "    sharpness = 3", "  }", "  return item.lamp.sharpness", "end") + inScene("Got {f()} {item.lamp.sharpness}.")],
    ["a script assigns", inScene("& item.lamp = new item()", "Got {item.lamp.sharpness}.")],
    ["a script assigns in brackets", inScene('& item["lamp"] = { sharpness = 7 }', "Got {item.lamp.sharpness}.")],
    ["a script assigns through a local", inScene("& local kind = item", "& kind.lamp = item.sword", "Got {item.lamp.sharpness}.")],
    ["a script gives a function", lines("function item.lamp()", "  return 1", "end") + inScene("Got {item.lamp()}.")],
    ["`rawset` gives", inScene('& rawset(item, "lamp", { sharpness = 8 })', "Got {item.lamp.sharpness}.")],
    ["another scene assigns", inScene("Got {item.lamp.sharpness}.") + lines("scene later", "  & item.lamp = new item()", "  Hi.", "end")],
    ["another file assigns", inScene("Got {item.lamp.sharpness}."), lines("function give()", "  item.lamp = new item()", "end")],
    ["a computed key may give", inScene('& local key = "lamp"', "& item[key] = 1", "Got {item.lamp}.")],
    ["a computed key may give in another file", inScene("Got {item.lamp}."), lines("function give(key)", "  item[key] = 1", "end")],
    ["a computed key may give through a local", inScene('& local key = "lamp"', "& local kind = item", "& kind[key] = 1", "Got {item.lamp}.")],
    ["a computed key may give through a parameter", lines("function put(kind, key)", "  kind[key] = 1", "end") + inScene('& put(item, "lamp")', "Got {item.lamp}.")],
    ["a computed key reads", inScene('& local key = "swrd"', "Got {item[key]}.")],
    ["`style` may have", inScene("Got {style.nothing_here}.")],
    ["a `$recursive` kind may have", lines("define tree {", '  ["$recursive"] = true', "}") + inScene("Got {tree.oka}.")],
    ["a file or a layout may give", inScene("& print(image.logo, audio.bell, video.intro, font.serif, layer.front)")],
    ["stands for nothing in a built-in kind", inScene("& print(image.none, mixer.none)")],
    ["Sparkdown adds", inScene('Got {item["$name"]}.')],
    ["one of two kinds has", inScene("& local kinds = { item, weapon }", "Got {kinds[2].axe}.", "& local kind = if #kinds > 1 then item else weapon", "Got {kind.axe}.")],
    ["a table that a type joins with the kind has", lines("function f(kind: (typeof(item) & { extra: number }) & { more: number })", "  return kind.extra + kind.more", "end") + inScene("Got {f(item)}.")],
    ["a table's own method has", inScene("& print(item:len(), item:keys())")],
  ])("is not reported for a name that %s", async (_origin, script, other) => {
    expect(await reports(head + KINDS + script, other === undefined ? {} : { [OTHER]: other })).toEqual([]);
  });

  test("is not reported on a parameter that has the kind's name", async () => {
    expect(await found(lines("function f(item)", "  return item.swrd", "end") + inScene("Got {f({ swrd = 1 })}."))).toEqual([]);
  });

  test("is reported while a computed key goes to another table", async () => {
    const counts = lines("store counts = { a = 1 }", "function put(t, key)", "  t[key] = 1", "end");
    expect(await found(counts + inScene('& put({}, "b")', '& counts["c"] = 2', "& for name, it in pairs(item) do print(name, it.sharpness) end", "Got {item.swrd}."))).toEqual([swrd]);
  });
});

describe.each(Object.entries(MODES))("a call behind a definition name in %s (I-4358)", { timeout: LIMIT }, (mode, head) => {
  const HERO = lines("define hero {", "  size = 1", "  init(who: string)", "  end", "  greet(who: string): string", "    return who", "  end", "}", "define hero.ann {}");
  const found = async (...parts: string[]) => (await reports(head + KINDS + HERO + parts.join(""))).sort();
  const anm = missing("anm", "hero", "ann");
  const wrongly = mode === "strict" ? [wrong("5", "string", "number")] : [];

  test.each<[string, (name: string) => string]>([
    ["a method call", (name) => inScene(`& hero.${name}:greet(5)`)],
    ["a method call in a story line", (name) => inScene(`Got {hero.${name}:greet(5)}.`)],
    ["a method call in a choice", (name) => inScene("choose", `  * Take {hero.${name}:greet(5)}`, "    One.", "end")],
    ["a method call in a function", (name) => lines("function f()", `  return hero.${name}:greet(5)`, "end") + inScene("Got {f()}.")],
    ["a call with a dot", (name) => inScene(`& hero.${name}.greet(hero, 5)`)],
    ["a method call through a local", (name) => inScene("& local kind = hero", `& kind.${name}:greet(5)`)],
    ["a `new`", (name) => inScene(`& local made = new hero.${name}(5)`, "Got {made}.")],
    ["a `new` in a function", (name) => lines("function f()", `  return new hero.${name}(5)`, "end") + inScene("Got {f()}.")],
    ["a method call on a `new`", (name) => inScene(`& new hero.${name}("a"):greet(5)`)],
  ])("has one warning in %s, about the name or about the argument", async (_form, script) => {
    expect(await found(script("anm"))).toEqual([anm]);
    expect(await found(script("ann"))).toEqual(wrongly);
    expect(await found(script("ann").replace("(5)", '("a")').replace(", 5)", ', "a")'))).toEqual([]);
  });

  test("has the name's warning where the name stands in brackets", async () => {
    expect(await found(inScene('& hero["anm"]:greet(5)'))).toEqual([missing("anm", "hero", "ann", '"anm"')]);
    expect(await found(inScene('& hero["ann"]:greet(5)'))).toEqual(wrongly);
  });

  test("has the name's warning where the kind's own function is misspelt", async () => {
    expect(await found(inScene("& hero:gret(5)"))).toEqual([missing("gret", "hero", "greet")]);
    expect(await found(inScene("& hero:greet(5)"))).toEqual(wrongly);
  });

  test("has the name's warning alone where the kind has no `init`", async () => {
    expect(await found(inScene("& local made = new item.swrd(5)", "Got {made}."))).toEqual([swrd]);
  });

  test("has a warning for each of two mistakes", async () => {
    expect(await found(inScene("& hero.anm:greet(5)", "& local made = new hero.ann(5)", "Got {made}."))).toEqual([...wrongly, anm]);
  });

  test("follows the edits of the name", async () => {
    const session = livingSession({ [MAIN]: head + KINDS + inScene("& hero.ann:greet(5)", "& local made = new hero.ann(5)", "Got {made}."), [OTHER]: HERO });
    const both = [...wrongly, ...wrongly];
    expect((await session.step()).found).toEqual(both);

    session.edit(OTHER, "define hero.ann", "define hero.anne");
    expect((await session.step()).found).toEqual([missing("ann", "hero", "anne"), missing("ann", "hero", "anne")]);

    session.edit(OTHER, "define hero.anne", "define hero.ann");
    expect((await session.step()).found).toEqual(both);
  });
});

describe("the report of a misspelt definition name (I-4358)", { timeout: LIMIT }, () => {
  test("is a warning on the name alone, with the names its quick fix writes", async () => {
    const text = KINDS + inScene("Got {item.swrd.sharpness}.", 'Got {item["swrd"]}.');
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const [plain, quoted] = undeclaredIn(program);
    expect(plain).toMatchObject({ code: "undeclared-key-with-match", severity: 2, range: { start: { line: 16, character: 12 }, end: { line: 16, character: 16 } }, data: { expect: "swrd" } });
    expect(closeMatchesOf(plain!.data)).toEqual(["sword"]);
    expect(quoted).toMatchObject({ data: { expect: '"swrd"' } });
    expect(closeMatchesOf(quoted!.data)).toEqual(['"sword"']);
  });

  test("is not made in `nocheck`", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + KINDS + inScene("Got {item.swrd}."))).toEqual([]);
  });

  test("follows the edits of another file", async () => {
    const session = livingSession({ [MAIN]: KINDS + inScene("Got {item.swrd}."), [OTHER]: lines("function other(key)", "  print(key)", "end") });
    expect((await session.step()).found).toEqual([swrd]);

    session.edit(OTHER, "print(key)", "item.swrd = 1");
    expect((await session.step()).found).toEqual([]);

    session.edit(OTHER, "item.swrd = 1", "item[key] = 1");
    expect((await session.step()).found).toEqual([]);

    session.edit(OTHER, "item[key] = 1", "item.sword = key");
    expect((await session.step()).found).toEqual([swrd]);

    session.edit(OTHER, "function other", "define item.swrd {\n  sharpness = 1\n}\nfunction other");
    expect((await session.step()).found).toEqual([]);

    session.edit(OTHER, "define item.swrd", "define item.swrdd");
    expect((await session.step()).found).toEqual([expect.stringMatching(/undeclared-key-with-matches .*"property":"swrd","table":"item"/)]);
  });

  test("follows the edits of its own file", async () => {
    const session = livingSession({ [MAIN]: KINDS + inScene("& local n = 1", "Got {item.swrd}.") });
    expect((await session.step()).found).toEqual([swrd]);

    session.edit(MAIN, "define item.sword {", "define item.swrd {");
    expect((await session.step()).found).toEqual([]);

    session.edit(MAIN, "define item.swrd {", "define item.blade {");
    expect((await session.step()).found).toEqual([missing("swrd")]);

    session.edit(MAIN, "& local n = 1", "& item.swrd = 1");
    expect((await session.step()).found).toEqual([]);
  });
});
