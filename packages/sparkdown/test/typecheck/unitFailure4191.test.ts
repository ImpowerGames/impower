import { afterEach, describe, expect, it } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ProgramTypeChecks, type TypeCheckOutcome } from "../../src/typecheck/ProgramTypeChecks";
import { AnalysisSession, disposeAnalyses, newCompiler, URI } from "../analysis-backend/analysisSession";
import { HeldAnalysis } from "./heldAnalysis";

const LIMIT = 240_000;
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
  await disposeAnalyses();
});

const nested = (depth: number) => "{ a = ".repeat(depth) + "1" + " }".repeat(depth);
const TOO_DEEP = `local deep = ${nested(150)}`;
const LONG_CHAIN = Array.from({ length: 600 }, (_, i) => `type T${i} = { a: ${i ? `T${i - 1}` : "number"} }`).join("\n  ");
const REASON = "the type checker failed: Internal recursion counter limit exceeded in TypeSimplifier::simplify";
const SCENE_FAILED = `The types in this scene could not be checked, because ${REASON}`;
const BRANCH_FAILED = `The types in this branch could not be checked, because ${REASON}`;
const FILE_FAILED = `The types in this file could not be checked, because the type checker failed on its functions and its code outside scenes and branches: Internal recursion counter limit exceeded in TypeSimplifier::simplify`;
const DEFINITION_FAILED = `The types in this definition could not be checked, because ${REASON}`;
const FUNCTION_FAILED = `The types in this function could not be checked, because ${REASON}`;
const FUNCTIONS_FAILED = `The types in these functions could not be checked, because ${REASON}`;
const DEFINITIONS_FAILED = `The types in these definitions could not be checked, because ${REASON}`;
const MISTAKE = `local n: number = "x"`;
const mistakeAt = (line: number) => `${line}:20-${line}:23 TypeMismatch: Expected this to be 'number', but got 'string'`;

const scene = (name: string, ...lines: string[]) => [`scene ${name}`, ...lines.map((line) => `  ${line}`), "end"];
const func = (name: string, ...lines: string[]) => [`function ${name}()`, ...lines.map((line) => `  ${line}`), "end"];
const failingDefinition = (define: string) => [`${define} hero {`, "  plain = 1", "  go: any = function()", `    ${TOO_DEEP}`, "  end", "}"];
const failingFunctions = (define: string, ...names: string[]) => [`${define} hero {`, ...names.flatMap((name) => [`  function ${name}()`, `    ${TOO_DEEP}`, "  end"]), "}"];
const mistakenDefinition = ["& define foe {", `  size: number = "x"`, "}"];

function start(source: string[], mode = "strict") {
  const held = new HeldAnalysis();
  const checks = new ProgramTypeChecks(held.backend, { checkDeadlineMs: 60_000, queryWaitMs: 60_000, completionWaitMs: 60_000 });
  live.push(checks);
  const compiler = newCompiler({ [URI]: ["---", `typecheck: ${mode}`, "---", ...source, ""].join("\n") });
  return { held, checks, compiler };
}

function edit(compiler: SparkdownCompiler, line: number, text: string) {
  const document = compiler.documents.get(URI)!;
  const end = { line, character: document.getLineText(line).replace(/\n$/, "").length };
  compiler.updateDocument({
    textDocument: { uri: URI, version: document.version + 1 },
    contentChanges: [{ range: { start: { line, character: 0 }, end }, text }],
  });
}

const check = (checks: ProgramTypeChecks, compiler: SparkdownCompiler, uri = URI) =>
  checks.check(compiler.validation.typeCheckRequest(compiler.compile({ textDocument: { uri } }).program)!);

const shown = (outcome: TypeCheckOutcome) =>
  outcome.status === "checked"
    ? Object.values(outcome.diagnostics).flatMap((list) =>
        list.map(({ range: { start, end }, code, message }) => `${start.line}:${start.character}-${end.line}:${end.character} ${code}: ${message}`),
      )
    : [outcome.status];

const counts = (outcome: TypeCheckOutcome) => {
  const { checkedUnits, reusedUnits } = (outcome.status === "checked" && outcome.stats) || {};
  return { checkedUnits, reusedUnits };
};

const at = (version: number, line: number, character: number) => ({
  program: URI,
  textDocument: { uri: URI, version },
  position: { line, character },
});

describe("an internal error of the type checker (I-4191)", () => {
  it("costs only the scene it happened in, which says so on its header", async () => {
    const { checks, compiler } = start([...scene("broken", TOO_DEEP, MISTAKE), ...scene("other", MISTAKE)]);
    expect(shown(await check(checks, compiler))).toEqual([`3:0-3:12 TypecheckUnavailable: ${SCENE_FAILED}`, mistakeAt(8)]);
  }, LIMIT);

  it("costs only the branch it happened in", async () => {
    const { checks, compiler } = start(["scene start", `  ${MISTAKE}`, "  branch broken", `    ${TOO_DEEP}`, "  end", "end"]);
    expect(shown(await check(checks, compiler))).toEqual([
      mistakeAt(4),
      `5:2-5:15 TypecheckUnavailable: ${BRANCH_FAILED}`,
    ]);
  }, LIMIT);

  it("leaves the checker in order: the same error again, then the text put right, with no reset", async () => {
    const { held, checks, compiler } = start([...scene("broken", TOO_DEEP), ...scene("other", MISTAKE)]);
    const failed = `3:0-3:12 TypecheckUnavailable: ${SCENE_FAILED}`;
    expect(shown(await check(checks, compiler))).toEqual([failed, mistakeAt(7)]);

    edit(compiler, 4, `  local deeper = ${nested(160)}`);
    const again = await check(checks, compiler);
    expect(shown(again)).toEqual([failed, mistakeAt(7)]);
    expect(counts(again)).toEqual({ checkedUnits: 1, reusedUnits: 3 });

    edit(compiler, 7, "  local n: number = 1");
    const elsewhere = await check(checks, compiler);
    expect(shown(elsewhere)).toEqual([failed]);
    expect(counts(elsewhere)).toEqual({ checkedUnits: 1, reusedUnits: 3 });

    edit(compiler, 4, `  ${MISTAKE}`);
    const repaired = await check(checks, compiler);
    expect(shown(repaired)).toEqual([mistakeAt(4)]);
    expect(counts(repaired)).toEqual({ checkedUnits: 1, reusedUnits: 3 });
    expect(await checks.typeAt(at(4, 4, 8))).toMatchObject({ status: "ok", type: "number" });
    expect(held.started).toBe(1);
    expect(held.count("reset")).toBe(0);
  }, LIMIT);

  it.each([
    ["in the simplifier, in a scene", TOO_DEEP, "local inScene = 1"],
    ["in the solver, in a scene", LONG_CHAIN, "local inScene = 1"],
    ["in the simplifier, in a function", TOO_DEEP, "local inFunction = 1"],
    ["in the solver, in a function", LONG_CHAIN, "local inFunction = 1"],
  ])("leaves a checker that answers as a new one does: %s", async (_place, broken, place) => {
    const session = await AnalysisSession.start(
      [
        "---",
        "typecheck: strict",
        "---",
        "store held: { name: string }? = nil",
        "type function optional(t)",
        "  return types.unionof(t, types.singleton(nil))",
        "end",
        "type Pair<A, B...> = { first: A, rest: (B...) -> Pair<A, B...>? }",
        ...func("pick", "local inFunction = 1", "local pair: Pair<number, string>? = nil", "return pair"),
        ...scene("one", "local inScene = 1", 'local wrong: optional<number> = "x"', "local pair = pick()"),
        ...scene("two", "local n = if held then held.name else 1", "local pair = pick()", 'local m: number = pair and pair.first or "x"'),
        "",
      ].join("\n"),
    );
    const { warm: before } = await session.edit("local wrong:", "local  wrong:");
    expect(before.diagnostics[URI]!.length).toBeGreaterThan(1);
    for (const [find, replacement] of [[place, broken], ["local n =", "local  n ="], [broken, place]] as const) {
      const { warm, fresh } = await session.edit(find, replacement);
      expect(warm.diagnostics).toEqual(fresh.diagnostics);
      expect(warm.types).toEqual(fresh.types);
      expect(warm.diagnostics[URI]!.some((shown) => shown.includes("TypecheckUnavailable"))).toBe(replacement !== place);
    }
  }, LIMIT);

  it("in the functions of a file leaves its scenes unchecked until they can be, and says it once", async () => {
    const { held, checks, compiler } = start([...func("broken", "local deep = 1", "return 1"), ...scene("start", "local s: string = broken()"), ...scene("other", MISTAKE)]);
    const good = ["8:20-8:28 TypeMismatch: Expected this to be 'string', but got 'number'", mistakeAt(11)];
    expect(shown(await check(checks, compiler))).toEqual(good);

    edit(compiler, 4, `  ${TOO_DEEP}`);
    const failed = [`3:0-3:17 TypecheckUnavailable: ${FILE_FAILED}`];
    const broken = await check(checks, compiler);
    expect(shown(broken)).toEqual(failed);
    expect(counts(broken)).toEqual({ checkedUnits: 1, reusedUnits: 1 });

    edit(compiler, 11, `  local m: number = "x"`);
    const edited = await check(checks, compiler);
    expect(shown(edited)).toEqual(failed);
    expect(counts(edited)).toEqual({ checkedUnits: 0, reusedUnits: 2 });

    edit(compiler, 4, "  local deep = 1");
    const repaired = await check(checks, compiler);
    expect(shown(repaired)).toEqual(good);
    expect(counts(repaired)).toEqual({ checkedUnits: 3, reusedUnits: 1 });
    expect(held.started).toBe(1);
    expect(held.count("reset")).toBe(0);
  }, LIMIT);

  it("in the functions of a file leaves no first value of a store behind (I-4264)", async () => {
    const { held, checks, compiler } = start([
      "store gold = 5",
      "store bag = { hp = 1 }",
      ...func("broken", "local deep = 1"),
      ...scene("start", "gold = false", "gold = 7", "bag.mp = 1"),
    ]);
    const mismatch = (range: string, expected: string, got: string) => `${range} TypeMismatch: Expected this to be '${expected}', but got '${got}'`;
    expect(shown(await check(checks, compiler))).toEqual([mismatch("9:9-9:14", "number", "boolean")]);

    edit(compiler, 6, `  ${TOO_DEEP}`);
    expect(shown(await check(checks, compiler))).toEqual([`3:0-3:14 TypecheckUnavailable: ${FILE_FAILED}`]);

    edit(compiler, 3, "store gold = true");
    expect(shown(await check(checks, compiler))).toEqual([`3:0-3:17 TypecheckUnavailable: ${FILE_FAILED}`]);

    edit(compiler, 6, "  local deep = 1");
    const repaired = [mismatch("10:9-10:10", "boolean", "number")];
    expect(shown(await check(checks, compiler))).toEqual(repaired);

    edit(compiler, 11, `  ${TOO_DEEP}`);
    expect(shown(await check(checks, compiler))).toEqual([`8:0-8:11 TypecheckUnavailable: ${SCENE_FAILED}`]);

    edit(compiler, 11, "  bag.mp = 1");
    expect(shown(await check(checks, compiler))).toEqual(repaired);
    expect(held.count("reset")).toBe(0);
  }, LIMIT);

  it("in one file leaves the scenes of another checked", async () => {
    const other = "inmemory:///other.sd";
    const { checks } = start([]);
    const compiler = newCompiler({
      [URI]: ["---", "typecheck: strict", "---", "include other.sd", ...func("broken", TOO_DEEP), ...scene("start", MISTAKE), ""].join("\n"),
      [other]: ["---", "typecheck: strict", "---", ...scene("elsewhere", MISTAKE), ""].join("\n"),
    });
    const outcome = await check(checks, compiler);
    const list = (uri: string) => (outcome.status === "checked" ? (outcome.diagnostics[uri] ?? []).map(({ code }) => code) : [outcome.status]);
    expect(list(URI)).toEqual(["TypecheckUnavailable"]);
    expect(list(other)).toEqual(["TypeMismatch"]);
  }, LIMIT);

  it("answers no type and no completions in what it left unchecked, and keeps the rest", async () => {
    const { held, checks, compiler } = start([...scene("broken", TOO_DEEP, "local b = 1"), ...scene("other", "local n = 1")]);
    await check(checks, compiler);
    expect(await checks.typeAt(at(1, 5, 8))).toEqual({ status: "none" });
    expect(await checks.completionsAt(at(1, 5, 12))).toEqual({ status: "none" });
    expect(await checks.typeAt(at(1, 8, 8))).toMatchObject({ status: "ok", type: "number" });
    expect(held.count("check-units")).toBe(1);

    const skipped = start([...func("broken", TOO_DEEP), ...scene("start", "local n = 1")]);
    await check(skipped.checks, skipped.compiler);
    expect(await skipped.checks.typeAt(at(1, 7, 8))).toEqual({ status: "none" });
    expect(await skipped.checks.completionsAt(at(1, 7, 12))).toEqual({ status: "none" });
    expect(skipped.held.count("check-units")).toBe(1);
  }, LIMIT);

  it("is not what Luau's own time limit is, which still ends the whole check", async () => {
    const { held, checks, compiler } = start([...scene("start", MISTAKE), ...scene("other", MISTAKE)]);
    held.nativeSeconds = 0;
    const slow = await check(checks, compiler);
    expect(slow).toMatchObject({ status: "unavailable", message: "Types could not be checked, because the check took longer than 60 seconds" });

    held.nativeSeconds = undefined;
    edit(compiler, 4, "  local n: number = 1");
    expect(shown(await check(checks, compiler))).toEqual([mistakeAt(7)]);
  }, LIMIT);

  it("is not shown in a file that turned the checker off", async () => {
    const other = "inmemory:///other.sd";
    const { checks } = start([]);
    const compiler = newCompiler({
      [URI]: ["---", "typecheck: strict", "---", "include other.sd", ...scene("start", MISTAKE), ""].join("\n"),
      [other]: ["---", "typecheck: nocheck", "---", ...scene("broken", TOO_DEEP), ""].join("\n"),
    });
    expect(shown(await check(checks, compiler))).toEqual([mistakeAt(5)]);
  }, LIMIT);

  it.each<[string, string[], string[]]>([
    [
      "a definition of its own",
      [...failingDefinition("define"), ...scene("start", MISTAKE)],
      [mistakeAt(10), `3:0-3:13 TypecheckUnavailable: ${DEFINITION_FAILED}`],
    ],
    [
      "a definition in a function",
      [...func("make", "local k = 1", ...failingDefinition("define")), ...scene("start", MISTAKE)],
      [mistakeAt(13), `7:4-7:24 TypecheckUnavailable: ${DEFINITION_FAILED}`],
    ],
    [
      "a definition in a scene",
      [...scene("start", ...failingDefinition("& define"), `& ${MISTAKE}`), ...scene("other", MISTAKE)],
      ["10:22-10:25 TypeMismatch: Expected this to be 'number', but got 'string'", mistakeAt(13), `6:4-6:24 TypecheckUnavailable: ${DEFINITION_FAILED}`],
    ],
    [
      "two definitions in a scene, checked together",
      [...scene("start", ...mistakenDefinition, ...failingDefinition("& define")), ...scene("other", MISTAKE)],
      [mistakeAt(15), `5:4-5:22 TypecheckUnavailable: ${DEFINITIONS_FAILED}`],
    ],
    [
      "a definition whose scene failed, which is named once",
      [...scene("start", `& ${TOO_DEEP}`, ...mistakenDefinition), ...scene("other", MISTAKE)],
      [`3:0-3:11 TypecheckUnavailable: ${SCENE_FAILED}`, mistakeAt(10)],
    ],
  ])("in the written types of a definition is shown at that definition: %s", async (_place, source, expected) => {
    const { checks, compiler } = start(source);
    expect(shown(await check(checks, compiler))).toEqual(expected);
  }, LIMIT);

  it.each<[string, string[], string[]]>([
    [
      "a definition of its own",
      [...failingFunctions("define", "go"), ...scene("start", MISTAKE)],
      [mistakeAt(9), `4:2-4:15 TypecheckUnavailable: ${FUNCTION_FAILED}`],
    ],
    [
      "a definition with another function, which is still checked",
      ["define hero {", "  function go()", `    ${TOO_DEEP}`, "  end", "  function stay()", `  ${MISTAKE}`, "  end", "}", ...scene("start", MISTAKE)],
      [mistakeAt(12), `4:2-4:15 TypecheckUnavailable: ${FUNCTION_FAILED}`, mistakeAt(8)],
    ],
    [
      "a definition in a function",
      [...func("make", ...failingFunctions("define", "go")), ...scene("start", MISTAKE)],
      [mistakeAt(11), `5:4-5:17 TypecheckUnavailable: ${FUNCTION_FAILED}`],
    ],
    [
      "a definition in a scene, whose functions are checked together",
      [...scene("start", ...failingFunctions("& define", "go", "stay")), ...scene("other", MISTAKE)],
      [mistakeAt(14), `5:4-5:17 TypecheckUnavailable: ${FUNCTIONS_FAILED}`],
    ],
    [
      "a definition whose scene failed, which is named once",
      [...scene("start", `& ${TOO_DEEP}`, ...failingFunctions("& define", "go")), ...scene("other", MISTAKE)],
      [`3:0-3:11 TypecheckUnavailable: ${SCENE_FAILED}`, mistakeAt(12)],
    ],
    [
      "a definition whose function reads another definition, which is named once",
      [...["define item {", "  uses = 1", "}"], ...["define pack {", "  size = function()", `    local deep = ${nested(150).replace("1", "item.uses")}`, "    return deep", "  end", "}"], ...scene("start", MISTAKE)],
      [mistakeAt(13), `7:2-7:19 TypecheckUnavailable: ${FUNCTION_FAILED}`],
    ],
    [
      "a function whose property has a type, in a definition in a function, which is named once",
      ["define hero {", "  greet()", "    define middle {", "      go: any = function()", `        ${TOO_DEEP}`, "      end", "    }", "  end", "}", ...scene("start", MISTAKE)],
      [mistakeAt(13), `6:6-6:26 TypecheckUnavailable: ${DEFINITION_FAILED}`],
    ],
  ])("in a function of a definition is shown at that function: %s", async (_place, source, expected) => {
    const { checks, compiler } = start(source);
    expect(shown(await check(checks, compiler))).toEqual(expected);
  }, LIMIT);

  describe.each(["strict", "nonstrict"])("is named once when several checks of the same text fail, in %s (I-4344)", (mode) => {
    const read = nested(150).replace("1", "item.uses");
    const item = ["define item {", "  uses = 1", "}"];
    const npc = ["define npc {", "  greet: () -> string = function()", "    return 'a'", "  end", "  size: number = 1", "}"];
    const property = (head: string, deep: string, tail = "") => [`  ${head}function()`, `    local deep = ${deep}`, "    return 'hi'", `  end${tail}`];
    const size = `  size = tostring(${read})`;
    const unavailable = (range: string, message: string) => `${range} TypecheckUnavailable: ${message}`;
    const readFailed = (line: number) => unavailable(`${line}:2-${line}:${size.length}`, `The properties read here could not be checked, because ${REASON}`);

    it.each<[string, string[], string[]]>([
      [
        "a function with a written type that reads another definition",
        [...item, "define npc {", ...property("greet: () -> string = ", read), "}"],
        [unavailable("6:0-6:12", DEFINITION_FAILED)],
      ],
      [
        "a called function with a written type that reads another definition",
        [...item, "define npc {", ...property("greet: any = (", read, ")()"), "}"],
        [unavailable("6:0-6:12", DEFINITION_FAILED)],
      ],
      [
        "a value with a written type that reads another definition",
        [...item, "define npc {", size.replace("size", "size: any"), "}"],
        [unavailable("6:0-6:12", DEFINITION_FAILED)],
      ],
      [
        "two definitions, each named for its own failure",
        [...item, ...["npc", "foe"].flatMap((name) => [`define ${name} {`, ...property("greet: () -> string = ", read), "}"])],
        [unavailable("6:0-6:12", DEFINITION_FAILED), unavailable("12:0-12:12", DEFINITION_FAILED)],
      ],
      [
        "a typed function in a definition in a scene",
        [...item, "scene start", "& define npc {", ...property("greet: () -> string = ", read), "}", "end"],
        [unavailable("8:2-8:34", DEFINITION_FAILED)],
      ],
      [
        "a function for a property its kind declares, beside a wrong value",
        [...item, ...npc, "define npc.bob {", ...property("greet = ", read), '  size = "x"', "}"],
        [unavailable("13:2-13:20", FUNCTION_FAILED)],
      ],
      [
        "a typed function for a property its kind declares, beside a wrong value, which is still shown",
        [...item, ...npc, "define npc.bob {", ...property("greet: () -> string = ", read), '  size = "x"', "}"],
        [unavailable("12:0-12:16", DEFINITION_FAILED), "17:9-17:12 TypeMismatch: Expected this to be 'number', but got 'string'"],
      ],
      [
        "a function in an override",
        [...npc, "override npc {", ...property("greet = ", nested(150)), "}"],
        [unavailable("10:2-10:20", FUNCTION_FAILED)],
      ],
      [
        "a function for a declared property in a scene that failed",
        [...npc, "scene start", `& ${TOO_DEEP}`, "& define npc.bob {", ...property("greet = ", nested(150)), "}", "end"],
        [unavailable("9:0-9:11", SCENE_FAILED)],
      ],
      [
        "a function that holds a definition with written types",
        ["define hero {", "  go = function()", `    ${TOO_DEEP}`, "    define inner {", "      size: number = 1", "    }", "  end", "}"],
        [unavailable("4:2-4:17", FUNCTION_FAILED)],
      ],
      [
        "a function inside a value that reads another definition",
        [...item, "define npc {", "  size = tostring(", ...property("", read), "  )", "}"],
        [unavailable("8:2-8:12", FUNCTION_FAILED)],
      ],
      [
        "a typed function and a read outside it, which both failed",
        [...item, "define npc {", ...property("greet: () -> string = ", nested(150)), size, "}"],
        [unavailable("6:0-6:12", DEFINITION_FAILED), readFailed(11)],
      ],
      [
        "a typed function and a read between typed properties in a scene, which both failed",
        [...item, "scene start", "& define npc {", ...property("greet: () -> string = ", nested(150)), size, "  last: number = 1", "}", "end"],
        [unavailable("8:2-8:34", DEFINITION_FAILED), readFailed(12)],
      ],
    ])("%s", async (_what, source, expected) => {
      const { checks, compiler } = start(source, mode);
      expect(shown(await check(checks, compiler))).toEqual(expected);
    }, LIMIT);
  });

  it("where a definition's properties are read costs only that place", async () => {
    const property = `  size = tostring(${nested(150).replace("1", "item.uses")})`;
    const { checks, compiler } = start([
      ...["define item {", "  uses = 1", "}"],
      ...["define pack {", property, "}"],
      ...scene("start", MISTAKE),
    ]);
    expect(shown(await check(checks, compiler))).toEqual([
      mistakeAt(10),
      `7:2-7:${property.length} TypecheckUnavailable: The properties read here could not be checked, because ${REASON}`,
    ]);
  }, LIMIT);

  it("in a .luau file is shown on its first line", async () => {
    const uri = "inmemory:///main.luau";
    const { checks } = start([]);
    const compiler = newCompiler({ [uri]: ["--!strict", "local a = 1", TOO_DEEP, ""].join("\n") });
    expect(shown(await check(checks, compiler, uri))).toEqual([
      `0:0-0:9 TypecheckUnavailable: The types in this file could not be checked, because ${REASON}`,
    ]);
  }, LIMIT);
});
