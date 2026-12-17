import { afterEach, describe, expect, it } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { defineDeclarationAt } from "@impower/sparkdown/src/compiler/utils/definitionDeclarationAt";
import { registerDefinitionInspection } from "@impower/sparkdown/src/compiler/utils/definitionInspections";
import { createDefinitionResolver } from "../src/inspector/createDefinitionResolver";

const uri = "file:///main.sd";
const story = "scene start\n  A panel.\nend\n";
const resolve = createDefinitionResolver();

const open = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text: story + text }],
  });
  const programs = () => [compiler.compile({ textDocument: { uri } }).program];
  const inspect = (type: string, line: number) => compiler.inspectDefinition({ type, uri, line }, programs(), resolve);
  return { compiler, inspect };
};

const unregister: (() => void)[] = [];

afterEach(() => {
  for (const release of unregister.splice(0)) release();
});

const registerStub = () => unregister.push(registerDefinitionInspection("stub", {
  noun: "stub",
  inspect: ({ uri: script, line }, { documents, declarationId }) => {
    const document = documents.get(script);
    const tree = documents.tree(script);
    const found = document && tree ? defineDeclarationAt(document, tree, line) : null;
    if (!found || found.parent !== "stub") return { target: null };
    return { target: { ...found, declarationId: declarationId(script, found.range.start, true) } };
  },
}));

const retype = (from: string, to: string) => {
  registerStub();
  const f = open(`define ${from}.base {\n  level = 1\n}\ndefine ${from}.voice as base {\n  volume = 0.5\n}\n`);
  const stale = f.compiler.compile({ textDocument: { uri } }).program;
  const kindAt = (line: number) => ({ start: { line, character: 7 }, end: { line, character: 7 + from.length } });
  const contentChanges = [{ range: kindAt(6), text: to }, { range: kindAt(3), text: to }];
  expect(f.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges })).toBe(true);
  return { ...f, stale };
};

describe("synth inspection after a parent is retyped", () => {
  it("resolves a child once its parent becomes a synth, ignoring an older program", () => {
    const f = retype("stub", "synth");
    const fresh = f.compiler.compile({ textDocument: { uri } }).program;
    expect(f.compiler.inspectDefinition({ type: "synth", uri, line: 6 }, [f.stale, fresh], resolve).target)
      .toMatchObject({ name: "voice", parent: "base" });
  });

  it("asks for a compile when only an older program says the parent was another type", () => {
    const f = retype("stub", "synth");
    expect(f.compiler.inspectDefinition({ type: "synth", uri, line: 6 }, [f.stale], resolve)).toEqual({ target: null, compileUri: uri });
  });

  it("declines a child once its parent becomes another registered type, ignoring an older program", () => {
    const f = retype("synth", "stub");
    const fresh = f.compiler.compile({ textDocument: { uri } }).program;
    expect(f.compiler.inspectDefinition({ type: "synth", uri, line: 6 }, [f.stale, fresh], resolve)).toEqual({ target: null });
  });
});

describe("synth inspection beside a registered type", () => {
  it("declines a declaration whose parent is a registered type", () => {
    registerStub();
    const f = open("define stub.panel {\n  level = 1\n}\n");
    expect(f.inspect("stub", 4).target).toMatchObject({ name: "panel" });
    expect(f.inspect("synth", 4).target).toBeNull();
  });

  it("declines a declaration derived from a registered type", () => {
    registerStub();
    const f = open("define stub.base {\n  level = 1\n}\ndefine stub.panel as base {\n}\n");
    expect(f.inspect("synth", 6).target).toBeNull();
  });

  it("does not take another type's declaration id as its own", () => {
    registerStub();
    const f = open("define stub.panel {\n  level = 1\n}\n");
    expect(f.inspect("stub", 3).target?.declarationId).toEqual(expect.any(Number));
    const removed = { start: { line: 3, character: 7 }, end: { line: 3, character: 12 } };
    expect(f.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range: removed, text: "" }] })).toBe(true);
    expect(f.compiler.documents.get(uri)?.getText().split("\n")[3]).toBe("define panel {");
    expect(f.inspect("synth", 3).target).toBeNull();
  });
});
