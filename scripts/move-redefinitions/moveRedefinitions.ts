import type ts from "typescript";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DiagnosticSeverity, REDEFINITION_CODE, redefinitionOf } from "@impower/sparkdown/src/compiler/types";
import { applyEdits, rewriteFences, type Edit } from "../migrate-clear-prop/migrateClearProp";
import { jsonReadings, scriptReadings, type Reading } from "../rename-interface-keywords/renameInterfaceKeywords";

export interface MoveResult {
  text: string;
  moved: number;
  unread: number[];
}

interface Redefinitions {
  edits: readonly Edit[];
  unread: readonly number[];
}

const MAIN = "file://proj/main.sd";
const HEADER = /\b(?:define|layout|screen|component)\s/;
const NONE: Redefinitions = { edits: [], unread: [] };

const found = new Map<string, Redefinitions>();

function offsetsIn(text: string): (at: { line: number; character: number }) => number {
  const starts = [0, ...[...text.matchAll(/\r\n|\r|\n/g)].map((match) => match.index + match[0].length)];
  return ({ line, character }) => starts[line]! + character;
}

export function redefinitionsIn(text: string): Redefinitions {
  if (!HEADER.test(text)) return NONE;
  const known = found.get(text);
  if (known) return known;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const offsetOf = offsetsIn(text);
  const edits: Edit[] = [];
  const unread: number[] = [];
  for (const { code, data, range, severity } of program.diagnostics?.[MAIN] ?? []) {
    if (code !== REDEFINITION_CODE) continue;
    const to = offsetOf(range.start);
    const written = redefinitionOf(data);
    if (!written || severity !== DiagnosticSeverity.Warning) unread.push(to);
    else edits.push({ from: to - written.before.length, to, insert: `${written.write} ` });
  }
  const result = { edits, unread };
  found.set(text, result);
  return result;
}

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

const inOrder = (places: Iterable<number>): number[] => [...places].sort((a, b) => a - b);

export function moveSparkdown(text: string): MoveResult {
  const { edits, unread } = redefinitionsIn(text);
  return {
    text: applyEdits(text, [...edits]),
    moved: edits.length,
    unread: inOrder(unread).map((at) => lineOf(text, at)),
  };
}

export function moveMarkdown(source: string): MoveResult {
  let moved = 0;
  const unread: number[] = [];
  const text = rewriteFences(source, (block, _language, line) => {
    const result = moveSparkdown(block);
    moved += result.moved;
    unread.push(...result.unread.map((at) => line + at));
    return result.text;
  });
  return { text, moved, unread };
}

function moveReadings(source: string, literals: readonly (readonly Reading[])[]): MoveResult {
  const edits = new Map<number, Edit>();
  const unread = new Set<number>();
  for (const { text, at } of literals.flat()) {
    const found = redefinitionsIn(text);
    for (const { from, to, insert } of found.edits) edits.set(at[from]!, { from: at[from]!, to: at[to]!, insert });
    for (const place of found.unread) unread.add(at[place]!);
  }
  return {
    text: applyEdits(source, inOrder(edits.keys()).map((from) => edits.get(from)!)),
    moved: edits.size,
    unread: inOrder(unread).map((at) => lineOf(source, at)),
  };
}

export const moveScript = (source: string, typescript: typeof ts, fileName = "file.ts"): MoveResult =>
  moveReadings(source, scriptReadings(source, typescript, fileName));

export const moveJsonLines = (source: string): MoveResult => moveReadings(source, jsonReadings(source));
