import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { Compiler } from "@impower/textmate-grammar-tree/src/compiler/classes/Compiler";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { compilerReadsFieldAt } from "./compiledFieldHarness";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 120_000 });

const URI = "file:///proj/main.sd";

const TYPES = `define spell {
  power = 1
  steps = 2
  look = 0
  aim { spread = 1 }
}

`;

const program = compileProject(TYPES);

const labelsAt = (source: string) => complete(TYPES + source, { program }).labels;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a define body offers a field exactly where the compiler reads one (I-4174)", () => {
  const FORMS: [string, (text: string) => string, string, string][] = [
    ["a define body", (text) => `define spell.mine {\n${text}\n}\n`, "power", "po"],
    ["a block", (text) => `define spell.mine {\n  aim {\n${text}\n  }\n}\n`, "spread", "sp"],
  ];

  const ROWS: [string, string, boolean, boolean][] = [
    ["two bars", "KEY = ||\n", true, true],
    ["an exclamation mark", "KEY = !\n", true, true],
    ["a lone dot", "KEY = .\n", true, true],
    ["a name and a dot", "KEY = a.\n", true, true],
    ["a broken table and a dot", "KEY = { 1 2 }.\n", true, true],
    ["a stray value, then a name and a dot", "KEY = 1 2\na.\n", true, true],
    ["an operator and a bar", "KEY = 1 + |\n", true, true],
    ["`not` and a bar", "KEY = not |\n", true, true],
    ["`do`", "KEY = do\n", false, false],
    ["an arrow", "KEY = ->\n", true, true],
    ["an arrow on its own line", "KEY = 1\n->\n", true, true],
    ["a bar on its own line", "KEY = 1\n|\n", true, true],
    ["a stray value, then a sum", "KEY = 1 2\n3 + 4\n", true, true],
    ["a stray value, then a sum over two lines", "KEY = 1 2\n3 +\n4\n", true, true],
    ["a table with an open call", "KEY = { f( }\n", true, true],
    ["an operator and a comment line", "KEY = 1 +\n-- note\n", false, false],
    ["a stray value, an operator and a comment line", "KEY = 1 2\n3 +\n-- note\n", false, false],
    ["an operator", "KEY = 1 +\n", false, false],
    ["a finished value", "KEY = 1\n", true, true],
  ];

  test.each(ROWS)("after %s", (_name, value, inBody, inBlock) => {
    for (const [form, write, field, word] of FORMS) {
      const before = value.replace("KEY", field);
      const reads = compilerReadsFieldAt(TYPES + write(`${before}@1`));
      expect(reads, form).toBe(form === "a block" ? inBlock : inBody);
      for (const typed of ["", word]) {
        expect(labelsAt(write(`${before}${typed}@1`)).includes(field), `${form}, typed "${typed}"`).toBe(reads);
      }
    }
  });

  test("a field that is renamed offers the names it can take", () => {
    expect(labelsAt("define spell.mine {\n  po@1wer = 1 + 2\n  steps = 1\n}\n")).toContain("power");
    expect(labelsAt("define spell.mine {\n  aim = { sp@1read = 1, reach = 2 }\n}\n")).toContain("spread");
    expect(labelsAt("define spell.mine {\n  a@1im { spread = 1 }\n}\n")).toContain("aim");
  });

  test("a table whose brace is not closed yet offers its own fields", () => {
    const labels = labelsAt("define spell.mine {\n  aim = {\n    @1\n}\n");
    expect(labels).toContain("spread");
    expect(labels).not.toContain("power");
  });
});

describe("a completion in a define body leaves the document as it was (I-4174)", () => {
  const SOURCE = `${TYPES}define spell.mine {\n  steps = 1\n  po\n}\n\ndefine spell.other {\n  power = 4\n}\n`;

  const open = (text: string) => {
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
    return documents;
  };

  const completeIn = (documents: SparkdownDocumentRegistry, offset: number) => {
    const document = documents.get(URI)!;
    const tree = documents.tree(URI)!;
    const scripts = new Map([
      [URI, { annotations: documents.annotations(URI), tree, read: (from: number, to: number) => document.read(from, to) }],
    ]);
    return (getCompletions(document, tree, scripts, program, undefined, document.positionAt(offset), undefined) ?? []).map(({ label }) => label);
  };

  const type = (documents: SparkdownDocumentRegistry, version: number, offset: number, text: string) => {
    const at = documents.get(URI)!.positionAt(offset);
    documents.update({ textDocument: { uri: URI, version }, contentChanges: [{ range: { start: at, end: at }, text }] });
  };

  test("typing after each completion still reparses only the edit, to the tree a fresh parse gives", () => {
    const documents = open(SOURCE);
    let offset = SOURCE.indexOf("  po\n") + 4;
    let version = 1;
    for (const typed of ["w", "e", "r", " = 1", "\n  st"]) {
      const compiler = documents.tree(URI)!.prop(cachedCompilerProp);
      const epoch = compiler!.reuseEpoch;
      completeIn(documents, offset);
      completeIn(documents, offset);
      expect(compiler!.reuseEpoch).toBe(epoch);
      type(documents, ++version, offset, typed);
      offset += typed.length;
      const document = documents.get(URI)!;
      const tree = documents.tree(URI)!;
      expect(tree.prop(cachedCompilerProp)).toBe(compiler);
      const fresh = open(document.getText());
      expect(printTree(tree, document)).toBe(printTree(fresh.tree(URI)!, fresh.get(URI)!));
      expect(completeIn(documents, offset)).toEqual(completeIn(fresh, offset));
    }
  });

  const reparsesAsFresh = (documents: SparkdownDocumentRegistry, version: number, offset: number) => {
    const compiler = documents.tree(URI)!.prop(cachedCompilerProp);
    type(documents, version, offset, "w");
    const document = documents.get(URI)!;
    const fresh = open(document.getText());
    expect(documents.tree(URI)!.prop(cachedCompilerProp)).toBe(compiler);
    expect(printTree(documents.tree(URI)!, document)).toBe(printTree(fresh.tree(URI)!, fresh.get(URI)!));
  };

  test("a completion whose parse fails part way leaves the next edit its state", () => {
    const documents = open(SOURCE);
    const offset = SOURCE.indexOf("  po\n") + 4;
    const compiler = documents.tree(URI)!.prop(cachedCompilerProp)!;
    const epoch = compiler.reuseEpoch;
    vi.spyOn(Compiler.prototype, "step").mockImplementation(() => {
      throw new Error("stopped part way");
    });
    expect(() => completeIn(documents, offset)).toThrow("stopped part way");
    vi.restoreAllMocks();
    expect(compiler.reuseEpoch).toBe(epoch);
    reparsesAsFresh(documents, 2, offset);
  });

  test("a completion while a snapshot is held leaves the snapshot able to restore", () => {
    const documents = open(SOURCE);
    const offset = SOURCE.indexOf("  po\n") + 4;
    const snapshot = documents.snapshot(URI)!;
    type(documents, 2, offset, "wer = 2");
    expect(completeIn(documents, offset)).toContain("power");
    documents.restore(snapshot);
    expect(documents.get(URI)!.getText()).toBe(SOURCE);
    reparsesAsFresh(documents, 3, offset);
  });
});

describe("the work of a completion does not grow with the text below the last field (I-4174)", () => {
  const workBelow = (methods: number) => {
    const body = Array.from({ length: methods }, (_, index) => `  function cast${index}(self)\n    local amount = self.power * ${index} + 1\n    return amount\n  end\n`).join("");
    const source = `define spell.mine {\n  steps = 1\n${body}  po@1\n}\n`;
    const counted = [vi.spyOn(String.prototype, "slice"), vi.spyOn(Compiler.prototype, "step")];
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    const text = TYPES + source.replace("@1", "");
    documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(URI)!;
    const tree = documents.tree(URI)!;
    const scripts = new Map([
      [URI, { annotations: documents.annotations(URI), tree, read: (from: number, to: number) => document.read(from, to) }],
    ]);
    for (const spy of counted) spy.mockClear();
    const labels = (getCompletions(document, tree, scripts, program, undefined, document.positionAt(TYPES.length + source.indexOf("@1")), undefined) ?? []).map(({ label }) => label);
    expect(labels).toContain("power");
    const work = counted.reduce((total, spy) => total + spy.mock.calls.length, 0);
    vi.restoreAllMocks();
    return work;
  };

  test("eight times the methods take less than four times the steps", () => {
    const few = workBelow(10);
    const many = workBelow(80);
    expect(few).toBeGreaterThan(0);
    expect(many).toBeLessThan(few * 4);
  });
});
