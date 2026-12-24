import type ts from "typescript";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DiagnosticSeverity, REDEFINITION_CODE, redefinitionEdits, redefinitionOf } from "@impower/sparkdown/src/compiler/types";
import { applyEdits, rewriteFences, type Edit } from "../migrate-clear-prop/migrateClearProp";
import { jsonReadings, scriptReadings, type Reading } from "../rename-interface-keywords/renameInterfaceKeywords";

export interface MoveResult {
  text: string;
  moved: number;
  unread: number[];
}

interface Redefinitions {
  edits: readonly (readonly Edit[])[];
  unread: readonly number[];
}

const MAIN = "file://proj/main.sd";
const CUT_KIND = /\bdefine\s+\w+\s*\{\s*$/;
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
  const edits: Edit[][] = [];
  const unread: number[] = [];
  for (const { code, data, range, severity } of program.diagnostics?.[MAIN] ?? []) {
    if (code !== REDEFINITION_CODE) continue;
    const at = offsetOf(range.start);
    const written = severity === DiagnosticSeverity.Warning ? redefinitionOf(data) : undefined;
    const move = written && redefinitionEdits(written, text, at);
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

export function moveSparkdown(text: string): MoveResult {
  const { edits, unread } = redefinitionsIn(text);
  return {
    text: applyEdits(text, inOrder(edits.flat())),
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
  const moved = new Set<number>();
  const unread = new Set<number>();
  for (const { text, at } of literals.flat()) {
    const found = redefinitionsIn(text);
    const cut = text.search(CUT_KIND);
    for (const move of found.edits) {
      if (move[0]!.from === cut) {
        unread.add(at[cut]!);
        continue;
      }
      moved.add(at[move[0]!.from]!);
      for (const { from, to, insert } of move) edits.set(at[from]!, { from: at[from]!, to: at[to]!, insert });
    }
    for (const place of found.unread) unread.add(at[place]!);
  }
  return {
    text: applyEdits(source, inOrder(edits.values())),
    moved: moved.size,
    unread: inOrder([...unread].filter((at) => !moved.has(at))).map((at) => lineOf(source, at)),
  };
}

function joinedReadings(
  source: string,
  typescript: typeof ts,
  fileName: string,
  literals: readonly (readonly Reading[])[],
): Reading[] {
  const joined: Reading[] = [];
  const isJoined = ({ parent }: ts.Node) => typescript.isPropertyAccessExpression(parent) && parent.name.text === "join";
  const visit = (node: ts.Node) => {
    if (typescript.isArrayLiteralExpression(node) && isJoined(node)) {
      const reading: Reading = { text: "", at: [] };
      for (const element of node.elements) {
        const line = literals.find(([literal]) => literal!.at[0]! > element.getStart() && literal!.at[0]! < element.end)?.[0];
        reading.text += `${line?.text ?? ""}\n`;
        reading.at.push(...(line?.at ?? []), element.end);
      }
      joined.push(reading);
    }
    typescript.forEachChild(node, visit);
  };
  visit(typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true));
  return joined;
}

export function moveScript(source: string, typescript: typeof ts, fileName = "file.ts"): MoveResult {
  const literals = scriptReadings(source, typescript, fileName);
  return moveReadings(source, [...literals, joinedReadings(source, typescript, fileName, literals)]);
}

export const moveJsonLines = (source: string): MoveResult => moveReadings(source, jsonReadings(source));
