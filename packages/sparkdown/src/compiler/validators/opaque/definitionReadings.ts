import type { SyntaxNode, Tree } from "@lezer/common";
import { type ConfigField, readDefine } from "../../lower/define/configDefineReading";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendRejection } from "../../syntax/amendHeaders";
import { amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { blockLevel, levelOpenAnnotations, propertyBlock } from "../../syntax/definitionAnnotations";
import { configDefineBodyKind, defineHeader, defineKindNode, defineMemberContent, propertyAnnotation } from "../../syntax/defineSyntax";
import { annotationText } from "../../typecheck/bridge/annotationTypes";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { readLuauType } from "../../typecheck/bridge/readLuauAst";
import type { AstType } from "../../typecheck/luau/Ast";
import { ITEM, OPEN_KEY } from "../tables/definitionProperties";

type Read = (from: number, to: number) => string;

export interface WrittenAnnotation {
  type: AstType | undefined;
  text: string;
}

export interface OpenAnnotation extends WrittenAnnotation {
  level: readonly string[];
}

export interface DefinedTarget {
  type: string;
  name: string;
}

interface DefinitionHeader {
  target: DefinedTarget | undefined;
  amends: boolean;
  isRefused: boolean;
  readsNumbers: boolean;
}

export interface DefinitionReading extends DefinitionHeader {
  fields: readonly ConfigField[];
  annotations: ReadonlyMap<ConfigField, WrittenAnnotation>;
  openAnnotations: readonly OpenAnnotation[];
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

function definedTarget(define: SyntaxNode, read: Read): DefinedTarget | undefined {
  const header = defineHeader(define);
  const written = header && getDescendent("LuauDefineName", header);
  if (!written) return undefined;
  const name = read(written.from, written.to).trim();
  const kind = defineKindNode(define);
  return kind ? { type: read(kind.from, kind.to).trim(), name } : { type: name, name: KIND_DEFAULTS };
}

const readHeader = (define: SyntaxNode, read: Read): DefinitionHeader => ({
  target: definedTarget(define, read),
  amends: amendModeOf(define, read) !== undefined,
  isRefused: amendRejection(define, read) !== undefined,
  readsNumbers: configDefineBodyKind(define, read) !== null,
});

function nodeAt(tree: Tree, offset: number, name: string): SyntaxNode | null {
  let node: SyntaxNode | null = tree.resolveInner(offset, 1);
  while (node && node.name !== name) node = node.parent;
  return node;
}

const propertyAt = (tree: Tree, { keySpan }: ConfigField & { kind: "field" }): SyntaxNode | null => nodeAt(tree, keySpan.from, "LuauPropertyDefinition");

function levelIn(tree: Tree, field: ConfigField): SyntaxNode | null {
  if (field.kind === "pending" || field.value.kind !== "table" || field.value.form !== "block") return null;
  const property = field.kind === "field" ? propertyAt(tree, field) : null;
  const block = field.kind === "item" ? nodeAt(tree, field.value.span.from, "LuauDefineBlock") : property && propertyBlock(property);
  return block && blockLevel(block);
}

function readAnnotations(define: SyntaxNode, fields: readonly ConfigField[], tree: Tree, text: string, cache: LuauDocumentCache): Pick<DefinitionReading, "annotations" | "openAnnotations"> {
  const annotations = new Map<ConfigField, WrittenAnnotation>();
  const openAnnotations: OpenAnnotation[] = [];
  const isOpen = text.slice(define.from, define.to).includes(OPEN_KEY);
  const typeWritten = (annotation: SyntaxNode): WrittenAnnotation => ({ type: readLuauType(annotation, text, cache.lineIndex(text)), text: annotationText(annotation, text) });
  const readLevel = (fields: readonly ConfigField[], level: readonly string[], node: SyntaxNode | null): void => {
    const [open] = node ? levelOpenAnnotations(node) : [];
    if (open) openAnnotations.push({ level, ...typeWritten(open) });
    for (const field of fields) {
      if (field.kind === "pending") continue;
      const property = field.kind === "field" && field.typeTo !== undefined ? propertyAt(tree, field) : null;
      const annotation = property && propertyAnnotation(property);
      if (annotation) annotations.set(field, typeWritten(annotation));
      if (field.value.kind === "table") readLevel(field.value.fields, [...level, field.kind === "field" ? field.key : ITEM], isOpen ? levelIn(tree, field) : null);
    }
  };
  readLevel(fields, [], isOpen ? defineMemberContent(define) : null);
  return { annotations, openAnnotations };
}

export function definitionReading(define: SyntaxNode, tree: Tree, text: string, cache: LuauDocumentCache): PlacedReading {
  const index = cache.lineIndex(text);
  const line = index.lineAt(define.from);
  const start = index.starts[line]!;
  const key = `${define.from - start} ${define.to - start} ${text.slice(start, index.starts[index.lineAt(define.to) + 1])}`;
  const { before, read } = readingsFor(tree, cache);
  let reading = read.get(key) ?? before.get(key);
  if (!reading) {
    const read: Read = (from, to) => text.slice(from, to);
    const { fields } = readDefine(define, read);
    reading = { ...readHeader(define, read), fields, ...readAnnotations(define, fields, tree, text, cache), from: define.from, line };
  }
  read.set(key, reading);
  return { ...reading, movedBy: { offset: define.from - reading.from, lines: line - reading.line } };
}
