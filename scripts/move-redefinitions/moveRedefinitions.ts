import type ts from "typescript";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DiagnosticSeverity, redefinitionEdit, redefinitionOf } from "@impower/sparkdown/src/compiler/types";
import { REDEFINITION_CODES } from "@impower/sparkdown/src/compiler/validators";
import { applyEdits, rewriteFences, type Edit } from "../migrate-clear-prop/migrateClearProp";
import { jsonReadings, scriptReadings, type Reading } from "./readings";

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
const HEADER = /\b(?:define|layout|component)\s/;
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
    if (typeof code !== "string" || !REDEFINITION_CODES.has(code)) continue;
    const at = offsetOf(range.start);
    const written = severity === DiagnosticSeverity.Warning ? redefinitionOf(data) : undefined;
    const move = written && redefinitionEdit(written, text, at);
    if (move) edits.push(move);
    else unread.push(at);
  }
  const result = { edits, unread };
  found.set(text, result);
  return result;
}

const startOf = (place: number | Edit): number => (typeof place === "number" ? place : place.from);

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

const inOrder = <Place extends number | Edit>(places: Iterable<Place>): Place[] =>
  [...places].sort((a, b) => startOf(a) - startOf(b));

function moveUntilSettled(source: string, move: (text: string) => MoveResult): MoveResult {
  let text = source;
  for (let moved = 0; ; ) {
    const pass = move(text);
    if (pass.moved === 0) return { ...pass, moved };
    moved += pass.moved;
    text = pass.text;
  }
}

function moveLastOfEach(text: string): MoveResult {
  const { edits, unread } = redefinitionsIn(text);
  return {
    text: applyEdits(text, inOrder(edits)),
    moved: edits.length,
    unread: inOrder(unread).map((at) => lineOf(text, at)),
  };
}

export const moveSparkdown = (text: string): MoveResult => moveUntilSettled(text, moveLastOfEach);

export function moveMarkdown(source: string): MoveResult {
  let moved = 0;
  const unread: number[] = [];
  const text = rewriteFences(source, (block, line) => {
    const result = moveSparkdown(block);
    moved += result.moved;
    unread.push(...result.unread.map((at) => line + at));
    return result.text;
  });
  return { text, moved, unread };
}

function moveReadings(source: string, literals: readonly (readonly Reading[])[]): MoveResult {
  const edits = new Map<number, Edit>();
  const moved = new Set<number>();
  const unread = new Set<number>();
  for (const { text, at } of literals.flat()) {
    const found = redefinitionsIn(text);
    for (const { from, to, insert } of found.edits) {
      moved.add(at[from]!);
      edits.set(at[from]!, { from: at[from]!, to: at[to]!, insert });
    }
    for (const place of found.unread) unread.add(at[place]!);
  }
  return {
    text: applyEdits(source, inOrder(edits.values())),
    moved: moved.size,
    unread: inOrder([...unread].filter((at) => !moved.has(at))).map((at) => lineOf(source, at)),
  };
}

export const moveScript = (source: string, typescript: typeof ts, fileName = "file.ts"): MoveResult =>
  moveUntilSettled(source, (text) => moveReadings(text, scriptReadings(text, typescript, fileName)));

export const moveJsonLines = (source: string): MoveResult =>
  moveUntilSettled(source, (text) => moveReadings(text, jsonReadings(text)));
