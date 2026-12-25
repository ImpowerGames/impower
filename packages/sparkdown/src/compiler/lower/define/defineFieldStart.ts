import { parseSpeculatively } from "@impower/textmate-grammar-tree/src/tree/utils/parseSpeculatively";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ObjectExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { sharedSparkdownParser } from "../../syntax/parser";
import { IGNORED_LIST_FIELD_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import { createLowerContextFromSource, type LowerContext } from "../context";
import { evaluateDefineReading } from "../lowerers/lowerConfigDefine";
import { lowerDefineMembers } from "../lowerers/lowerLuauDefine";
import { type ConfigField, configDefineCursor, type ConfigDefineContainer, readConfigDefine, readDefine } from "./configDefineReading";
import { isReportedUnseparated } from "./defineScalars";

export interface DefineFieldStart {
  typed: string;
  path: string[];
  form: ConfigDefineContainer["form"];
  separated: boolean;
}

type Read = (from: number, to: number) => string;

const PLACED = "placed_field_at_cursor";

// value-level: the source text before the cursor
const TYPED_KEY = /(?:\([^(){}=,;\r\n]*(?:\([^()\r\n]*\)?)?|[\p{L}\p{N}_@.%-]+)$/u;

// value-level: the source text after the cursor
const REST_OF_KEY = /^[\p{L}\p{N}_@%-]*\)?/u;

// value-level: the source text after the cursor
const ENDS_ENTRY = /^\s*(?:[,;}]|$)/;

function fieldChain(fields: readonly ConfigField[], from: number): ConfigField[] | null {
  for (const field of fields) {
    if (field.kind !== "item" && field.keySpan.from === from) return [field];
    if (field.kind === "pending" || field.value.kind !== "table") continue;
    const inner = fieldChain(field.value.fields, from);
    if (inner) return [field, ...inner];
  }
  return null;
}

function siblingsIn(chain: readonly ConfigField[], top: readonly ConfigField[]): readonly ConfigField[] {
  const holder = chain.at(-2);
  return holder && holder.kind !== "pending" && holder.value.kind === "table" ? holder.value.fields : top;
}

function keepsConfigField(define: SyntaxNode, from: number, ctx: LowerContext): boolean | null {
  const reading = readConfigDefine(define, ctx.read);
  if (!reading) return null;
  const chain = fieldChain(reading.fields, from);
  const field = chain?.at(-1);
  const diagnostics: InkDiagnostic[] = [];
  const { values } = evaluateDefineReading(define, reading.kind, ctx, reading, diagnostics);
  if (!chain || !field || !values.has(field)) return false;
  const besideItems = siblingsIn(chain, reading.fields).some(({ kind }) => kind === "item");
  const line = ctx.lineNumber(from) + 1;
  const character = ctx.characterNumber(from) + 1;
  return !(
    besideItems &&
    diagnostics.some(
      ({ code, source }) =>
        code === IGNORED_LIST_FIELD_CODE &&
        source?.startLineNumber === line &&
        source.startCharacterNumber === character,
    )
  );
}

const holdsPlaced = (value: unknown): boolean =>
  value instanceof ObjectExpression &&
  value.entries.some((entry) => entry.key === PLACED || holdsPlaced(entry.value));

const keepsPlainField = (define: SyntaxNode, ctx: LowerContext): boolean =>
  lowerDefineMembers(define, ctx).properties.some(
    ({ key, name, expr }) => (!key && name === PLACED) || holdsPlaced(expr),
  );

const namesEntry = (entry: ConfigField | null, from: number, offset: number): entry is Exclude<ConfigField, { kind: "item" }> =>
  !!entry && entry.kind !== "item" && from <= entry.keySpan.to && entry.keySpan.from < offset && offset <= entry.keySpan.to;

const defineAt = (tree: Tree, from: number): SyntaxNode | null => {
  let node: SyntaxNode | null = tree.resolveInner(from, 1);
  while (node && node.name !== "LuauDefine") node = node.parent;
  return node;
};

function readFieldStart(tree: Tree, defineFrom: number, from: number, text: string, typed: string): DefineFieldStart | null {
  const define = defineAt(tree, defineFrom);
  if (!define) return null;
  const ctx = { ...createLowerContextFromSource(text), diagnostics: [] };
  if (!(keepsConfigField(define, from, ctx) ?? keepsPlainField(define, ctx))) return null;
  const cursor = configDefineCursor(readDefine(define, ctx.read), from + PLACED.length, ctx.read);
  return cursor && { typed, path: cursor.path, form: cursor.container.form, separated: !isReportedUnseparated(from, ctx) };
}

export function defineFieldStartAt(
  tree: Tree,
  { cursor, define, offset }: { cursor: { entry: ConfigField | null }; define: SyntaxNode; offset: number },
  read: Read,
  uri?: string,
): DefineFieldStart | null {
  // value-level: the source text before the cursor
  const typed = TYPED_KEY.exec(read(define.from, offset))?.[0] ?? "";
  const from = offset - typed.length;
  const { entry } = cursor;
  let to = offset;
  if (typed && namesEntry(entry, from, offset)) to = Math.max(entry.line.to, offset);
  // value-level: the source text after the cursor
  else if (typed) to += REST_OF_KEY.exec(read(offset, define.to))![0].length;
  const after = read(to, tree.length);
  // value-level: the source text after the cursor
  const field = `${PLACED} = 1${ENDS_ENTRY.test(after) ? "" : ","}`;
  const text = `${read(0, from)}${field}${after}`;
  const change = { fromA: from, toA: to, fromB: from, toB: from + field.length };
  return parseSpeculatively(sharedSparkdownParser(uri), tree, change, text, (placed) =>
    readFieldStart(placed, define.from, from, text, typed),
  );
}
