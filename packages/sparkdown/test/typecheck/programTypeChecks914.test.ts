import { afterEach, describe, expect, it, vi } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ProgramTypeChecks, type ProgramTypeChecksOptions, type TypeCheckOutcome } from "../../src/typecheck/ProgramTypeChecks";
import { withTypeDiagnostics } from "../../src/typecheck/typeDiagnostics";
import { newCompiler, URI } from "../analysis-backend/analysisSession";
import { HeldAnalysis } from "./heldAnalysis";
import entries from "../../src/typecheck/ProgramTypeChecks.diagnostics.ts";
import { report } from "../../src/compiler/diagnostics/defineDiagnostics.ts";
import { isTableCode } from "../compiler/tableCodes";
import { coded, reportText } from "../reportText";

const LIMIT = 240_000;
const CHECK_DEADLINE = 60_000;
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

function start(source: string, options: ProgramTypeChecksOptions = {}) {
  const held = new HeldAnalysis();
  const checks = new ProgramTypeChecks(held.backend, { checkDeadlineMs: CHECK_DEADLINE, queryWaitMs: 60_000, ...options });
  live.push(checks);
  const compiler = newCompiler({ [URI]: source });
  return { held, checks, compiler };
}

function requestOf(compiler: SparkdownCompiler) {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  expect((program.diagnostics?.[URI] ?? []).filter(({ origin }) => origin === "types")).toEqual([]);
  return compiler.validation.typeCheckRequest(program)!;
}

function edit(compiler: SparkdownCompiler, line: number, text: string) {
  const document = compiler.documents.get(URI)!;
  const start = { line, character: 0 };
  const end = { line, character: document.getLineText(line).replace(/\n$/, "").length };
  compiler.updateDocument({
    textDocument: { uri: URI, version: document.version + 1 },
    contentChanges: [{ range: { start, end }, text }],
  });
}

const shown = (outcome: TypeCheckOutcome) =>
  "diagnostics" in outcome
    ? Object.values(outcome.diagnostics).flatMap((list) =>
        list.map((d) => `${d.range.start.line}:${d.range.start.character} ${isTableCode(d.code) ? "" : `${d.code}: `}${reportText(d)}`),
      )
    : outcome.status;

const at = (version: number, line: number, character: number, maxLength?: number) => ({
  program: URI,
  textDocument: { uri: URI, version },
  position: { line, character },
  ...(maxLength === undefined ? {} : { maxLength }),
});

const scene = (...lines: string[]) =>
  ["---", "typecheck: strict", "---", "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const MISMATCH = "4:20 TypeMismatch: Expected this to be 'number', but got 'string'";
const TOO_SLOW = `0:0 ${coded("slow-type-check", { seconds: 60 })}`;

describe("the type check of a program, apart from its compile (I-914)", () => {
  it("answers each compile with that program's warnings and types", async () => {
    const { checks, compiler } = start(scene('local n: number = "text"', "local kept = 1"));
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([MISMATCH]);
    expect(await checks.typeAt(at(1, 5, 8))).toEqual({
      status: "ok",
      type: "number",
      truncated: false,
      written: false,
      range: { start: { line: 5, character: 8 }, end: { line: 5, character: 12 } },
    });
    expect(await checks.typeAt(at(1, 3, 8))).toEqual({ status: "none" });
    expect(await checks.typeAt(at(0, 5, 8))).toEqual({ status: "outdated" });
    expect(await checks.typeAt(at(2, 5, 8))).toEqual({ status: "outdated" });

    edit(compiler, 4, "  local n: number = 2");
    const next = checks.check(requestOf(compiler));
    const waited = checks.typeAt(at(2, 4, 8));
    expect(shown(await next)).toEqual([]);
    expect(await waited).toMatchObject({ status: "ok", type: "number" });
  }, LIMIT);

  it("cuts a type at the length asked for", async () => {
    const { checks, compiler } = start(scene("local place = { name = 'a', x = 1, y = 2, z = 3 }"));
    await checks.check(requestOf(compiler));
    const whole = await checks.typeAt(at(1, 4, 8, Number.MAX_SAFE_INTEGER));
    expect(whole).toMatchObject({ status: "ok", truncated: false });
    const cut = await checks.typeAt(at(1, 4, 8, 12));
    expect(cut).toMatchObject({ status: "ok", truncated: true });
    expect(cut.status === "ok" && whole.status === "ok" && cut.type.length < whole.type.length).toBe(true);
  }, LIMIT);

  it("answers with the types of names that are assigned from each other", async () => {
    const { checks, compiler } = start(scene("& y = math.abs(z)", "& z = math.abs(y)"));
    await checks.check(requestOf(compiler));
    for (const place of [at(1, 4, 4), at(1, 4, 17), at(1, 5, 4), at(1, 5, 17)]) expect(await checks.typeAt(place)).toMatchObject({ status: "ok", type: "number" });
  }, LIMIT);

  it("replaces no diagnostic that the compile's own step reports", () => {
    const { compiler } = start(scene("local n = 1"));
    const range = { start: { line: 4, character: 2 }, end: { line: 4, character: 7 } };
    compiler.validation.typeCheckOverride = (program, base) => {
      base(program);
      ((program.diagnostics ??= {})[URI] ??= []).push({ range, message: "from the step", severity: 2, source: "sparkdown" });
    };
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const kept = withTypeDiagnostics(program.diagnostics, {})[URI] ?? [];
    expect(kept.map(({ message }) => message)).toContain("from the step");
  });

  it("loads nothing for a project that turned the checker off", async () => {
    const { held, checks, compiler } = start(scene('local n: number = "text"').replace("strict", "nocheck"));
    expect(await checks.check(requestOf(compiler))).toEqual({ status: "checked", diagnostics: {} });
    expect(await checks.typeAt(at(1, 4, 8))).toEqual({ status: "none" });
    expect(held.started).toBe(0);
  }, LIMIT);

  it("says that the checker did not load, and loads it at the next compile", async () => {
    const { held, checks, compiler } = start(scene('local n: number = "text"'));
    held.refusal = "luau-analysis.wasm answered 404";
    const failed = report(entries["unloaded-type-checker"], { failure: "luau-analysis.wasm answered 404" }).message.value;
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([`0:0 ${coded("unloaded-type-checker", { failure: "luau-analysis.wasm answered 404" })}`]);
    expect(await checks.typeAt(at(1, 4, 8))).toEqual({ status: "unavailable", message: failed });
    held.refusal = undefined;
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([MISMATCH]);
    expect(await checks.typeAt(at(1, 4, 8))).toMatchObject({ status: "ok", type: "number" });
  }, LIMIT);

  it("stops a check that takes too long, and checks and queries again after the next edit", async () => {
    const { held, checks, compiler } = start(scene('local n: number = "text"', "Hello."));
    held.hold("check-units");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = checks.check(requestOf(compiler));
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), { timeout: 60_000 });
    vi.advanceTimersByTime(CHECK_DEADLINE);
    vi.useRealTimers();
    expect(shown(await slow)).toEqual([TOO_SLOW]);
    held.drop();
    expect(held.stopped).toBe(1);
    expect(await checks.typeAt(at(1, 4, 8))).toMatchObject({ status: "unavailable" });

    edit(compiler, 5, "  Hello again.");
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([TOO_SLOW]);
    expect(held.count("check-units")).toBe(1);

    edit(compiler, 4, '  local m: number = "text"');
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([MISMATCH]);
    expect(held.started).toBe(2);
    expect(await checks.typeAt(at(3, 4, 8))).toMatchObject({ status: "ok", type: "number" });
  }, LIMIT);

  it("checks again after a stopped check when only a definition's typed property changed (I-411)", async () => {
    const { held, checks, compiler } = start(["define hero {", "  hp: number = 1", "}", "", "scene start", "  Hello.", "end", ""].join("\n"));
    held.hold("check-units");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = checks.check(requestOf(compiler));
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), { timeout: 60_000 });
    vi.advanceTimersByTime(CHECK_DEADLINE);
    vi.useRealTimers();
    expect(shown(await slow)).toEqual([TOO_SLOW]);
    held.drop();
    edit(compiler, 1, '  hp: number = "x"');
    expect(shown(await checks.check(requestOf(compiler)))).toEqual([
      "1:15 TypeMismatch: Expected this to be 'number', but got 'string'",
    ]);
  }, LIMIT);

  it("answers types again after a query was stopped, with no edit in between", async () => {
    const { held, checks, compiler } = start(scene("local n = 1"));
    await checks.check(requestOf(compiler));
    held.hold("query-unit");
    expect(await checks.typeAt(at(1, 4, 8))).toMatchObject({ status: "unavailable" });
    held.drop();
    expect(await checks.typeAt(at(1, 4, 8))).toMatchObject({ status: "ok", type: "number" });
  }, LIMIT);

  it("answers only the newest of the checks that overlap", async () => {
    const { held, checks, compiler } = start(scene('local n: number = "text"'));
    held.hold("check-units");
    const first = checks.check(requestOf(compiler));
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), { timeout: 60_000 });
    edit(compiler, 4, "  local n: number = 1");
    const second = checks.check(requestOf(compiler));
    edit(compiler, 4, '  local longer: number = "text"');
    const third = checks.check(requestOf(compiler));
    held.release();
    expect([await first, await second].map(({ status }) => status)).toEqual(["superseded", "superseded"]);
    expect(shown(await third)).toEqual(["4:25 TypeMismatch: Expected this to be 'number', but got 'string'"]);
    expect(held.count("check-units")).toBe(2);
  }, LIMIT);

  it("answers every program when more are checked at once than may have a worker", async () => {
    const { held, checks, compiler } = start(scene('local n: number = "text"'), { maxPrograms: 2 });
    const request = requestOf(compiler);
    held.hold("check-units");
    const answers = [1, 2, 3, 4, 5].map((n) => checks.check({ ...request, program: `inmemory:///${n}.sd` }));
    await vi.waitFor(() => expect(held.count("check-units")).toBe(2), { timeout: 60_000 });
    expect(held.started).toBe(2);
    held.release();
    expect((await Promise.all(answers)).map(shown)).toEqual(answers.map(() => [MISMATCH]));
    await vi.waitFor(() => expect([held.started, held.stopped]).toEqual([5, 3]), { timeout: 60_000 });
  }, LIMIT);

  it("answers the types of a program whose worker was stopped for another's", async () => {
    const { held, checks, compiler } = start(scene("local n = 1"), { maxPrograms: 1 });
    const request = requestOf(compiler);
    await checks.check(request);
    await checks.check({ ...request, program: "inmemory:///other.sd" });
    await vi.waitFor(() => expect(held.stopped).toBe(1), { timeout: 60_000 });
    expect(await checks.typeAt(at(1, 4, 8))).toMatchObject({ status: "ok", type: "number" });
    expect(held.started).toBe(3);
  }, LIMIT);

  it("stops the worker of a program that is gone, and of the one left longest when there are too many", async () => {
    const { held, checks, compiler } = start(scene("local n = 1"), { maxPrograms: 1 });
    const request = requestOf(compiler);
    await checks.check(request);
    await checks.check({ ...request, program: "inmemory:///other.sd" });
    await vi.waitFor(() => expect(held.stopped).toBe(1), { timeout: 60_000 });
    held.hold("check-units");
    const running = checks.check({ ...request, program: "inmemory:///other.sd", globalNames: ["added"] });
    await vi.waitFor(() => expect(held.count("check-units")).toBe(3), { timeout: 60_000 });
    await checks.forget("inmemory:///other.sd");
    expect(await running).toEqual({ status: "superseded" });
    expect([held.started, held.stopped]).toEqual([2, 2]);
  }, LIMIT);
});
