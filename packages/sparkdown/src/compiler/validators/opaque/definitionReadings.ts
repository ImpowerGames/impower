import type { SyntaxNode, Tree } from "@lezer/common";
import { type ConfigField, readDefine } from "../../lower/define/configDefineReading";
import { type FieldLevel, fieldAnnotations } from "../../lower/define/fieldAnnotations";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendRejection } from "../../syntax/amendHeaders";
import { amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { configDefineBodyKind, defineHeader, defineKindNode } from "../../syntax/defineSyntax";
import { annotationText } from "../../typecheck/bridge/annotationTypes";
import { readFunctionHeader, SELF, signatureOf } from "../../typecheck/bridge/functionSignatures";
import { functionsIn } from "../../typecheck/bridge/readDefinitionTokens";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { readLuauMemberFunction, readLuauType } from "../../typecheck/bridge/readLuauAst";
import { AstExprGlobal, type AstExprFunction, type AstType, visitAst } from "../../typecheck/luau/Ast";
import { ITEM } from "../tables/definitionProperties";

type SyntaxNodeLike = Parameters<typeof readLuauMemberFunction>[0];
type LineIndex = ReturnType<LuauDocumentCache["lineIndex"]>;

type Read = (from: number, to: number) => string;

export interface WrittenAnnotation {
  type: AstType | undefined;
  text: string;
}

export interface OpenAnnotation extends WrittenAnnotation {
  level: readonly string[];
}

export interface WrittenFunction {
  header: AstExprFunction;
  isGivenSelf: boolean;
  readsSelf: boolean;
}

export interface WrittenMember {
  path: readonly string[];
  signature: string | undefined;
  written?: WrittenFunction;
}

export interface DefinedTarget {
  type: string;
  name: string;
}

interface DefinitionHeader {
  target: DefinedTarget | undefined;
  amends: boolean;
  replaces: boolean;
  isRefused: boolean;
  readsNumbers: boolean;
}

export interface DefinitionReading extends DefinitionHeader {
  fields: readonly ConfigField[];
  annotations: ReadonlyMap<ConfigField, WrittenAnnotation>;
  openAnnotations: readonly OpenAnnotation[];
  methods: readonly WrittenMember[];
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

export function definedTarget(define: SyntaxNode, read: Read): DefinedTarget | undefined {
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
  replaces: amendModeOf(define, read) === "replace",
  isRefused: amendRejection(define, read) !== undefined,
  readsNumbers: configDefineBodyKind(define, read) !== null,
});

function readAnnotations(define: SyntaxNode, level: FieldLevel, tree: Tree, text: string, cache: LuauDocumentCache): Pick<DefinitionReading, "annotations" | "openAnnotations"> {
  const typeWritten = (annotation: SyntaxNode): WrittenAnnotation => ({ type: readLuauType(annotation, text, cache.lineIndex(text)), text: annotationText(annotation, text) });
  const { ofFields, ofLevels } = fieldAnnotations(define, level, tree);
  const annotations = new Map([...ofFields].map(([field, annotation]) => [field, typeWritten(annotation)]));
  const openAnnotations: OpenAnnotation[] = [];
  const readLevel = (fields: readonly ConfigField[], level: readonly string[]): void => {
    const open = ofLevels.get(fields);
    if (open) openAnnotations.push({ level, ...typeWritten(open) });
    for (const field of fields) {
      if (field.kind !== "pending" && field.value.kind === "table") readLevel(field.value.fields, [...level, field.kind === "field" ? field.key : ITEM]);
    }
  };
  if (ofLevels.size > 0) readLevel(level.fields, []);
  return { annotations, openAnnotations };
}

function readsSelf(node: SyntaxNodeLike, name: SyntaxNodeLike, text: string, index: LineIndex): boolean {
  if (!text.slice(node.from, node.to).includes(SELF)) return false;
  let found = false;
  visitAst(readLuauMemberFunction(node, name, text, index), {
    visit(part) {
      found ||= part instanceof AstExprGlobal && part.name === SELF;
      return !found;
    },
  });
  return found;
}

function readMethods(define: SyntaxNode, text: string, cache: LuauDocumentCache): WrittenMember[] {
  const index = cache.lineIndex(text);
  return functionsIn(define, text, index).flatMap(({ node, name }): WrittenMember[] => {
    if (!name) return [];
    const path = [text.slice(name.from, name.to)];
    const header = readFunctionHeader(node, text, index);
    if (!header) return [{ path, signature: undefined }];
    return [{ path, signature: signatureOf(header, true)?.text, written: { header, isGivenSelf: true, readsSelf: readsSelf(node, name, text, index) } }];
  });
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
    const level = readDefine(define, read);
    reading = { ...readHeader(define, read), fields: level.fields, ...readAnnotations(define, level, tree, text, cache), methods: readMethods(define, text, cache), from: define.from, line };
  }
  read.set(key, reading);
  return { ...reading, movedBy: { offset: define.from - reading.from, lines: line - reading.line } };
}
