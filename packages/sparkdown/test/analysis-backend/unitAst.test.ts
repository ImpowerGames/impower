import { readFileSync } from "node:fs";
import { afterAll, expect, test, vi } from "vitest";
import type { AnalysisProject } from "../../src/analysis-backend/contract";
import { encodeUnitAst, UNIT_AST_FORMAT, UNIT_AST_TAGS } from "../../src/analysis-backend/encodeUnitAst";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { luauFileUnit } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { AstExprFunction, AstExprGlobal, AstExprIndexName, AstExprSparkdownPicture, AstExprSparkdownRegex, AstStatBlock, AstStatExpr, AstStatSparkdownStore, visitAst, type AstExpr } from "../../src/compiler/typecheck/luau/Ast";
import { Location } from "../../src/compiler/typecheck/luau/Location";
import { toLuau } from "../luauSpelling";
import { analyzedState, DEADLINE, newCompiler } from "./analysisSession";

vi.setConfig({ testTimeout: 60000 });

const FILE = "inmemory:///snippet.sdm";
let project: AnalysisProject | undefined;
let version = 0;
const kinds = new Set<string>();
afterAll(() => project?.dispose());

const native = readFileSync(new URL("../../native/luau-analysis/unit-ast.cpp", import.meta.url), "utf8");

const SNIPPETS: Record<string, string> = {
  keys: `local accented: { ["é😀"]: number, ["plain"]: string } = { ["é😀"] = 1, plain = "x" }
local n: string = accented["é😀"]
accented["ü"] = 2`,
  literals: `local a, b, c, d, e = nil, true, 1.5, "s\\0\\255é😀", [[raw
text]]
local f = \`one {a} two {c}\`
local g = 0x1p4 + 1e308 * 10 - -0
local h: number = "wrong"`,
  tables: `local t = { 1, "two", three = 3, ["four"] = 4, [5] = { deep = true } }
t.three = "x"
t["four"] += 1
print(t.three, t:missing(), #t, -t[1], not t[1])
for i = 1, 10, 2 do print(i) end
for i = 1, 3 do continue end
for k, v in pairs(t) do if k then break end end`,
  control: `local x = math.random()
if x > 0.5 then x = 1 elseif x < 0.1 then x = 2 else x = "s" end
while x do x = nil end
repeat local y = x until y
do local z = if x then 1 elseif not x then "a" else nil end
local n: string = (x :: any) .. (1 + 2 \\ 3 % 4 ^ 5)
return x and 1 or 2, x == nil, x ~= 1`,
  functions: `local function vararg(self, a: number, ...: string): (number, ...string)
  return a, ...
end
@checked @native local function marked(x: number) return x end
@[deprecated { use = "other", reason = "old" }] local function old() end
const fixed: number = 1
const function constant() return fixed end
fixed = 2
local object = { count = 0 }
function object.make(x) return x end
function object:step(by: number): number self.count += by return self.count end
object:step("x")
old()
local shadow = 1
do local shadow = "s"; local use: number = shadow end
vararg(1, "a")
marked("no")
local generic = function<T, U...>(x: T, ...: U...): (T, U...) return x, ... end
generic(1, "x")
generic<<number>>("bad")`,
  types: `type Alias = { read name: string, write size: number, [string]: any, other: boolean? }
type List<T = number, U... = (string, boolean)> = { items: { T }, call: (U...) -> T }
export type Union = "a" | "b" | true | nil
type Both = { x: number } & { y: string }
type Fn = <T, U...>(first: T, U...) -> (T, ...number)
type Of = typeof(setmetatable({}, { __index = { z = 1 } }))
type Grouped = (string)
type Loop = { next: Loop?, value: number }
type Explicit = List<string, (number, ...boolean)>
local a: Alias = nil :: any
local s: number = a.name
local l: List = nil :: any
l.items = { "wrong" }
local u: Union = "c"
local b: Both = { x = 1, y = 2 }
local f: Fn = nil :: any
local loop: Loop = { value = "x" }
local o: Of = nil :: any
local z: string = o.z
local e: Explicit = l
local missing: Nowhere.Type = 1`,
  "type functions": `type function wrap(t)
  local made = types.newtable()
  made:setproperty(types.singleton("value"), t)
  return made
end
type function bad() error("no") end
local w: wrap<number> = { value = "x" }
local b: bad<> = 1`,
  recovery: `local a = = 1
local function f(x: ) return end
local t = { a = }
if then end
type T =
x +
return`,
};

const flat = (diagnostics: { kind: string; message: string; range: object }[]) => diagnostics.map(({ kind, message, range }) => ({ kind, message, range }));
const byPosition = (list: ReturnType<typeof flat>) =>
  [...list].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test.each(Object.keys(SNIPPETS))("a unit checks as upstream checks its text: %s", async (name) => {
  const text = `--!strict\n${SNIPPETS[name]}\n`;
  project ??= await createNodeAnalysisBackend().createProject({ mode: "strict" }, DEADLINE);
  version++;
  const { tree } = analyzedState(newCompiler({ [FILE]: text }), [FILE]).documents[0]!;
  const unit = luauFileUnit(text, tree);
  visitAst(unit.root, {
    visit(node) {
      kinds.add(node.kind);
      if (node instanceof AstExprFunction) for (const attribute of node.attributes) kinds.add(attribute.kind);
      return true;
    },
  });
  const update = await project.update(
    {
      projectVersion: version,
      documents: [{ module: FILE, version, source: toLuau(text, "divisions").text }],
      units: [{ name: "unit", version, source: FILE, mode: "strict", root: unit.root }],
    },
    DEADLINE,
  );
  expect(update.status, update.message).toBe("ok");
  const source = await project.check(FILE, DEADLINE);
  const checked = await project.checkUnits(DEADLINE);
  expect(checked.status, checked.message).toBe("ok");
  const typeErrors = source.diagnostics.filter(({ kind }) => kind !== "SyntaxError");
  expect(byPosition(flat(checked.units[0]!.diagnostics))).toEqual(byPosition(flat(typeErrors)));
  const handle = source.documents.find(({ module }) => module === FILE)!;
  for (const { begin } of unit.tokenRanges) {
    const documentPosition = { line: unit.lines[begin.line]!, column: begin.column };
    const [mine, theirs] = [
      await project.queryUnitType("unit", version, begin, undefined, DEADLINE),
      await project.queryType(handle, documentPosition, undefined, DEADLINE),
    ];
    expect([documentPosition, mine.type]).toEqual([documentPosition, theirs.type]);
  }
});

test("a string key reads its own characters and nothing after them", async () => {
  const p = (project ??= await createNodeAnalysisBackend().createProject({ mode: "strict" }, DEADLINE));
  for (let round = 0; round < 8; round++) {
    const text = `--!strict\nlocal t = { four = 4 }\nt["four"] += 1\nlocal filler${round} = "${"x".repeat(round)}"\n`;
    const { tree } = analyzedState(newCompiler({ [FILE]: text }), [FILE]).documents[0]!;
    version++;
    const unit = { name: "unit", version, source: FILE, mode: "strict" as const, root: luauFileUnit(text, tree).root };
    await p.update({ projectVersion: version, units: [unit] }, DEADLINE);
    await p.checkUnits(DEADLINE);
    expect((await p.queryUnitType("unit", version, { line: 2, column: 1 }, undefined, DEADLINE)).type).toBe("number");
  }
});

test("the snippets hold every Luau node a unit can hold", () => {
  const declarations = ["StatDeclareGlobal", "StatDeclareFunction", "StatDeclareExternType"];
  const sparkdown = ["AnyValue", "StringValue", "StoryTextValue", "NewValue"];
  const expected = UNIT_AST_TAGS.filter((tag) => ![...declarations, ...sparkdown, "Absent"].includes(tag));
  expect(expected.filter((tag) => !kinds.has(tag))).toEqual([]);
});

test("the encoder and the decoder number nodes and the format alike", () => {
  const tags = /enum class Tag : std::uint32_t \{([^}]*)\}/.exec(native)![1]!;
  expect(tags.split(",").map((tag) => tag.trim()).filter(Boolean)).toEqual([...UNIT_AST_TAGS, "Count"]);
  expect(native).toContain(`constexpr std::uint32_t kFormat = ${UNIT_AST_FORMAT};`);
});

test("a statement that was not lowered is refused, and an expression of Sparkdown's own is any", async () => {
  const at = new Location();
  expect(() => encodeUnitAst(new AstStatBlock(at, [new AstStatSparkdownStore(at, [], [], [], undefined)]))).toThrow("Unsupported unit AST node: SparkdownStore");
  const regex = new AstStatExpr(at, new AstExprSparkdownRegex(at, "a", "", { name: "", from: 0, to: 0, node: undefined }));
  expect(encodeUnitAst(new AstStatBlock(at, [regex])).length).toBeGreaterThan(0);
});

test("a picture with options is checked as the picture without them", () => {
  const at = new Location();
  const base = new AstExprIndexName(at, new AstExprGlobal(at, "image"), "mia", at, at.begin, ".");
  const picture = new AstExprSparkdownPicture(at, base, "mia", ["sad"], { name: "", from: 0, to: 0, node: undefined });
  const encoded = (expr: AstExpr) => encodeUnitAst(new AstStatBlock(at, [new AstStatExpr(at, expr)]));
  expect(encoded(picture)).toEqual(encoded(base));
});
