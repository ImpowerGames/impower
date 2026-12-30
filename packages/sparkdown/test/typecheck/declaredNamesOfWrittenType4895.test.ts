import { describe, expect, test } from "vitest";
import { askType, sparkdownCompletions } from "./luauCompletions";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const TYPES = lines(
  "type Point = { x: number, y: number? }",
  "type Outer = { inner: Point?, n: number? }",
  "type Box<T> = { value: T }",
  "type Node = { v: number, next: Node? }",
  "define weapon {",
  "  power = 3",
  "}",
  "define weapon.axe {}",
);
const POINT = "p: Point = { x = 1 }";
const DECLARED = "p { x = 1, declare yy = 2 }";
const LOOSE_READS = ["Got {hero.bob.p.yy}."];

const holding = (declared: string, given: string, ...body: string[]) =>
  TYPES + lines("define hero {", `  ${declared}`, "}", "define hero.bob {", `  ${given}`, "}", "define hero.ann {}") + inScene(...body);

const names = async (text: string, files: Record<string, string> = {}): Promise<string[]> => (await reports(text, files)).map((report) => report.split(":")[0]!);

const inEachMode = async (text: string) => ({ nonstrict: await names(text), strict: await names(STRICT + text) });

const silent = { nonstrict: [], strict: [] };

describe("a name added with `declare` below a property of a written type (I-4895)", { timeout: LIMIT }, () => {
  test.each<[string, string, string, string[]]>([
    ["a property", POINT, DECLARED, LOOSE_READS],
    ["a function as the value", POINT, "p { x = 1, declare go = function() return 1 end }", ["& print(hero.bob.p.go())"]],
    ["an entry of a map", "points: { [string]: Point } = { a = { x = 1 } }", "points { a { x = 1, declare yy = 2 } }", ["Got {hero.bob.points.a.yy}."]],
    ["an entry that only the definition gives", "points: { [string]: Point } = {}", "points { b { x = 1, declare yy = 2 } }", ["Got {hero.bob.points.b.yy}."]],
    ["a map in a map", "m: { [string]: { [string]: Point } } = {}", "m { a { b { declare yy = 2 } } }", ["Got {hero.bob.m.a.b.yy}."]],
    ["an item of a list", "pts: { Point } = { { x = 1 } }", "pts { { x = 1, declare yy = 2 } }", ["Got {hero.bob.pts[1].yy}.", "& for _, point in hero.bob.pts do print(point.yy) end"]],
    ["a list in a map", "m: { [string]: { Point } } = {}", "m { a { { x = 1, declare yy = 2 } } }", ["Got {hero.bob.m.a[1].yy}."]],
    ["a map in a list", "m: { { [string]: Point } } = {}", "m { { b { x = 1, declare yy = 2 } } }", ["Got {hero.bob.m[1].b.yy}."]],
    ["a table inside", "o: Outer = { inner = { x = 1 } }", "o { inner { declare yy = 2 } }", ["& if hero.bob.o.inner then print(hero.bob.o.inner.yy) end"]],
    ["a table inside that the default leaves out", "o: Outer = {}", "o { inner { x = 1, declare yy = 2 } }", ["& if hero.bob.o.inner then print(hero.bob.o.inner.yy) end"]],
    ["a block", POINT, "p { declare more { zed = 1 } }", ["Got {hero.bob.p.more.zed}."]],
    ["a type that may be nil", "p: Point? = { x = 1 }", DECLARED, ["& if hero.bob.p then print(hero.bob.p.yy) end"]],
    ["a union of tables", "p: Point | Box<number> = { x = 1, value = 1 }", DECLARED, ["& print(hero.bob.p.yy)", "& hero.bob.p.yy = 3"]],
    ["a name that one table of a union has", "p: { x: number } | { y: number } = { x = 1 }", "p { declare y = 2 }", ["& print(hero.bob.p.y)", "& hero.bob.p.y = 3", "& local p: { x: number } | { y: number } = hero.bob.p", "& print(p)"]],
    ["a name that one table of a union in an intersection has", "p: ((Point | Box<number>) & { z: number })? = nil", "p { x = 1, z = 1, declare value = 2 }", ["& if hero.bob.p then print(hero.bob.p.value, hero.bob.p.z) end", "& if hero.bob.p then hero.bob.p.value = 3 end"]],
    ["an intersection that may be nil", "p: (Point & { z: number })? = nil", "p { x = 1, z = 1, declare yy = 2 }", ["& if hero.bob.p then hero.bob.p.yy = 3 end", "& if hero.bob.p and hero.bob.p.x then hero.bob.p.yy += 1 end"]],
    ["an intersection", "p: Point & { z: number } = { x = 1, z = 2 }", DECLARED, ["& print(hero.bob.p.yy, hero.bob.p.z)", "& hero.bob.p.yy = 3"]],
    ["a generic alias", "b: Box<Point> = { value = { x = 1 } }", "b { value { declare yy = 2 } }", ["Got {hero.bob.b.value.yy}.", "& local b: Box<Point> = hero.bob.b", "& print(b)"]],
    ["a type that names itself", "n: Node = { v = 1 }", "n { next { v = 2, declare yy = 3 } }", ["& if hero.bob.n.next then print(hero.bob.n.next.yy) end"]],
    ["`typeof`", "p: typeof({ x = 1 }) = { x = 1 }", DECLARED, LOOSE_READS],
    ["`...: Type`", "...: Point", "declare q { x = 1, declare yy = 2 }", ["Got {hero.bob.q.yy}."]],
    ["`...: Type` without `declare` on the property", "...: Point", "q { x = 1, declare yy = 2 }", ["Got {hero.bob.q.yy}.", "& hero.bob.q = nil", "& hero.bob.q = { x = 2 }"]],
    ["`...: Type` in a block", "bag { ...: Point }", "bag { b { x = 1, declare yy = 2 } }", ["Got {hero.bob.bag.b.yy}."]],
    ["a table beside a map", "p: Point | { [string]: number } = { x = 1 }", DECLARED, ["& print(hero.bob.p.yy)", "& if hero.bob.p.x then print(hero.bob.p.yy) end"]],
    ["an entry of a map beside a table", "p: { at: Point } | { [string]: Point } = { at = { x = 1 } }", "p { at { declare yy = 2 } }", ["& print(hero.bob.p.at.yy)"]],
    ["a map of two words", 'm: { ["a" | "b"]: number } = { a = 1 }', "m { declare yy = 2 }", ["Got {hero.bob.m.yy} {hero.bob.m.a}."]],
    ["an entry of a map of two words", 'm: { ["a" | "b"]: Point } = {}', "m { a { x = 1, declare yy = 2 }, declare c { zz = 1 } }", ["Got {hero.bob.m.a.yy} {hero.bob.m.c.zz}."]],
    ["a name inside a declared table", "o: Outer = {}", "o { declare inner { x = 1, yy = 2 } }", ["& if hero.bob.o.inner then print(hero.bob.o.inner.yy) end"]],
    ["a name inside a declared entry", "points: { [string]: Point } = {}", "points { declare b { x = 1, yy = 2 } }", ["Got {hero.bob.points.b.yy}."]],
    ["a name inside a declared property under `...: Type`", "...: Point", "declare q { x = 1, yy = 2 }", ["Got {hero.bob.q.yy}."]],
    ["another entry of the same map", "points: { [string]: Point } = {}", "points { b { x = 1, declare yy = 2 } }", ["Got {hero.bob.points.c.yy}."]],
    ["an entry that is itself declared", "points: { [string]: Point } = {}", "points { declare b { x = 1, declare yy = 2 } }", ["Got {hero.bob.points.b.yy}."]],
    ["a kind", "held: weapon = weapon.axe", "held { declare luck = 2 }", ["Got {hero.bob.held.luck}."]],
    ["a union of kinds", "held: weapon | hero = weapon.axe", "held { declare luck = 2 }", ["Got {hero.bob.held.luck}."]],
    ["a kind beside a table", "held: weapon | Point = weapon.axe", "held { declare luck = 2 }", ["Got {hero.bob.held.luck}."]],
    ["a kind in a table", "o: { w: weapon? } = {}", "o { w { declare luck = 2 } }", ["& if hero.bob.o.w then print(hero.bob.o.w.luck) end"]],
    ["any value", "p: any = { x = 1 }", DECLARED, LOOSE_READS],
    ["what `new` makes", POINT, DECLARED, ["& local made = new hero.bob()", "& print(made.p.yy)"]],
    ["a local", POINT, DECLARED, ["& local p = hero.bob.p", "& local bob = hero.bob", "& print(p.yy, bob.p.yy)"]],
    ["a write", POINT, DECLARED, ["& hero.bob.p.yy = 3", "& hero.bob.p.yy += 1", "& hero.bob.p.x = 3"]],
  ])("is known in both modes: %s", async (_, declared, given, body) => {
    expect(await inEachMode(holding(declared, given, ...body))).toEqual(silent);
  });

  test.each([
    ["the held definition", ["define weapon.axe {", "  o { inner { x = 1, declare yy = 2 } }", "}", "define hero {", "  held: weapon = weapon.axe", "}", "define hero.bob {}"]],
    ["the block over the held definition", ["define weapon.axe {}", "define hero {", "  held: weapon = weapon.axe", "}", "define hero.bob {", "  held { o { inner { x = 1, declare yy = 2 } } }", "}"]],
  ])("is known in both modes in a table that the held kind leaves out, declared in %s", async (_, given) => {
    const text = lines("type Point = { x: number, y: number? }", "type Outer = { inner: Point? }", "define weapon {", "  o: Outer = {}", "}", ...given);
    expect(await inEachMode(text + inScene("& if hero.bob.held.o.inner then print(hero.bob.held.o.inner.yy) end"))).toEqual(silent);
  });

  test.each([["ann", "bob"], ["bob", "ann"]])("is known on a held definition where one definition declares the table and another writes it, %s before %s", async (writer, declarer) => {
    const text = lines("type Point = { x: number }", "type Outer = { inner: Point? }", "define hero {", "  o: Outer = {}", "}", `define hero.${writer} {`, "  o { inner { x = 1, declare yy = 2 } }", "}", `define hero.${declarer} {`, "  o { declare inner { x = 1, declare zz = 3 } }", "}", "define team {", `  leader: hero = hero.${writer}`, "}", "define team.red {}");
    const read = (name: string) => inEachMode(text + inScene(`& if team.red.leader.o.inner then print(team.red.leader.o.inner.${name}) end`));
    expect([await read("yy"), await read("zz")]).toEqual([silent, silent]);
    expect(await read("yx")).toEqual({ nonstrict: ["yx"], strict: ["yx"] });
  });

  test.each([
    ["an entry of a map", "points: { [string]: Point } = {}", "points { a { x = 1, declare yy = 2 } }", "points.a"],
    ["a property under `...: Type`", "...: Point", "q { x = 1, declare yy = 2 }", "q"],
  ])("is known on a held definition in %s", async (_, declared, given, at) => {
    const text = TYPES + lines("define hero {", `  ${declared}`, "}", "define hero.bob {", `  ${given}`, "}", "define hero.ann {}", "define team {", "  leader: hero = hero.bob", "}", "define team.red {}");
    expect(await inEachMode(text + inScene(`& print(team.red.leader.${at}.yy)`))).toEqual(silent);
    expect(await inEachMode(text + inScene(`& print(hero.ann.${at}.yy)`))).toEqual({ nonstrict: [], strict: [`hero.ann.${at}.yy`] });
    expect(await inEachMode(text + inScene(`& print(team.red.leader.${at}.yz)`))).toEqual({ nonstrict: [], strict: [`team.red.leader.${at}.yz`] });
  });

  test("is known on a value that may hold any definition of the kind, and a misspelt one is not", async () => {
    const held = lines("define hero {", `  ${POINT}`, "  pts: { Point } = { { x = 1 } }", "}", "define hero.bob {", `  ${DECLARED}`, "  pts { { x = 1, declare zz = 2 } }", "}", "define hero.ann {}", "define team {", "  leader: hero = hero.bob", "}", "define team.red {}");
    const read = (at: string) => inEachMode(TYPES + held + inScene(`& print(team.red.leader.${at})`));
    expect([await read("p.yy"), await read("pts[1].zz")]).toEqual([silent, silent]);
    expect([await read("p.yz"), await read("pts[1].yy")]).toEqual([{ nonstrict: ["yz"], strict: ["yz"] }, { nonstrict: ["yy"], strict: ["yy"] }]);
  });

  test.each([
    ["an `override`", ["define hero.bob {}", "override hero.bob {", `  ${DECLARED}`, "}"]],
    ["a `replace`", ["define hero.bob {}", "replace hero.bob {", `  ${DECLARED}`, "}"]],
    ["an `override` of the kind", ["define hero.bob {}", "override hero {", `  ${DECLARED}`, "}"]],
    ["a definition above", ["define hero.kim {", `  ${DECLARED}`, "}", "define hero.bob as kim {", "  p { yy = 4 }", "}"]],
  ])("is known in both modes when it stands in %s", async (_, given) => {
    const text = TYPES + lines("define hero {", `  ${POINT}`, "}", ...given);
    expect(await inEachMode(text + inScene(...LOOSE_READS))).toEqual(silent);
  });

  test("is known through a function's variable, and not on a parameter of the kind", async () => {
    const functions = lines("function known()", "  local bob = hero.bob", "  print(bob.p.yy)", "end", "function unknown(h: hero)", "  print(h.p.yy)", "end");
    expect(await inEachMode(holding(POINT, DECLARED, "Go.") + functions)).toEqual({ nonstrict: ["yy"], strict: ["yy"] });
  });

  test.each([
    ["alone", "h.p.yy"],
    ["in a local", "h.p.yy, weapon.power"],
    ["beside another kind", "h.p.yy, weapon.power"],
  ])("is reported in `strict` on a parameter in a unit that reads no definition of the kind, %s", async (place, read) => {
    const body = place === "in a local" ? ["  local p = h.p", "  print(p.yy, weapon.power)"] : [`  print(${read})`];
    const text = holding(POINT, DECLARED, "Go.") + lines("function unknown(h: hero)", ...body, "end");
    expect(await inEachMode(text)).toEqual({ nonstrict: [], strict: [place === "in a local" ? "p.yy" : "h.p.yy"] });
  });

  test("is known where the definition is in another file", async () => {
    const other = { [OTHER]: TYPES + lines("define hero {", `  ${POINT}`, "}", "define hero.bob {", `  ${DECLARED}`, "}") };
    expect(await names(STRICT + inScene(...LOOSE_READS), other)).toEqual([]);
  });
});

describe("a name that was not declared stays reported (I-4895)", { timeout: LIMIT }, () => {
  test.each<[string, string, string, string, Record<string, string[]>]>([
    ["another definition", POINT, DECLARED, "hero.ann.p.yy", { nonstrict: ["yy"], strict: ["yy"] }],
    ["a misspelt name", POINT, DECLARED, "hero.bob.p.yz", { nonstrict: ["yz"], strict: ["yz"] }],
    ["a misspelt name in a list", "pts: { Point } = { { x = 1 } }", "pts { { x = 1, declare yy = 2 } }", "hero.bob.pts[1].yz", { nonstrict: ["yz"], strict: ["yz"] }],
    ["a misspelt name in a block", POINT, "p { declare more { zed = 1 } }", "hero.bob.p.more.zad", { nonstrict: ["zad"], strict: ["zad"] }],
    ["a misspelt name in another entry of a map", "points: { [string]: Point } = {}", "points { b { declare yy = 2 } }", "hero.bob.points.c.yz", { nonstrict: [], strict: ["hero.bob.points.c.yz"] }],
    ["a misspelt name in an entry that only the definition gives", "points: { [string]: Point } = {}", "points { b { declare yy = 2 } }", "hero.bob.points.b.yz", { nonstrict: [], strict: ["hero.bob.points.b.yz"] }],
  ])("%s", async (_, declared, given, read, expected) => {
    expect(await inEachMode(holding(declared, given, `Got {${read}}.`))).toEqual(expected);
  });

  test("another definition, where one table of a union has the name", async () => {
    const team = (at: string) => names(STRICT + TYPES + lines("define hero {", "  p: { x: number } | { y: number } = { x = 1 }", "}", "define hero.bob {", "  p { declare y = 2 }", "}", "define hero.ann {}", "define team {", "  leader: hero = hero.bob", "}", "define team.red {}") + inScene(`& print(${at})`));
    expect([await team("hero.ann.p.y"), await team("hero.bob.p.y"), await team("team.red.leader.p.y")]).toEqual([["hero.ann.p.y"], [], []]);
  });

  test("another definition, and what `new` makes from the kind, where the type may be a function", async () => {
    const read = (value: string, key: string) => names(STRICT + holding("p: Point | (() -> ()) = { x = 1 }", DECLARED, `& local held = ${value}`, `& if type(held.p) == "table" then print(held.p.${key}) end`));
    expect([await read("hero.bob", "yy"), await read("new hero.bob()", "yy")]).toEqual([[], []]);
    expect([await read("hero.ann", "yy"), await read("new hero.ann()", "yy"), await read("new hero()", "yy"), await read("hero.ann", "yz")]).toEqual([["held.p.yy"], ["held.p.yy"], ["held.p.yy"], ["held.p.yz"]]);
  });

  test.each([
    ["a table of the script", "p: Point = { x = 1 }", ["& local held: { read yy: any } = { yy = 1 }", "& held.yy = 2"], "held.yy"],
    ["a union of the script", "p: Point = { x = 1 }", ["& local held: { read yy: any } | { yy: number } = { yy = 1 }", "& held.yy = 2"], "held.yy"],
    ["an intersection that may be nil", "p: Point = { x = 1 }", ["& local held: ({ read yy: any } & { z: number })? = nil", "& if held then held.yy = 2 end"], "held.yy"],
    ["the written type itself", "p: { x: number } | { read yy: any } = { x = 1 }", ["& hero.bob.p.yy = 3"], "hero.bob.p.yy"],
  ])("a write to a read-only field of the same name in %s", async (_, declared, body, expected) => {
    expect(await names(STRICT + holding(declared, "p { declare yy = 2 }", "& print(hero.bob.p.yy)", ...body))).toEqual([expected]);
  });

  test.each([
    ["any", "3"],
    ["number", "3"],
    ["number", '"a"'],
  ])("a write to a read-only field of the type on a held definition: read yy: %s = %s", async (type, value) => {
    const text = (statement: string) => STRICT + lines("define hero {", `  p: { x: number } | { read yy: ${type} } = { x = 1 }`, "}", "define hero.bob {", "  p { declare yy = 2 }", "}", "define team {", "  leader: hero = hero.bob", "}", "define team.red {}") + inScene(statement);
    expect(await names(text(`& hero.bob.p.yy = ${value}`))).toEqual(["hero.bob.p.yy"]);
    expect(await names(text(`& team.red.leader.p.yy = ${value}`))).toEqual(["team.red.leader.p.yy"]);
    expect(await names(text("& print(team.red.leader.p.yy)"))).toEqual([]);
  });

  test("a read of a missing name where nothing is declared", async () => {
    const missing = ["& print((nil).yy)", "& local gone: nil = nil", "& print(gone.yy)", "& local either: { x: number } | { yy: number } = { x = 1 }", "& print(either.yy)"];
    expect(await names(STRICT + holding(POINT, DECLARED, "& print(hero.bob.p.yy)", ...missing))).toEqual(["(nil).yy", "gone.yy", "either.yy"]);
  });

  test("a write to a read-only field of the type", async () => {
    const text = holding("p: { read x: number } = { x = 1 }", DECLARED, "& hero.bob.p.yy = 3", "& hero.bob.p.x = 3");
    expect(await names(STRICT + text)).toEqual(["hero.bob.p.x"]);
  });
});

describe("a property with a declared name and its written type take each other's values (I-4895)", { timeout: LIMIT }, () => {
  const ALL = lines("  p: Point = { x = 1 }", "  points: { [string]: Point } = { a = { x = 1 } }", "  pts: { Point } = { { x = 1 } }");
  const GIVEN = lines("  p { declare yy = 2 }", "  points { a { declare yy = 2 } }", "  pts { { x = 1, declare yy = 2 } }");
  const text = (...body: string[]) => STRICT + TYPES + `define hero {\n${ALL}}\ndefine hero.bob {\n${GIVEN}}\ndefine hero.ann {}\n` + inScene(...body);

  test.each([
    ["a read", ["& local p: Point = hero.bob.p", "& local a: Point = hero.bob.points.a", "& local points: { [string]: Point } = hero.bob.points", "& local pts: { Point } = hero.bob.pts", "& print(p, a, points, pts)"]],
    ["a list of both", ["& local both = { hero.bob.p }", "& local points: { Point } = both", "& table.insert(points, hero.bob.p)", "& table.insert(hero.bob.pts, { x = 3 })"]],
    ["the definition as one of its kind", ["& local one: hero = hero.bob", "& local all: { hero } = { hero.bob, hero.ann }", "& print(one, all)"]],
    ["a write", ["& hero.bob.p = { x = 2 }", "& hero.bob.p = hero.ann.p", "& hero.bob.points.a = { x = 2 }", "& hero.bob.points.b = { x = 2 }", "& hero.bob.pts[1] = { x = 2 }", "& hero.bob.pts = { { x = 1 } }"]],
    ["a loop", ["& for key, point in hero.bob.points do print(key, point.x) end", "& for key, point in pairs(hero.bob.points) do print(key, point.x) end"]],
  ])("%s", async (_, body) => {
    expect(await reports(text(...body))).toEqual([]);
  });

  test("an entry of a map can be cleared, and one of a read-only map cannot be set", async () => {
    const points = (type: string, ...body: string[]) => STRICT + holding(`points: ${type} = {}`, "points { a { x = 1, declare yy = 2 } }", ...body);
    expect(await reports(points("{ [string]: Point }", "& hero.bob.points.a = nil", "& hero.ann.points.a = nil"))).toEqual([]);
    expect(await names(points("{ [string]: Point }", '& hero.bob.points.a = "a"', '& hero.bob.points.a = { x = "a" }', '& hero.ann.points.a = { x = "a" }'))).toEqual(['"a"', '{ x = "a" }', '{ x = "a" }']);
    expect(await names(points("{ read [string]: Point }", "& hero.bob.points.a = { x = 2 }", "& hero.ann.points.a = { x = 2 }"))).toEqual(["hero.bob.points.a", "hero.ann.points.a"]);
  });

  test.each([
    ["a value that may be `nil`", "Point", ["& local gone: Point? = nil", "& hero.NAME.points.a = gone"], []],
    ["a number that may be `nil`", "Point | number", ["& local count: number? = 1", "& hero.NAME.points.a = count"], []],
    ["a wrong table that may be `nil`", "Point", ["& local bad: { x: string }? = nil", "& hero.NAME.points.a = bad"], ["bad"]],
    ["`nil` where only the type of the entry is wanted", "Point", ["& local function f(x: typeof(hero.NAME.points.a)) print(x) end", "& f(nil)"], ["nil"]],
  ])("an entry with a declared name takes what any entry takes: %s", async (_, type, body, expected) => {
    const found = async (name: string) => reports(STRICT + holding(`points: { [string]: ${type} } = {}`, "points { a { x = 1, declare yy = 2 } }", ...body.map((line) => line.replace("NAME", name))));
    const [bob, ann] = [await found("bob"), await found("ann")];
    expect(bob.map((report) => report.split(":")[0])).toEqual(expected);
    expect(bob).toEqual(ann);
  });

  test.each(["{ [string]: Point }", '{ ["a" | "b"]: Point }'])("a map without the entry is taken where one with it is wanted: %s", async (type) => {
    const body = ["& local maps = { hero.bob.points }", "& table.insert(maps, hero.ann.points)", "& local function f(map: typeof(hero.bob.points)) print(map) end", "& f(hero.ann.points)", "& local bobs = { hero.bob }", "& table.insert(bobs, hero.ann)"];
    expect(await reports(STRICT + holding(`points: ${type} = {}`, "points { a { x = 1, declare yy = 2 } }", ...body))).toEqual([]);
  });

  test("a definition that declares nothing keeps the type as it is written", async () => {
    const text = STRICT + holding("p: Point = { x = 1, zz = 2 }", "p { x = 2 }", "Got {hero.bob.p.zz}.");
    expect(await names(text)).toEqual(["hero.bob.p.zz"]);
  });

  test.each([
    ["a list", ["& local bobs = { hero.bob.p }", "& table.insert(bobs, plain)", "& local all: { Point } = bobs", "& local function f(a: { typeof(hero.bob.p) }) print(a) end", "& f(all)"]],
    ["a map", ["& local function f(a: { [string]: typeof(hero.bob.p) }) print(a) end", "& local map: { [string]: Point } = {}", "& f(map)", "& map.a = hero.bob.p"]],
    ["a union", ["& local function f(a: typeof(hero.bob.p) | string) print(a) end", "& f(plain)", "& local either: Point | string = hero.bob.p", "& print(either)"]],
    ["an intersection", ["& local function f(a: typeof(hero.bob.p) & { z: number }) print(a.yy, a.z) end", "& local both: Point & { z: number } = { x = 1, z = 1 }", "& f(both)"]],
    ["a function's parameter", ["& local own: (typeof(hero.bob.p)) -> () = function(a: Point) print(a) end", "& local written: (Point) -> () = function(a: typeof(hero.bob.p)) print(a) end", "& own(plain)", "& written(hero.bob.p)"]],
    ["a function's result", ["& local own: () -> typeof(hero.bob.p) = function(): Point return plain end", "& local written: () -> Point = function(): typeof(hero.bob.p) return hero.bob.p end", "& print(own().yy, written().x)"]],
    ["a table with a metatable", ["& local meta = setmetatable({ x = 1 }, { __index = { q = 1 } })", "& local function f(a: typeof(hero.bob.w)) print(a) end", "& f(meta)"]],
  ])("in both directions in %s", async (_, body) => {
    const kinds = STRICT + TYPES + lines("define hero {", `  ${POINT}`, "  w: { x: number } = { x = 1 }", "}", "define hero.bob {", `  ${DECLARED}`, "  w { declare yy = 2 }", "}");
    expect(await reports(kinds + inScene("& local plain: Point = { x = 1 }", ...body, "& print(plain)"))).toEqual([]);
    expect(await names(kinds + inScene("& local function f(a: typeof(hero.bob.p)) print(a) end", '& f({ x = "a" })', "& f({ y = 1 })"))).toEqual(['"a"', "{ y = 1 }"]);
  });

  test.each<[string, string, string, string[], string[]]>([
    ["a map in a table", "o: { points: { [string]: Point } } = { points = {} }", "o { points { a { x = 1, declare yy = 2 } } }", ["& local held = { a = { x = 1 } }", "& hero.NAME.o.points = held"], []],
    ["a map in a list", "m: { { [string]: Point } } = {}", "m { { a { x = 1, declare yy = 2 } } }", ["& local held = { a = { x = 1 } }", "& hero.NAME.m[1] = held"], []],
    ["the type of a map", "m: { [string]: Point } = {}", "m { a { x = 1, declare yy = 2 } }", ["& local function f(map: typeof(hero.NAME.m)) print(map) end", "& local held = { a = { x = 1 } }", "& f(held)", "& local written: { a: Point, [string]: Point } = { a = { x = 1 } }", "& f(written)", "& local narrow: { a: { x: number }, [string]: Point } = { a = { x = 1 } }", "& f(narrow)"], []],
    ["a map of wrong tables", "m: { [string]: Point } = {}", "m { a { x = 1, declare yy = 2 } }", ["& local function f(map: typeof(hero.NAME.m)) print(map) end", "& local held: { [string]: { x: string } } = {}", "& f(held)"], ["held"]],
  ])("a table that has the entry is taken for %s as for a definition without the name", async (_, declared, given, body, expected) => {
    const found = async (name: string) => names(STRICT + holding(declared, given, ...body.map((line) => line.replaceAll("NAME", name))));
    expect(await found("bob")).toEqual(expected);
    expect(await found("ann")).toEqual(expected);
  });

  test("a map without the entry is one of a kind whose `override` and definition declare names in it", async () => {
    const kinds = (own: string) => STRICT + TYPES + lines("define hero {", `  ${POINT}`, "  points: { [string]: Point } = {}", "}", "override hero {", "  p { declare yy = 2 }", "  points { a { x = 1, declare yy = 2 } }", "}", "define hero.bob {", ...(own ? [own] : []), "}");
    for (const own of ["", "  points { a { x = 1, declare zz = 3 } }"]) {
      expect(await reports(kinds(own) + inScene("& local map: { [string]: Point } = {}", "& local one: hero = { p = { x = 1 }, points = map }", "& local two: hero = { p = { x = 1 }, points = {} }", "& print(one, two, hero.bob.points.a.yy)")), own).toEqual([]);
    }
  });

  test.each([
    ["the type of the map", "& local map: typeof(hero.bob.points) = {}", "& print(map)"],
    ["the type of the definition", "& local one: typeof(hero.bob) = { p = { x = 1 }, points = {} }", "& print(one)"],
    ["a list of the map", "& local list: { typeof(hero.bob.points) } = { {}, { b = { x = 1 } } }", "& print(list)"],
    ["a field with the map", "& local held: { points: typeof(hero.bob.points) } = { points = {} }", "& print(held)"],
  ])("an empty table is taken for %s", async (_, ...body) => {
    const text = STRICT + TYPES + lines("define hero {", `  ${POINT}`, "  points: { [string]: Point } = {}", "}", "define hero.bob {", "  points { a { x = 1, declare yy = 2 } }", "}");
    expect(await reports(text + inScene(...body))).toEqual([]);
  });

  test("a wrong value is still reported", async () => {
    expect(await names(text("& local s: string = hero.bob.p.x", '& hero.bob.p.x = "a"', '& hero.bob.p = { x = "a" }', "& print(s)"))).toEqual(["hero.bob.p.x", '"a"', '"a"']);
  });
});

describe("the editor's lists and types with a declared name (I-4895)", { timeout: LIMIT }, () => {
  const text = (at: string) => holding("p: { x: number } = { x = 1 }", DECLARED, `& print(${at})`);

  test("offer the name where it was declared", async () => {
    const offered = async (at: string) => Object.keys((await sparkdownCompletions(STRICT + text(at))).entries);
    expect(await offered("hero.bob.p.¦x")).toEqual(expect.arrayContaining(["x", "yy"]));
    expect(await offered("hero.ann.p.¦x")).not.toContain("yy");
  });

  test("show it in the type of the property", async () => {
    const typeAt = async (at: string) => {
      const answer = await askType(STRICT + text(at));
      return answer.status === "ok" ? answer.type : answer.status;
    };
    expect([await typeAt("hero.bob.¦p"), await typeAt("hero.ann.¦p"), await typeAt("hero.¦ann"), await typeAt("hero.bob.p.¦yy")]).toEqual(["{ x: number, yy: any }", "{ x: number }", "hero", "any"]);
  });
});

describe("an edit of the declared name (I-4895)", { timeout: LIMIT }, () => {
  const KIND = TYPES + lines("define hero {", `  ${POINT}`, "  points: { [string]: Point } = {}", "}");
  const BOB = lines("define hero.bob {", "  p { x = 1, yy = 2 }", "  points { b { x = 1, yy = 2 } }", "}");
  const READS = inScene("Got {hero.bob.p.yy}.", "Got {hero.bob.points.b.yy}.");

  test.each([
    ["in the same file", { [MAIN]: STRICT + READS + KIND + BOB }, MAIN],
    ["in another file", { [MAIN]: STRICT + READS, [OTHER]: KIND + BOB }, OTHER],
  ])("%s renews the warning", async (_, files, uri) => {
    const { edit, step } = livingSession(files);
    const isReported = async () => {
      const { found } = await step();
      return ["hero.bob.points.b.yy", "yy"].map((name) => found.some((report) => report.startsWith(`${name}: `)));
    };
    edit(uri, "  p { x = 1, yy", "  p { x = 1, declare yy");
    edit(uri, "b { x = 1, yy", "b { x = 1, declare yy");
    expect(await isReported()).toEqual([false, false]);
    edit(uri, "b { x = 1, declare yy", "b { x = 1, declare zz");
    expect(await isReported()).toEqual([true, false]);
    edit(uri, "  p { x = 1, declare yy", "  p { x = 1, declare zz");
    expect(await isReported()).toEqual([true, true]);
    edit(uri, "b { x = 1, declare zz", "b { x = 1, declare yy");
    edit(uri, "  p { x = 1, declare zz", "  p { x = 1, declare yy");
    expect(await isReported()).toEqual([false, false]);
  });
});
