import { afterEach, describe, expect, it, vi } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ProgramTypeChecks, type ProgramTypeChecksOptions } from "../../src/typecheck/ProgramTypeChecks";
import type { CompletionsAtResult } from "../../src/typecheck/typeQueries";
import { newCompiler, URI } from "../analysis-backend/analysisSession";
import { HeldAnalysis } from "./heldAnalysis";
import entries from "../../src/typecheck/ProgramTypeChecks.diagnostics.ts";
import { report } from "../../src/compiler/diagnostics/defineDiagnostics.ts";

const LIMIT = 240_000;
const NEVER = 60_000;
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

const scene = (...lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");
const SOURCE = scene("local place = { name = 'a', size = 1 }", "& place.");

function start(source = SOURCE, options: ProgramTypeChecksOptions = {}) {
  const held = new HeldAnalysis();
  const checks = new ProgramTypeChecks(held.backend, { checkDeadlineMs: NEVER, completionWaitMs: NEVER, ...options });
  live.push(checks);
  return { held, checks, compiler: newCompiler({ [URI]: source }) };
}

function requestOf(compiler: SparkdownCompiler) {
  return compiler.validation.typeCheckRequest(compiler.compile({ textDocument: { uri: URI } }).program)!;
}

function edit(compiler: SparkdownCompiler, version: number, line: number, text: string) {
  const start = { line, character: 0 };
  const end = { line, character: compiler.documents.get(URI)!.getLineText(line).replace(/\n$/, "").length };
  compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges: [{ range: { start, end }, text }] });
}

const at = (version: number, maxLength?: number) => ({
  program: URI,
  textDocument: { uri: URI, version },
  position: { line: 2, character: 10 },
  ...(maxLength === undefined ? {} : { maxLength }),
});

const names = (answer: CompletionsAtResult) => (answer.status === "ok" ? answer.entries.map(({ name }) => name) : answer.status);

describe("the statuses of a completion request (I-4050)", () => {
  it("answers for the checked version of the document, and for no other", async () => {
    const { checks, compiler } = start();
    expect(await checks.completionsAt(at(1))).toEqual({ status: "outdated" });
    await checks.check(requestOf(compiler));
    expect(await checks.completionsAt(at(1))).toEqual({
      status: "ok",
      context: "property",
      entries: [
        { name: "name", type: "string" },
        { name: "size", type: "number" },
      ].map((entry) => ({
        ...entry,
        kind: "property",
        truncated: false,
        typeCorrect: "none",
        parens: "none",
        wrongIndexType: false,
        indexedWithSelf: false,
        deprecated: false,
        replaceDotWithColon: false,
      })),
    });
    expect(await checks.completionsAt(at(0))).toEqual({ status: "outdated" });
    expect(await checks.completionsAt(at(2))).toEqual({ status: "outdated" });

    edit(compiler, 2, 1, "  local place = { other = 1 }");
    const next = checks.check(requestOf(compiler));
    const waited = checks.completionsAt(at(2));
    expect(await checks.completionsAt(at(1))).toEqual({ status: "outdated" });
    await next;
    expect(names(await waited)).toEqual(["other"]);
  }, LIMIT);

  it("cuts the types at the length asked for", async () => {
    const { checks, compiler } = start(scene("local place = { inner = { name = 'a', x = 1, y = 2, z = 3 } }", "& place."));
    await checks.check(requestOf(compiler));
    const [whole, cut] = [await checks.completionsAt(at(1)), await checks.completionsAt(at(1, 12))];
    expect(whole).toMatchObject({ status: "ok", entries: [{ name: "inner", truncated: false }] });
    expect(cut).toMatchObject({ status: "ok", entries: [{ name: "inner", truncated: true }] });
  }, LIMIT);

  it("has none in a project that turned the checker off", async () => {
    const { held, checks, compiler } = start(`---\ntypecheck: nocheck\n---\n${SOURCE}`);
    await checks.check(requestOf(compiler));
    expect(await checks.completionsAt(at(1))).toEqual({ status: "none" });
    expect(held.started).toBe(0);
  }, LIMIT);

  it("says that the checker is unavailable, and answers after the next check", async () => {
    const { held, checks, compiler } = start();
    held.refusal = "gone";
    await checks.check(requestOf(compiler));
    expect(await checks.completionsAt(at(1))).toEqual({
      status: "unavailable",
      message: report(entries["unloaded-type-checker"], { failure: "gone" }).message.value,
    });
    held.refusal = undefined;
    await checks.check(requestOf(compiler));
    expect(names(await checks.completionsAt(at(1)))).toEqual(["name", "size"]);
  }, LIMIT);

  it("says that a request was interrupted, and answers the next one", async () => {
    const { held, checks, compiler } = start();
    await checks.check(requestOf(compiler));
    held.hold("complete-unit");
    expect(await checks.completionsAt(at(1))).toEqual({ status: "unavailable", message: "The completions could not be read: deadline" });
    held.drop();
    expect(names(await checks.completionsAt(at(1)))).toEqual(["name", "size"]);
    expect([held.started, held.stopped]).toEqual([2, 1]);
  }, LIMIT);

  it("does not hold the list back for a check that is still running", async () => {
    const { held, checks, compiler } = start(SOURCE, { completionWaitMs: 50 });
    held.hold("check-units");
    const running = checks.check(requestOf(compiler));
    await vi.waitFor(() => expect(held.count("check-units")).toBe(1), { timeout: 60_000 });
    expect(await checks.completionsAt(at(1))).toEqual({ status: "outdated" });
    expect(held.count("complete-unit")).toBe(0);
    held.release();
    expect(await running).toMatchObject({ status: "checked" });
    await vi.waitFor(async () => expect(names(await checks.completionsAt(at(1)))).toEqual(["name", "size"]), { timeout: 60_000 });
  }, LIMIT);

  it("does not hold the list back for its own answer", async () => {
    const { held, checks, compiler } = start(SOURCE, { completionWaitMs: 50 });
    await checks.check(requestOf(compiler));
    held.hold("complete-unit");
    expect(await checks.completionsAt(at(1))).toEqual({ status: "outdated" });
    held.release();
    await vi.waitFor(async () => expect(names(await checks.completionsAt(at(1)))).toEqual(["name", "size"]), { timeout: 60_000 });
    expect(held.stopped).toBe(0);
  }, LIMIT);
});
