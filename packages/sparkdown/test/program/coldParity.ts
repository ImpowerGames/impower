import { expect } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { posAt, quiet, surface } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler } from "./programHarness";
import { treeNodes } from "./treeNodes";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export const compiledSurface = (compiler: SparkdownCompiler, program: SparkProgram) => {
  const { chunks, diagnostics } = surface(program);
  return { tree: treeNodes(compiler.documents.tree(MAIN_URI)!), chunks, diagnostics };
};

export type CompiledSurface = ReturnType<typeof compiledSurface>;

export const coldCompiledSurface = (text: string): CompiledSurface =>
  quiet(() => {
    const c = programCompiler({ [MAIN_URI]: text });
    const { program } = c.compile();
    return compiledSurface(c.compiler, program);
  });

export function expectSameSurface(incremental: CompiledSurface, cold: CompiledSurface, label: string) {
  expect(incremental.tree, `${label}: tree`).toEqual(cold.tree);
  expect(incremental.chunks, `${label}: chunks`).toEqual(cold.chunks);
  expect(incremental.diagnostics, `${label}: diagnostics`).toEqual(cold.diagnostics);
}

export function expectCompilesAsCold(
  compiler: SparkdownCompiler,
  program: SparkProgram,
  text: string,
  label: string,
): CompiledSurface {
  const incremental = compiledSurface(compiler, program);
  expectSameSurface(incremental, coldCompiledSurface(text), label);
  return incremental;
}

export function parityEditor(start: string) {
  const c = programCompiler({ [MAIN_URI]: start });
  quiet(() => c.compile());
  let text = start;
  let version = 1;
  return {
    get text() {
      return text;
    },
    edit(changes: readonly TextChange[]): CompiledSurface {
      const contentChanges = [...changes]
        .sort((a, b) => b.from - a.from)
        .map(({ from, to, insert }) => {
          const range = { start: posAt(text, from), end: posAt(text, to) };
          text = text.slice(0, from) + insert + text.slice(to);
          return { range, text: insert };
        });
      version += 1;
      c.compiler.updateDocument({ textDocument: { uri: MAIN_URI, version }, contentChanges });
      const { program } = quiet(() => c.compile());
      return expectCompilesAsCold(c.compiler, program, text, `after ${JSON.stringify(changes)}`);
    },
  };
}

export const expectEditCompilesAsCold = (start: string, from: number, to: number, insert: string): CompiledSurface =>
  parityEditor(start).edit([{ from, to, insert }]);
