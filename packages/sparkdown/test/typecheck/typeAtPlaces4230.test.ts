import { describe, expect, it } from "vitest";
import { askType } from "./luauCompletions";
import { inScene, ITEM, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const typeAt = async (marked: string): Promise<string> => {
  const answer = await askType(marked);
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

  it("is that of the smallest name or operation", async () => {
    expect(
      await typesAt({
        parameter: inFunction("return ¦scale"),
        declared: lines("function run(¦n: number)", "end"),
        field: inFunction("return p.¦x"),
        operator: inFunction("return p.x ¦+ 1"),
        comparison: inFunction("return p.x ¦> 1"),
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
    const swrd = "swrd: Key `swrd` not found in table `item`. Did you mean `sword`?";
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
