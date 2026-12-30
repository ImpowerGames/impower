import { parseSpeculatively } from "@impower/textmate-grammar-tree/src/tree/utils/parseSpeculatively";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ObjectExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { sharedSparkdownParser } from "../../syntax/parser";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { evaluateDefineReading } from "../lowerers/lowerConfigDefine";
import { lowerDefineMembers } from "../lowerers/lowerLuauDefine";
import { type ConfigField, configDefineCursor, type ConfigDefineContainer, defineReadingContext, readConfigDefine, readDefine } from "./configDefineReading";
import { isReportedUnseparated } from "./defineScalars";
import { wordedCode } from "../../diagnostics/wordedDiagnostics";
import { IGNORED_FIELD_CODES } from "./structSource";

export interface DefineFieldStart {
  path: string[];
  form: ConfigDefineContainer["form"];
  separated: boolean;
}

type Read = (from: number, to: number) => string;

const PLACED = "placed_field_at_cursor";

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
      (diagnostic) =>
        IGNORED_FIELD_CODES.has(wordedCode(diagnostic)) &&
        diagnostic.source?.startLineNumber === line &&
        diagnostic.source.startCharacterNumber === character,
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

const defineAt = (tree: Tree, from: number): SyntaxNode | null => {
  let node: SyntaxNode | null = tree.resolveInner(from, 1);
  while (node && node.name !== "LuauDefine") node = node.parent;
  return node;
};

function readFieldStart(tree: Tree, defineFrom: number, from: number, read: Read): DefineFieldStart | null {
  const define = defineAt(tree, defineFrom);
  if (!define) return null;
  const ctx = { ...defineReadingContext(define, read), diagnostics: [] };
  if (!(keepsConfigField(define, from, ctx) ?? keepsPlainField(define, ctx))) return null;
  const cursor = configDefineCursor(readDefine(define, ctx.read), from + PLACED.length, ctx.read);
  return cursor && { path: cursor.path, form: cursor.container.form, separated: !isReportedUnseparated(from, ctx) };
}

export function defineFieldStartAt(
  tree: Tree,
  { define, from, to }: { define: SyntaxNode; from: number; to: number },
  read: Read,
  uri?: string,
): DefineFieldStart | null {
  const field = `${PLACED} = 1\n`;
  const text = `${read(0, from)}${field}${read(to, tree.length)}`;
  const change = { fromA: from, toA: to, fromB: from, toB: from + field.length };
  return parseSpeculatively(sharedSparkdownParser(uri), tree, change, text, (placed) =>
    readFieldStart(placed, define.from, from, (start, end) => text.slice(start, end)),
  );
}
