import { describe, expect, it } from "vitest";
import { askType } from "./luauCompletions";
import { inScene, ITEM, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;

const typeAt = async (marked: string, uri?: string): Promise<string> => {
  const answer = await askType(marked, uri);
  return answer.status === "ok" ? answer.type : answer.status;
};

const typesAt = async (cases: Record<string, string>): Promise<Record<string, string>> => {
  const found: Record<string, string> = {};
  for (const marked of Object.keys(cases)) found[marked] = await typeAt(cases[marked]!);
  return found;
};

const inFunction = (...body: string[]) => lines("function run(p: Point, scale: number?)", ...body.map((line) => `  ${line}`), "end", "type Point = { x: number, next: Point? }");

describe("the type at a place (I-4230)", () => {
  it.each([
    { store: "store gold: number = 5", above: "number" },
    { store: "store gold = 5", above: "any" },
  ])("is known above and below `$store`", async ({ store, above }) => {
    const reader = lines("function run()", "  return ¦gold", "end");
    const scene = inScene("& print(¦gold)");
    expect(
      await typesAt({
        "function, store above": lines(store, reader),
        "function, store below": lines(reader, store),
        "scene, store above": lines(store, scene),
        "scene, store below": lines(scene, store),
        "the function's own name": lines("function ¦run()", "  return gold", "end", store),
        "after an assignment": lines("function run()", "  gold = 1", "  return ¦gold", "end", store),
      }),
    ).toEqual({
      "function, store above": "number",
      "function, store below": above,
      "scene, store above": "number",
      "scene, store below": "number",
      "the function's own name": `() -> ${above}`,
      "after an assignment": "number",
    });
  }, LIMIT);

  it("is the type of a table key's value, not of the key", async () => {
    expect(
      await typesAt({
        number: inFunction("local t = { ¦hp = 3 }"),
        table: inFunction("local t = { ¦inner = { hp = 3 } }"),
        function: inFunction("local t = { ¦act = function(n: number) return n end }"),
      }),
    ).toEqual({ number: "number", table: "{ hp: number }", function: "(number) -> number" });
  }, LIMIT);

  it("is what a type's name stands for, not the type of the function around it", async () => {
    expect(
      await typesAt({
        parameter: lines("function run(p: ¦Point)", "end", "type Point = { x: number, next: Point? }"),
        local: inFunction("local q: ¦Point = p"),
        literals: lines('type Mode = "slow" | "fast"', "function run(m: ¦Mode)", "end"),
        kind: lines(ITEM, "function run(i: ¦item)", "end"),
      }),
    ).toEqual({ parameter: "{ next: Point?, x: number }", local: "{ next: Point?, x: number }", literals: '"fast" | "slow"', kind: "item" });
  }, LIMIT);

  it("is none for a type name that nothing declares", async () => {
    expect(
      await typesAt({
        name: lines("function run(p: ¦Missing)", "  return p.x", "end"),
        "name, not read": lines("function run(p: ¦Missing)", "end"),
        "in a table": lines("function run(p: { ¦Missing })", "end"),
        qualified: lines("function run(p: tools.¦Point)", "  return p.x", "end"),
        generic: lines("function run<T>(p: ¦T)", "end"),
        builtin: lines("function run(p: ¦string)", "end"),
      }),
    ).toEqual({ name: "none", "name, not read": "none", "in a table": "none", qualified: "none", generic: "T", builtin: "string" });
  }, LIMIT);

  it("is that of the function written there, where one name is declared twice", async () => {
    const file = (at: string) =>
      lines("local t = {}", "function f(a: number) return a end", "print(f)", "function t.g(a: number) return a end", "function f(a: string) return a end", "function t.g(a: string) return a end", "return t").replace(at, `¦${at}`);
    const types: Record<string, string> = {};
    for (const at of ["f(a: number", "f(a: string", "g(a: string"]) types[at] = await typeAt(file(at), "inmemory:///main.luau");
    expect(types).toEqual({ "f(a: number": "(number) -> number", "f(a: string": "(string) -> string", "g(a: string": "(string) -> string" });
  }, LIMIT);

  it("reaches the code below a statement that Sparkdown does not read", async () => {
    const file = lines("class Point", "  public x", "end", "local function run(f) f() end", "run(function ()", "  local kept = 1", "  print(¦kept)", "end)");
    expect(await typeAt(file, "inmemory:///main.luau")).toBe("number");
  }, LIMIT);

  it("finds a type's name in the scope where it stands, not in another one", async () => {
    const generics = (body: string) => lines("scene start", "  local function wrap<T>(x: T)", "    return x", "  end", ...body.split("\n"), "end");
    const aliases = (inside: string, outside: string) => lines("function run(a)", "  if a then", "    type Local = { x: number }", `    ${inside}`, "  end", `  ${outside}`, "end");
    expect(
      await typesAt({
        "another function's generic": generics("  local function broken(p: ¦T)\n    return p.x\n  end"),
        "its own generic": generics("  local function keep<U>(p: ¦U)\n    return p\n  end"),
        "its own generic, in the body": generics("  local function keep<U>(p: U)\n    local q: ¦U = p\n    return q\n  end"),
        "a block's alias, inside": aliases("local b: ¦Local = { x = 1 }", "return a"),
        "a block's alias, outside": aliases("print(a)", "local b: ¦Local = a"),
        "a scene's alias, in a story line": lines("scene start(p)", "  type Near = { x: number }", "  A {(p :: ¦Near).x}.", "end"),
        "a misspelt name, in a story line": lines("scene start(p)", "  type Near = { x: number }", "  A {(p :: ¦Naer).x}.", "end"),
        "a function type's own generic, in a local": lines("function run()", "  local f: <T>(x: T) -> ¦T = function(x) return x end", "end"),
        "a function type's own generic, in a parameter": lines("function run<U>(f: <T>(x: ¦T, y: U) -> T)", "end"),
        "a function's generic, in a parameter's function type": lines("function run<U>(f: <T>(x: T, y: ¦U) -> T)", "end"),
        "an unknown name beside a function type's generic": lines("function run(f: <T>(x: T) -> T, g: ¦T)", "end"),
        "an alias with a kind's name": lines(ITEM, "function run()", "  type item = { x: number }", "  local p: ¦item = { x = 1 }", "end"),
        "the kind beside such an alias": lines(ITEM, "function run()", "  type item = { x: number }", "end", "function other(p: ¦item)", "end"),
        "a generic, in another one's default": lines("type Pair<A, B = ¦A> = { first: A, second: B }"),
        "an alias, in a branch with `...`": lines("type Point = { x: number }", "scene start", "  branch inner(p: ¦Point, ...)", "    & print(p)", "  end", "end"),
      }),
    ).toEqual({
      "another function's generic": "none",
      "its own generic": "U",
      "its own generic, in the body": "U",
      "a block's alias, inside": "{ x: number }",
      "a block's alias, outside": "none",
      "a scene's alias, in a story line": "{ x: number }",
      "a misspelt name, in a story line": "none",
      "a function type's own generic, in a local": "T",
      "a function type's own generic, in a parameter": "T",
      "a function's generic, in a parameter's function type": "U",
      "an unknown name beside a function type's generic": "none",
      "an alias with a kind's name": "{ x: number }",
      "the kind beside such an alias": "item",
      "a generic, in another one's default": "A",
      "an alias, in a branch with `...`": "{ x: number }",
    });
  }, LIMIT);

  it("is that of the smallest name or operation", async () => {
    expect(
      await typesAt({
        parameter: inFunction("return ¦scale"),
        declared: lines("function run(¦n: number)", "end"),
        field: inFunction("return p.¦x"),
        operator: inFunction("return p.x ¦+ 1"),
        comparison: inFunction("return p.x ¦> 1"),
        "a parameter in a `typeof`": inFunction("local y: typeof(function(¦n: number) return n end) = nil :: any"),
        loop: inFunction("for ¦i, v in ipairs({ 'a' }) do", "end"),
        loopValue: inFunction("for i, ¦v in ipairs({ 'a' }) do", "end"),
        localFunction: inFunction("local function ¦twice(n: number) return n * 2 end"),
        keyword: inFunction("¦return p.x"),
        end: lines("function run()", "¦end"),
      }),
    ).toEqual({
      parameter: "number?",
      declared: "number",
      field: "number",
      operator: "number",
      comparison: "boolean",
      "a parameter in a `typeof`": "number",
      loop: "number",
      loopValue: "string",
      localFunction: "(number) -> number",
      keyword: "none",
      end: "none",
    });
  }, LIMIT);

  it("reaches the parameters of a scene and a branch", async () => {
    const flows = lines(ITEM, "scene start(p: item)", "  & print(p)", "  branch inner(k: number, z: string)", "    & print(k)", "  end", "  branch open(v: number, ...)", "    & print(v)", "  end", "end");
    const at = (name: string) => flows.replace(`${name}:`, `¦${name}:`);
    expect(await typesAt({ scene: at("p"), branch: at("k"), "branch, second": at("z"), "branch, before `...`": at("v") })).toEqual({
      scene: "item",
      branch: "number",
      "branch, second": "string",
      "branch, before `...`": "number",
    });
  }, LIMIT);

  it.each([STRICT, ""])("reaches the expressions of a story line, after `%s`", async (mode) => {
    const scene = (...body: string[]) => lines(mode, ITEM, "store gold = 5", inScene("local sword = new item()", ...body));
    expect(
      await typesAt({
        local: scene("The blade {¦sword}."),
        field: scene("The blade {sword.¦sharpness}."),
        kind: scene("The blade {¦item.sword.sharpness}."),
        definition: scene("The blade {item.¦sword.sharpness}."),
        "definition's field": scene("The blade {item.sword.¦sharpness}."),
        operator: scene("The blade {sword.sharpness ¦+ item.sword.sharpness}."),
        store: scene("You have {¦gold}."),
        "second braces": scene("One {gold}, two {¦sword}."),
        dialogue: scene("HERO: I have {sword.¦sharpness}."),
        "in a story `if`": scene("if gold > 2 then", "  You have {¦gold}.", "end"),
        call: scene("You have {¦tostring(gold)}."),
        "beside the braces": scene("The ¦blade {sword}."),
        "an unfinished member's object": scene("The blade {¦sword.}."),
      }),
    ).toEqual({
      local: "item",
      field: "number",
      kind: "typeof(item)",
      definition: "item",
      "definition's field": "number",
      operator: "number",
      store: "number",
      "second braces": "item",
      dialogue: "number",
      "in a story `if`": "number",
      call: "<T>(T) -> string",
      "beside the braces": "none",
      "an unfinished member's object": "item",
    });
  }, LIMIT);

  it("covers the name that a story line's range is given for", async () => {
    const answer = await askType(inScene("local sword = 1", "The blade {¦sword + 1}."));
    expect(answer).toMatchObject({ status: "ok", range: { start: { line: 2, character: 13 }, end: { line: 2, character: 18 } } });
  }, LIMIT);

  it("is `any` on a misspelt definition name, whose warning stays", async () => {
    const misspelt = (line: string) => lines(ITEM, inScene(line));
    const swrd = `swrd: ${coded("undeclared-key-with-match", { property: "swrd", table: "item", match: "sword" })}`;
    for (const line of ["Got {item.¦swrd}.", "Got {item.¦swrd.sharpness}.", "Got {new item.¦swrd()}.", "Got {item.¦swrd}, {item.sword.}."]) {
      expect(await typeAt(misspelt(line)), line).toBe("any");
      expect(await reports(misspelt(line.replace("¦", ""))), line).toContain(swrd);
    }
    expect((await reports(misspelt("Got {item.swrd}."))).length).toBe(1);
  }, LIMIT);

  it("shows no name that Sparkdown or the checker makes up", async () => {
    const places = ["local ¦a = item", "local ¦b = new item()", "local ¦c = new item.sword { sharpness = 2 }", "local ¦d = { item.sword, new item() }", "local ¦e = function(x) return x.y.z end"];
    for (const place of places) {
      const type = await typeAt(lines(ITEM, "function run()", `  ${place}`, "end"));
      expect(type, place).not.toMatch(/\*|[\x00-\x1f]|\bnone\b/);
    }
  }, LIMIT);
});
