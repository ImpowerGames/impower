import { describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";

const URI = "file:///project/main.sd";

function script(scenes: number) {
  const lines: string[] = [];
  for (let i = 0; i < scenes; i++) {
    lines.push(`scene s${i}`);
    lines.push(`  Line one of scene ${i}.`);
    lines.push(`  store x${i} = 0 + 1`);
    lines.push("end");
    lines.push("");
  }
  lines.push("scene broken");
  lines.push("  store y = ");
  lines.push("end");
  lines.push("");
  return lines.join("\n");
}

function setup(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  compiler.compile({ textDocument: { uri: URI } } as never);
  const parse = vi.spyOn(compiler.documents.parserFor(URI), "parse");
  return { compiler, parse };
}

const editedFrom = (compiler: SparkdownCompiler) =>
  (compiler as unknown as { _editedFrom: Map<string, number> })._editedFrom.get(URI);

const problems = (program: SparkProgram | undefined) =>
  (program?.diagnostics?.[URI] ?? []).map(({ message, range }) => ({
    message: typeof message === "string" ? message : message.value,
    line: range.start.line,
    character: range.start.character,
  }));

const compile = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: URI } } as never).program;

describe("the compiler worker given a script's whole text again (#3628)", () => {
  it("keeps the parse and records no edit when the text is unchanged", () => {
    const text = script(200);
    const { compiler, parse } = setup(text);
    const tree = compiler.documents.tree(URI);
    parse.mockClear();

    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ text: text.replace(/\n/g, "\r\n") }] });

    expect(parse).not.toHaveBeenCalled();
    expect(editedFrom(compiler)).toBeUndefined();
    expect(compiler.documents.get(URI)?.version).toBe(2);
    expect(compiler.documents.tree(URI)).toBe(tree);
    expect(compiler.isProgramOutdated()).toBe(true);
    const program = compile(compiler);
    expect(parse).not.toHaveBeenCalled();
    expect(problems(program).length).toBeGreaterThan(0);
  });

  it("gives edits after an unchanged reopen the problems a fresh compile of the edited text gives", () => {
    const text = script(40);
    const { compiler, parse } = setup(text);
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ text }] });
    parse.mockClear();

    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: { line: 6, character: 2 }, end: { line: 6, character: 2 } }, text: "store z = \n  " }],
    });

    expect(parse).toHaveBeenCalledTimes(1);
    expect(editedFrom(compiler)).toBe(6);
    const edited = compiler.documents.get(URI)!.getText();
    expect(problems(compile(compiler))).toEqual(problems(setup(edited).compiler.compile({ textDocument: { uri: URI } } as never).program));
  });

  it("parses again when the reopened text differs", () => {
    const text = script(40);
    const before = problems(compile(setup(text).compiler));
    const { compiler, parse } = setup(text);
    parse.mockClear();

    const changed = text.replace("  store y = \n", "  store y = 1\n");
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: [{ text: changed }] });

    expect(parse).toHaveBeenCalledTimes(1);
    expect(editedFrom(compiler)).toBe(0);
    expect(compiler.documents.get(URI)?.getText()).toBe(changed);
    expect(compiler.documents.tree(URI)?.length).toBe(changed.length);
    const after = problems(compile(compiler));
    expect(after).not.toEqual(before);
    expect(after).toEqual(problems(compile(setup(changed).compiler)));
  });

  it("parses unchanged text given over a deferred document on the next read", () => {
    const text = script(10);
    const { compiler, parse } = setup(text);
    compiler.documents.add(
      { textDocument: { uri: URI, languageId: "sparkdown", version: 2, text } },
      { defer: true },
    );
    parse.mockClear();

    compiler.updateDocument({ textDocument: { uri: URI, version: 3 }, contentChanges: [{ text }] });

    expect(parse).not.toHaveBeenCalled();
    expect(compiler.documents.get(URI)?.version).toBe(3);
    expect(compiler.documents.tree(URI)?.length).toBe(text.length);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(problems(compile(compiler))).toEqual(problems(compile(setup(text).compiler)));
  });
});
