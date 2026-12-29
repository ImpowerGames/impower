import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { coded, reportText } from "../reportText";

const URI = "file:///proj/main.sd";

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const described = (d: SparkDiagnostic) =>
  `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.code ?? ""} ${reportText(d)}`;

const typecheckReports = (program: { diagnostics?: Record<string, SparkDiagnostic[]> }) =>
  (program.diagnostics?.[URI] ?? []).filter((d) => d.code === "unknown-typecheck-mode").map(described);

const positionOf = (text: string, offset: number) => {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1)!.length };
};

const compilerFor = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

function afterEdit(before: string, find: string, replacement: string) {
  const at = before.indexOf(find);
  const after = before.slice(0, at) + replacement + before.slice(at + find.length);
  const compiler = compilerFor(before);
  quiet(() => compiler.compile({ textDocument: { uri: URI } }));
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: positionOf(before, at), end: positionOf(before, at + find.length) }, text: replacement }],
  } as never);
  const incremental = quiet(() => compiler.compile({ textDocument: { uri: URI } }).program);
  const cold = quiet(() => compilerFor(after).compile({ textDocument: { uri: URI } }).program);
  return { incremental: typecheckReports(incremental), cold: typecheckReports(cold) };
}

const frontMatter = (first: string) =>
  ["---", first, "a: 1", "b: 2", "c: 3", "d: 4", "e: 5", "typecheck: bogus", "---", "", "scene start", "  Hi.", "end", ""].join("\n");

const BOGUS = `7:11-7:16 unknown-typecheck-mode ${coded("unknown-typecheck-mode", { mode: "\"bogus\"", modes: "\"nonstrict\", \"strict\", \"nocheck\"" })}`;

describe("an unknown typecheck mode in the front matter is reported after an edit as a cold compile reports it (I-3392)", () => {
  test("a valid typecheck field typed above an unknown one, far from it, withdraws the report", () => {
    const { incremental, cold } = afterEdit(frontMatter("title: Foo"), "title: Foo", "typecheck: strict");
    expect(cold).toEqual([]);
    expect(incremental).toEqual(cold);
  });

  test("removing the valid typecheck field above an unknown one, far from it, reports the unknown one", () => {
    const { incremental, cold } = afterEdit(frontMatter("typecheck: strict"), "typecheck: strict", "title: Foo");
    expect(cold).toEqual([BOGUS]);
    expect(incremental).toEqual(cold);
  });
});
