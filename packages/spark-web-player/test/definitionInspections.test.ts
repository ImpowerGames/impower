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
  const f = open(`define base as ${from} with\n  level = 1\nend\ndefine voice as base with\n  volume = 0.5\nend\n`);
  const stale = f.compiler.compile({ textDocument: { uri } }).program;
  const range = { start: { line: 3, character: 15 }, end: { line: 3, character: 15 + from.length } };
  expect(f.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range, text: to }] })).toBe(true);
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
    const f = open("define panel as stub with\n  level = 1\nend\n");
    expect(f.inspect("stub", 4).target).toMatchObject({ name: "panel" });
    expect(f.inspect("synth", 4).target).toBeNull();
  });

  it("declines a declaration derived from a registered type", () => {
    registerStub();
    const f = open("define base as stub with\n  level = 1\nend\ndefine panel as base with\nend\n");
    expect(f.inspect("synth", 6).target).toBeNull();
  });

  it("does not take another type's declaration id as its own", () => {
    registerStub();
    const f = open("define panel as stub with\n  level = 1\nend\n");
    expect(f.inspect("stub", 3).target?.declarationId).toEqual(expect.any(Number));
    const removed = { start: { line: 3, character: 12 }, end: { line: 3, character: 20 } };
    expect(f.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range: removed, text: "" }] })).toBe(true);
    expect(f.compiler.documents.get(uri)?.getText().split("\n")[3]).toBe("define panel with");
    expect(f.inspect("synth", 3).target).toBeNull();
  });
});
