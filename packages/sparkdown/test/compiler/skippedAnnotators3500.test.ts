import { afterEach, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { ReferenceAnnotator } from "../../src/compiler/classes/annotators/ReferenceAnnotator";
import { ValidationAnnotator } from "../../src/compiler/classes/annotators/ValidationAnnotator";
import { fieldSig } from "./programSignature";

const URI = "inmemory:///main.sd";

const SOURCE = [
  "define hero as character with",
  '  name = "Hero"',
  "end",
  "",
  "store trust = 0",
  "",
  "scene start",
  "  [[show backdrop missing_room]]",
  "  hero: Hello.",
  "  Trust is {trust}.",
  "  -> nowhere",
  "end",
  "",
].join("\n");

const compilerFor = (text: string, skipValidation: boolean) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    skipValidation,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: URI } }).program;

const signature = (program: unknown) => {
  const { diagnostics: _, ...rest } = fieldSig(program);
  return rest;
};

const positionAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const change = (text: string, find: string, by: string) => {
  const at = text.indexOf(find);
  expect(at).toBeGreaterThanOrEqual(0);
  return {
    after: text.slice(0, at) + by + text.slice(at + find.length),
    contentChanges: [{ range: { start: positionAt(text, at), end: positionAt(text, at + find.length) }, text: by }],
  };
};

const update = (compiler: SparkdownCompiler, version: number, contentChanges: unknown) =>
  compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges } as never);

const preview = (compiler: SparkdownCompiler, version: number, contentChanges: unknown) =>
  compiler.previewCompile({ root: { uri: URI }, textDocument: { uri: URI, version }, contentChanges } as never);

const marks = (compiler: SparkdownCompiler) => {
  const annotations = compiler.documents.annotations(URI);
  return (["references", "validations"] as const).map((key) => {
    const found: string[] = [];
    const cursor = annotations[key].iter();
    while (cursor.value) {
      found.push(`${cursor.from}-${cursor.to} ${JSON.stringify(cursor.value.type)}`);
      cursor.next();
    }
    return found;
  });
};

const watched = () => {
  const spies = [ReferenceAnnotator, ValidationAnnotator].flatMap((annotator) => [
    vi.spyOn(annotator.prototype, "update"),
    vi.spyOn(annotator.prototype, "enter"),
  ]);
  return () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
};

describe("a compiler that skips validation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs neither the reference nor the validation annotator when it parses, updates, previews or compiles", () => {
    programOf(compilerFor(SOURCE, true));
    const calls = watched();
    const compiler = compilerFor(SOURCE, true);
    programOf(compiler);
    const edit = change(SOURCE, "Hello.", "Hello there.");
    update(compiler, 2, edit.contentChanges);
    programOf(compiler);
    preview(compiler, 2, change(edit.after, "missing_room", "other_room").contentChanges);
    expect(calls()).toBe(0);
    programOf(compilerFor(SOURCE, false));
    expect(calls()).toBeGreaterThan(0);
  });

  it("previews and compiles the program a validating compiler does, apart from its diagnostics", () => {
    const skipping = compilerFor(SOURCE, true);
    const validating = compilerFor(SOURCE, false);
    expect(signature(programOf(skipping))).toEqual(signature(programOf(validating)));
    const { contentChanges } = change(SOURCE, "missing_room", "other_room:lit");
    expect(signature((preview(skipping, 1, contentChanges) as any).program)).toEqual(
      signature((preview(validating, 1, contentChanges) as any).program),
    );
    for (const compiler of [skipping, validating]) update(compiler, 2, contentChanges);
    expect(signature(programOf(skipping))).toEqual(signature(programOf(validating)));
  });

  it("gives a reader of the skipped annotations the ones the current text has", () => {
    const compiler = compilerFor(SOURCE, true);
    programOf(compiler);
    expect(marks(compiler)).toEqual(marks(compilerFor(SOURCE, false)));
    const edit = change(SOURCE, "  Trust is {trust}.", "  if trust > 1\n    trust = 2\n  end\n  Trust is {trust}.");
    preview(compiler, 1, edit.contentChanges);
    expect(marks(compiler)).toEqual(marks(compilerFor(SOURCE, false)));
    update(compiler, 2, edit.contentChanges);
    const expected = marks(compilerFor(edit.after, false));
    expect(expected).not.toEqual(marks(compilerFor(SOURCE, false)));
    expect(expected[1]!.length).toBeGreaterThan(0);
    expect(marks(compiler)).toEqual(expected);
  });

  it("reads the validation marks on one statement without walking the rest of the script", () => {
    const broken = (n: number) =>
      [`define card_${n} as object with`, `  size = = ${n}`, "end", "", `scene scene_${n}`, `  if trust > ${n}`, "    trust = 2", "  end", "  Quiet words.", "end", ""].join("\n");
    const text = `store trust = 0\n\n${Array.from({ length: 6 }, (_, n) => broken(n)).join("\n")}`;
    const skipping = compilerFor(text, true).documents;
    const validating = compilerFor(text, false).documents;
    const touching = (documents: typeof skipping, from: number, to: number) => {
      const found: string[] = [];
      documents.validationsWithin(URI, from, to).between(from, to, (at, end, value) => {
        found.push(`${at}-${end} ${JSON.stringify(value.type)}`);
      });
      return found;
    };
    const entered = vi.spyOn(ValidationAnnotator.prototype, "enter");
    let marks = 0;
    const statements: { name: string; from: number; to: number }[] = [];
    for (let node = skipping.tree(URI)!.topNode.firstChild; node; node = node.nextSibling) {
      statements.push({ name: node.name, from: node.from, to: node.to });
    }
    for (const { name, from, to } of statements) {
      const found = touching(skipping, from, to);
      marks += found.length;
      expect(found, `${name} at ${from}`).toEqual(touching(validating, from, to));
    }
    expect(marks).toBe(6);
    entered.mockClear();
    const define = statements.find(({ name }) => name === "LuauDefine")!;
    touching(skipping, define.from, define.to);
    const narrow = entered.mock.calls.length;
    expect(narrow).toBeGreaterThan(0);
    entered.mockClear();
    skipping.annotations(URI).validations;
    expect(narrow).toBeLessThan(entered.mock.calls.length / 4);
  });

  it("reports what a cold compile reports once validation is turned on, over edits made while it was off", () => {
    const compiler = compilerFor(SOURCE, false);
    programOf(compiler);
    compiler.configure({ skipValidation: true });
    const edit = change(SOURCE, "  hero: Hello.", "  [[missing_face]]\n  if trust > 1\n    trust = 2\n  end\n  hero: Hello.");
    update(compiler, 2, edit.contentChanges);
    programOf(compiler);
    compiler.configure({ skipValidation: false });
    const last = change(edit.after, "-> nowhere", "-> elsewhere");
    update(compiler, 3, last.contentChanges);
    const diagnostics = programOf(compiler).diagnostics;
    expect(diagnostics?.[URI]?.length).toBeGreaterThan(1);
    expect(diagnostics).toEqual(programOf(compilerFor(last.after, false)).diagnostics);
  });
});
