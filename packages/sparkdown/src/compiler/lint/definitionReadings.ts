import type { SyntaxNode, Tree } from "@lezer/common";
import { type ConfigField, readDefine } from "../lower/define/configDefineReading";
import { propertyAnnotation } from "../syntax/defineSyntax";
import { annotationText } from "../typecheck/bridge/annotationTypes";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import { readLuauType } from "../typecheck/bridge/readLuauAst";
import type { AstType } from "../typecheck/luau/Ast";

export interface WrittenAnnotation {
  type: AstType | undefined;
  text: string;
}

export interface DefinitionReading {
  fields: readonly ConfigField[];
  annotations: ReadonlyMap<ConfigField, WrittenAnnotation>;
  from: number;
  line: number;
}

export interface PlacedReading extends DefinitionReading {
  movedBy: { offset: number; lines: number };
}

interface KeptReadings {
  tree: Tree;
  before: ReadonlyMap<string, DefinitionReading>;
  read: Map<string, DefinitionReading>;
}

const keptReadings = new WeakMap<LuauDocumentCache, KeptReadings>();

function readingsFor(tree: Tree, cache: LuauDocumentCache): KeptReadings {
  const last = keptReadings.get(cache);
  if (last?.tree === tree) return last;
  const kept = { tree, before: last?.read ?? new Map(), read: new Map() };
  keptReadings.set(cache, kept);
  return kept;
}

function annotationAt(tree: Tree, { keySpan }: ConfigField & { kind: "field" }): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(keySpan.from, 1);
  while (node && node.name !== "LuauPropertyDefinition") node = node.parent;
  return node && propertyAnnotation(node);
}

function readAnnotations(fields: readonly ConfigField[], tree: Tree, text: string, cache: LuauDocumentCache): Map<ConfigField, WrittenAnnotation> {
  const found = new Map<ConfigField, WrittenAnnotation>();
  const readLevel = (level: readonly ConfigField[]): void => {
    for (const field of level) {
      if (field.kind === "pending") continue;
      const annotation = field.kind === "field" && field.typeTo !== undefined ? annotationAt(tree, field) : null;
      if (annotation) found.set(field, { type: readLuauType(annotation, text, cache.lineIndex(text)), text: annotationText(annotation, text) });
      if (field.value.kind === "table") readLevel(field.value.fields);
    }
  };
  readLevel(fields);
  return found;
}

export function definitionReading(define: SyntaxNode, tree: Tree, text: string, cache: LuauDocumentCache): PlacedReading {
  const index = cache.lineIndex(text);
  const line = index.lineAt(define.from);
  const start = index.starts[line]!;
  const key = `${define.from - start} ${define.to - start} ${text.slice(start, index.starts[index.lineAt(define.to) + 1])}`;
  const { before, read } = readingsFor(tree, cache);
  let reading = read.get(key) ?? before.get(key);
  if (!reading) {
    const { fields } = readDefine(define, (from, to) => text.slice(from, to));
    reading = { fields, annotations: readAnnotations(fields, tree, text, cache), from: define.from, line };
  }
  read.set(key, reading);
  return { ...reading, movedBy: { offset: define.from - reading.from, lines: line - reading.line } };
}
