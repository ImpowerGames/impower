import { type GrammarState } from "@impower/textmate-grammar-tree/src/grammar/classes/GrammarState";
import { MatchRule } from "@impower/textmate-grammar-tree/src/grammar/classes/rules/MatchRule";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { afterEach, describe, expect, test, vi } from "vitest";
import BUILTINS from "../../src/compiler/builtins/builtins.sd?raw";
import { SparkdownCombinedAnnotator } from "../../src/compiler/classes/SparkdownCombinedAnnotator";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";

const PRELUDE_URI = "file:///__builtins__.sd";

const BRACE_DEFINE = [
  "define style.card {",
  "  padding = 8",
  '  color = "red"',
  "  opacity = 0.5",
  "  (@hover) {",
  "    opacity = 1",
  "  }",
  "}",
  "",
  "define character.mia {",
  '  name = "Mia"',
  "}",
  "",
].join("\n");

const exhaustedAt = (state: GrammarState) => (state as unknown as { _exhaustedAt: number })._exhaustedAt;

const compileScript = (text: string, seedBuiltinsIntoStory: boolean) => {
  const uri = "file:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never,
    seedBuiltinsIntoStory,
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("line ends inside brace define bodies (I-3591)", () => {
  test("a brace define parses into define nodes", () => {
    const names = new Set<string>();
    createSparkdownParser().parse(BRACE_DEFINE).iterate({ enter: (node) => void names.add(node.name) });
    expect(names.has("LuauDefine")).toBe(true);
    expect(names.has("LuauPropertyDefinition")).toBe(true);
  });

  test("the line-end retries of a brace define body try no rule that needs a character", () => {
    const tried: string[] = [];
    const matchGroups = MatchRule.prototype.matchGroups;
    vi.spyOn(MatchRule.prototype, "matchGroups").mockImplementation(function (this: MatchRule, state, from) {
      if (from === exhaustedAt(state) && !this.id.endsWith("_end")) {
        tried.push(this.id);
      }
      return matchGroups.call(this, state, from);
    });
    const tree = createSparkdownParser().parse(BRACE_DEFINE);
    expect(tree.length).toBe(BRACE_DEFINE.length);
    expect(tried).toEqual([]);
  });
});

describe("the seeded story's builtins (I-3591)", () => {
  test("the seeded story reuses the prelude's parse and annotates it for compilation only", () => {
    compileScript("scene start\n  Hello.\nend\n", true);
    const parsedLengths: number[] = [];
    const createParse = TextmateGrammarParser.prototype.createParse;
    vi.spyOn(TextmateGrammarParser.prototype, "createParse").mockImplementation(function (this: TextmateGrammarParser, input, fragments, ranges) {
      parsedLengths.push(input.length);
      return createParse.call(this, input, fragments, ranges);
    });
    const annotated: string[][] = [];
    const create = SparkdownCombinedAnnotator.prototype.create;
    vi.spyOn(SparkdownCombinedAnnotator.prototype, "create").mockImplementation(function (this: SparkdownCombinedAnnotator, tree, text, keys, uri) {
      if (uri === PRELUDE_URI) annotated.push([...(keys ?? [])].sort());
      return create.call(this, tree, text, keys, uri);
    });
    const program = compileScript("scene start\n  Hello.\nend\n", true);
    expect(program.chunks == null).toBe(false);
    expect(parsedLengths).not.toContain(BUILTINS.replace(/\r\n|\r/g, "\n").length);
    expect(annotated).toEqual([["compilations", "declarations", "implicits"]]);
  });

  test("a document set again without on-demand annotators annotates with all of them", () => {
    const registry = new SparkdownDocumentRegistry(["implicits", "references", "declarations"]);
    const uri = "file:///on-demand.sd";
    const document = (text: string, version: number) => ({ textDocument: { uri, languageId: "sparkdown", version, text } });
    const annotated: string[][] = [];
    const create = SparkdownCombinedAnnotator.prototype.create;
    vi.spyOn(SparkdownCombinedAnnotator.prototype, "create").mockImplementation(function (this: SparkdownCombinedAnnotator, tree, text, keys, at) {
      if (at === uri) annotated.push([...(keys ?? [])].sort());
      return create.call(this, tree, text, keys, at);
    });
    registry.set(document("store a = 1\n", 1), { onDemand: ["references"] });
    registry.set(document("store a = 2\n", 2), { defer: true });
    registry.tree(uri);
    expect(annotated).toEqual([["declarations", "implicits"], ["declarations", "implicits", "references"]]);
  });

  test("a document set again with unchanged text and without on-demand annotators annotates the ones it skipped", () => {
    const registry = new SparkdownDocumentRegistry(["implicits", "references", "declarations"]);
    const uri = "file:///on-demand-unchanged.sd";
    const document = (version: number) => ({ textDocument: { uri, languageId: "sparkdown", version, text: "store a = 1\n" } });
    const annotated: string[][] = [];
    const annotateWhole = SparkdownCombinedAnnotator.prototype.annotateWhole;
    vi.spyOn(SparkdownCombinedAnnotator.prototype, "annotateWhole").mockImplementation(function (this: SparkdownCombinedAnnotator, tree, text, keys, at) {
      if (at === uri) annotated.push([...keys].sort());
      return annotateWhole.call(this, tree, text, keys, at);
    });
    registry.set(document(1), { onDemand: ["references"] });
    expect(annotated).toEqual([]);
    registry.set(document(2));
    expect(annotated).toEqual([["references"]]);
  });
});
