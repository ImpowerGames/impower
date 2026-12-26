import { afterEach, describe, expect, test, vi } from "vitest";
import type { AnalysisProject, AnalysisUnit } from "../../src/analysis-backend/contract";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { sparkdownUnits } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { SparkdownAnalysis, type SparkdownAnalysisResult } from "../../src/compiler/typecheck/bridge/SparkdownAnalysis";
import { AstStatBlock, AstStatSparkdownStore } from "../../src/compiler/typecheck/luau/Ast";
import { analyzedState, DEADLINE, disposeAnalyses, line, newAnalysis, newCompiler, observe, URI, type Analyzed } from "./analysisSession";

vi.setConfig({ testTimeout: 60000 });
const projects: AnalysisProject[] = [];
afterEach(async () => {
  await disposeAnalyses();
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
});

const SOURCE = `---
typecheck: strict
---

function greet(name: string): string
  return "Hi " .. name
end

scene alpha
  local label: number = greet("Alpha")
end

scene beta
  local total: string = 1
end
`;
const WARNINGS = [
  "9:24-9:38 TypeMismatch: Expected this to be 'number', but got 'string'",
  "13:24-13:25 TypeMismatch: Expected this to be 'string', but got 'number'",
];

const stateOf = (text: string, version = 1): Analyzed => {
  const state = analyzedState(newCompiler({ [URI]: text }), [URI]);
  return { ...state, documents: state.documents.map((document) => ({ ...document, version })) };
};
const newProject = async () => {
  const project = await createNodeAnalysisBackend().createProject({ mode: "nonstrict" }, DEADLINE);
  projects.push(project);
  return project;
};
const beforeCalling = (project: AnalysisProject, operation: "update" | "checkUnits", run: () => void): AnalysisProject =>
  new Proxy(project, {
    get(target, key) {
      if (key === operation) run();
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
function unitsOf(text: string, version: number): AnalysisUnit[] {
  const { tree } = stateOf(text).documents[0]!;
  const { prelude, flows } = sparkdownUnits(tree, text);
  return [
    { name: "prelude", version, source: URI, mode: "strict", root: prelude.root },
    ...flows.map((flow, index): AnalysisUnit => ({ name: `flow${index}`, version, source: URI, mode: "strict", prelude: "prelude", root: flow.root })),
  ];
}

describe("a tree is read the same into memory that an earlier tree used", () => {
  test("a function type keeps the names of its parameters", async () => {
    const analysis = await newAnalysis();
    const parameters = Array.from({ length: 40 }, (_, index) => `argument${index}: number`).join(", ");
    const functions = (count: number) =>
      Array.from({ length: count }, (_, index) => `function take${index}(use: (${parameters}) -> ())\n  take${index}()\nend\n`).join("");
    const lost: string[] = [];
    for (const [index, count] of [12, 1, 12].entries()) {
      const version = index + 1;
      expect(await analysis.check(stateOf(functions(count), version).documents, [], DEADLINE)).toMatchObject({ status: "ok" });
      for (let taken = 0; taken < count; taken++) {
        const position = { line: taken * 3 + 1, character: `  take${taken}(`.length };
        const found = await analysis.queryCompletions(URI, version, position, undefined, DEADLINE);
        const generated = found?.entries.find(({ name }) => name === "function (anonymous autofilled)")?.insertText;
        if (!generated?.startsWith(`function(${parameters})`)) lost.push(`version ${version}, take${taken}: ${generated}`);
      }
    }
    expect(lost).toEqual([]);
  });
});

describe("results belong to the version they were asked for", () => {
  test("a check that a newer one overtakes publishes nothing and does not send its units", async () => {
    const analysis = await newAnalysis();
    const older = analysis.check(stateOf(SOURCE).documents, [], DEADLINE);
    const changed = stateOf(SOURCE.replace('greet("Alpha")', "1"), 2);
    const newer = analysis.check(changed.documents, [], DEADLINE);
    expect(await older).toMatchObject({ status: "superseded", documents: [], stats: { sentUnits: 0, checkedUnits: 0 } });
    const result = await newer;
    expect(result).toMatchObject({ status: "ok", documents: [{ uri: URI, version: 2 }] });
    expect(result.documents[0]!.diagnostics.map(line)).toEqual([WARNINGS[1]]);
  });

  test.each([
    { operation: "update", checkedUnits: 0, checkedNext: 3 },
    { operation: "checkUnits", checkedUnits: 3, checkedNext: 1 },
  ] as const)("a check that a newer one overtakes during $operation publishes nothing", async ({ operation, checkedUnits, checkedNext }) => {
    let newer: Promise<SparkdownAnalysisResult> | undefined;
    const analysis: SparkdownAnalysis = new SparkdownAnalysis(
      beforeCalling(await newProject(), operation, () => {
        newer ??= analysis.check(stateOf(SOURCE.replace('greet("Alpha")', "1"), 2).documents, [], DEADLINE);
      }),
    );
    const older = await analysis.check(stateOf(SOURCE).documents, [], DEADLINE);
    expect(older).toMatchObject({ status: "superseded", documents: [], stats: { sentUnits: 3, checkedUnits } });
    const result = (await newer)!;
    expect(result).toMatchObject({ status: "ok", stats: { sentUnits: 1, checkedUnits: checkedNext } });
    expect(result.documents[0]!.diagnostics.map(line)).toEqual([WARNINGS[1]]);
  });

  test("a type query answers for the version last checked, inside a token, and refuses any other version", async () => {
    const analysis = await newAnalysis();
    await observe(analysis, stateOf(SOURCE));
    const at = (character: number, version = 1) => analysis.queryType(URI, version, { line: 9, character }, undefined, DEADLINE);
    expect(await at(9)).toMatchObject({ type: "number", truncated: false });
    expect(await at(25)).toMatchObject({ type: "(string) -> string" });
    expect(await at(0)).toBeUndefined();
    expect((await analysis.queryType(URI, 1, { line: 9, character: 25 }, 5, DEADLINE))!.truncated).toBe(true);
    await expect(at(9, 2)).rejects.toThrow("Stale analysis document");
    await observe(analysis, stateOf(SOURCE.replace("scene alpha", "Somebody speaks.\nscene alpha"), 2));
    await expect(at(9, 1)).rejects.toThrow("Stale analysis document");
    expect(await analysis.queryType(URI, 2, { line: 10, character: 9 }, undefined, DEADLINE)).toMatchObject({ type: "number" });
  });

  test("a type query is refused at every place once nothing is checked", async () => {
    const controller = new AbortController();
    let interrupt = false;
    const analysis = new SparkdownAnalysis(
      beforeCalling(await newProject(), "checkUnits", () => {
        if (interrupt) controller.abort();
      }),
    );
    const refused = async (version: number) => {
      for (const position of [{ line: 0, character: 0 }, { line: 9, character: 9 }]) {
        await expect(analysis.queryType(URI, version, position, undefined, DEADLINE)).rejects.toThrow("Stale analysis document");
      }
    };
    await refused(1);
    await observe(analysis, stateOf(SOURCE));
    expect(await analysis.queryType(URI, 1, { line: 0, character: 0 }, undefined, DEADLINE)).toBeUndefined();
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    await refused(1);
    interrupt = true;
    const changed = stateOf(SOURCE.replace('greet("Alpha")', "1"), 2);
    expect(await analysis.check(changed.documents, [], { ...DEADLINE, signal: controller.signal })).toMatchObject({ status: "cancelled" });
    await refused(2);
    interrupt = false;
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    await observe(analysis, changed);
    await analysis.dispose();
    await refused(2);
  });

  test("the backend refuses old unit versions, units it does not hold, and queries between an update and its check", async () => {
    const project = await newProject();
    const update = (projectVersion: number, change: object) => project.update({ projectVersion, ...change }, DEADLINE);
    const units = unitsOf(SOURCE, 1);
    expect(await update(1, { units })).toMatchObject({ status: "ok", decodedUnits: 3 });
    const query = () => project.queryUnitType("flow0", 1, { line: 1, column: 9 }, undefined, DEADLINE);
    await expect(query()).rejects.toThrow("Stale or unchecked analysis unit");
    const checked = await project.checkUnits(DEADLINE);
    expect(checked.units.map(({ name, diagnostics }) => [name, diagnostics.length])).toEqual([["prelude", 0], ["flow0", 1], ["flow1", 1]]);
    expect(await query()).toMatchObject({ status: "ok", type: "number" });
    await expect(update(2, { units })).rejects.toThrow("Unit versions must increase");
    await expect(update(2, { unitContexts: [{ name: "absent", mode: "strict" }] })).rejects.toThrow("Unknown analysis unit: absent");
    await expect(update(2, { removeUnits: ["prelude"] })).rejects.toThrow("Missing prelude of analysis unit");
    await expect(update(2, { unitContexts: [{ name: "prelude", mode: "strict", prelude: "flow0" }] })).rejects.toThrow("has a prelude of its own");
    const unread = new AstStatBlock(units[0]!.root.location, [new AstStatSparkdownStore(units[0]!.root.location, [], [], [], undefined)]);
    await expect(update(2, { units: [{ ...units[0]!, version: 2, root: unread }] })).rejects.toThrow("Unsupported unit AST node");
    await expect(update(2, { programNames: { values: ["one\ntwo"], onlyTypes: [] } })).rejects.toThrow("Invalid program name");
    await expect(update(2, { definitionShapes: { "one\ntwo": "E\n" } })).rejects.toThrow("Invalid program name");
    await expect(update(2, { definitionShapes: { one: "P\0\nE\n" } })).rejects.toThrow("Invalid definition shape");
    await expect(update(2, { removeUnits: [""] })).rejects.toThrow("Invalid unit name");
    expect(await query()).toMatchObject({ status: "ok", type: "number" });
    expect(await update(2, { programNames: { values: ["someone"], onlyTypes: [] } })).toMatchObject({ status: "ok" });
    await expect(query()).rejects.toThrow("Stale or unchecked analysis unit");
    expect(await project.checkUnits(DEADLINE)).toMatchObject({ units: [], checkedUnits: 0, reusedUnits: 3 });
    expect(await query()).toMatchObject({ status: "ok", type: "number" });
  });
});

describe("what survives a failure or a removal", () => {
  test("an interrupted check reports itself, and a reset checks every unit again", async () => {
    const analysis = await newAnalysis();
    const state = stateOf(SOURCE);
    const controller = new AbortController();
    const interrupted = analysis.check(state.documents, [], { ...DEADLINE, signal: controller.signal });
    controller.abort();
    expect(await interrupted).toMatchObject({ status: "cancelled", documents: [] });
    expect(await analysis.check(state.documents, [], DEADLINE)).toMatchObject({ status: "requires-reset", documents: [] });
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    const recovered = await observe(analysis, state);
    expect(recovered.diagnostics[URI]).toEqual(WARNINGS);
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok", decodedUnits: 3 });
    const again = await observe(analysis, state);
    expect(again.diagnostics[URI]).toEqual(WARNINGS);
    expect(again.result.stats).toMatchObject({ sentUnits: 0, checkedUnits: 3 });
  });

  test("an edit undone after an interrupted update still asks for the reset", async () => {
    const analysis = await newAnalysis();
    const state = stateOf(SOURCE);
    await observe(analysis, state);
    const controller = new AbortController();
    const changed = stateOf(SOURCE.replace('greet("Alpha")', "1"), 2);
    const interrupted = analysis.check(changed.documents, state.names, { ...DEADLINE, signal: controller.signal });
    controller.abort();
    expect(await interrupted).toMatchObject({ status: "cancelled", documents: [] });
    expect(await analysis.check(state.documents, state.names, DEADLINE)).toMatchObject({ status: "requires-reset", documents: [] });
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    expect((await observe(analysis, state)).diagnostics[URI]).toEqual(WARNINGS);
  });

  test("an interrupted type query makes the next check ask for the reset", async () => {
    const analysis = await newAnalysis();
    const state = stateOf(SOURCE);
    await observe(analysis, state);
    const controller = new AbortController();
    const query = analysis.queryType(URI, 1, { line: 9, character: 9 }, undefined, { ...DEADLINE, signal: controller.signal });
    controller.abort();
    expect(await query).toMatchObject({ status: "cancelled" });
    expect(await analysis.check(state.documents, state.names, DEADLINE)).toMatchObject({ status: "requires-reset", documents: [] });
    expect(await analysis.reset(DEADLINE)).toMatchObject({ status: "ok" });
    expect((await observe(analysis, state)).diagnostics[URI]).toEqual(WARNINGS);
  });

  test("a removed document takes its warnings with it, and returns with them", async () => {
    const other = "inmemory:///other.sd";
    const compiler = newCompiler({ [URI]: SOURCE, [other]: SOURCE });
    const analysis = await newAnalysis();
    const both = analyzedState(compiler, [URI, other]);
    expect((await observe(analysis, both)).diagnostics).toEqual({ [URI]: WARNINGS, [other]: WARNINGS });
    const one = { ...both, documents: both.documents.slice(0, 1) };
    const removed = await observe(analysis, one);
    expect(removed.diagnostics).toEqual({ [URI]: WARNINGS });
    expect(removed.result.stats).toMatchObject({ units: 3, checkedUnits: 0, reusedUnits: 3 });
    const back = await observe(analysis, both);
    expect(back.diagnostics[other]).toEqual(WARNINGS);
    expect(back.result.stats).toMatchObject({ sentUnits: 3, checkedUnits: 3, reusedUnits: 3 });
  });

  test("a definition file's globals and a new configuration reach the units already sent", async () => {
    const project = await newProject();
    const analysis = new SparkdownAnalysis(project);
    const state = stateOf("---\ntypecheck: strict\n---\n\nscene a\n  local n: string = HostValue\nend\n");
    expect((await observe(analysis, state)).diagnostics[URI]).toEqual([
      "5:20-5:29 UnknownSymbol: Unknown global 'HostValue'; consider assigning to it first",
    ]);
    const define = (version: number, type: string) =>
      project.update({ projectVersion: project.projectVersion + 1, definitions: [{ name: "host", version, source: `declare HostValue: ${type}` }] }, DEADLINE);
    expect((await define(1, "number")).status).toBe("ok");
    const wrong = "5:20-5:29 TypeMismatch: Expected this to be 'string', but got 'number'";
    const defined = await observe(analysis, state);
    expect(defined.diagnostics[URI]).toEqual([wrong]);
    expect(defined.result.stats).toMatchObject({ sentUnits: 0, checkedUnits: 2 });
    expect((await define(2, "string")).status).toBe("ok");
    expect((await observe(analysis, state)).diagnostics[URI]).toEqual([]);
    expect((await define(3, "number")).status).toBe("ok");
    const configured = await project.update({ projectVersion: project.projectVersion + 1, configuration: { mode: "strict", typeFunctionHeapBytes: 2 * 1024 * 1024 } }, DEADLINE);
    expect(configured.status).toBe("ok");
    expect((await observe(analysis, state)).diagnostics[URI]).toEqual([wrong]);
  });

  test("checking a document leaves the program it compiles to unchanged", async () => {
    const compiled = (compiler: ReturnType<typeof newCompiler>) => {
      const { program } = compiler.compile({ textDocument: { uri: URI } });
      const { chunks, context, diagnostics } = program;
      return JSON.stringify({ chunks, context, diagnostics }, (key, value) => (key === "id" || key === "since" ? undefined : value));
    };
    const compiler = newCompiler({ [URI]: SOURCE });
    const before = compiled(compiler);
    await observe(await newAnalysis(), analyzedState(compiler, [URI]));
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: "" }] });
    expect(compiled(compiler)).toBe(before);
    expect(compiled(newCompiler({ [URI]: SOURCE }))).toBe(before);
  });
});

test("an error upstream raises without a module name keeps its module, version and column", async () => {
  const project = await newProject();
  await project.update({ projectVersion: 1, documents: [{ module: "main.luau", version: 3, source: "--!strict\nlocal a = setmetatable({}, 1)\nlocal b = a.x\n" }] }, DEADLINE);
  const { diagnostics } = await project.check("main.luau", DEADLINE);
  expect(diagnostics.find(({ message }) => message === "Metatable was not a table")).toMatchObject({
    module: "main.luau",
    documentVersion: 3,
    kind: "GenericError",
    range: { start: { line: 2, column: 10 }, end: { line: 2, column: 13 } },
  });
  const units = unitsOf("local a = setmetatable({}, 1)\nlocal b = a.x\n", 4);
  await project.update({ projectVersion: 2, units }, DEADLINE);
  const [unit] = (await project.checkUnits(DEADLINE)).units;
  expect(unit!.diagnostics.find(({ message }) => message === "Metatable was not a table")).toMatchObject({ module: URI, documentVersion: 4 });
});
