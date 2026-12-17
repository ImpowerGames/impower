import { type SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types/SparkdownCompilerConfig";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { type ConfigDefineValueAt, readConfigDefine } from "@impower/sparkdown/src/compiler/lower/lowerers/configDefineReading";
import { type ConfigField, constantNumber, GLOBAL_NUMBERS } from "@impower/sparkdown/src/compiler/lower/lowerers/lowerConfigDefine";
import { MORPH_LITERAL_KEYS, MORPH_LITERAL_LIST_KEYS } from "@impower/sparkdown/src/compiler/morph/morphSchema";
import { AstExprConstantNumber, AstExprUnary, type AstExpr } from "@impower/sparkdown/src/compiler/typecheck/Ast";
import { STDLIB_CONSTANTS } from "@impower/sparkdown/src/runtime/StdLib";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";
import { valueSpacing } from "./configCursor";

const MATH = "math.";

const DESCRIPTIONS: Record<string, string> = {
  Infinity: "positive infinity",
  NaN: "not a number (NaN)",
  "math.huge": "positive infinity, larger than any other number",
  "math.pi": "π, the ratio of a circle's circumference to its diameter",
  "math.tau": "τ, twice π",
  "math.sqrt2": "the square root of 2",
  "math.e": "e, the base of the natural logarithm",
  "math.phi": "φ, the golden ratio",
  "math.nan": "not a number (NaN)",
};

const NUMBER_NAMES: ReadonlyMap<string, number> = new Map([
  ...GLOBAL_NUMBERS,
  ...Object.entries(STDLIB_CONSTANTS).filter(
    (entry): entry is [string, number] => entry[0].startsWith(MATH) && typeof entry[1] === "number",
  ),
]);

const STRING_NODES = new Set([
  "LuauString",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
]);

const NAME_BEFORE = /[\p{L}\p{N}_]*$/u;

const NAME_AFTER = /^[\p{L}\p{N}_]*/u;

const numberText = (value: number) => (Number.isNaN(value) ? "NaN" : String(value));

const describe = (name: string, value: number) =>
  `${DESCRIPTIONS[name] ?? "a constant"}${Number.isFinite(value) ? `, ${numberText(value)}` : ""}`;

const defaultAt = (root: unknown, path: string[]): unknown => {
  let value = root;
  for (const part of path) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
};

const readsNumber = (
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  kind: string,
  name: string,
  path: string[],
) =>
  [
    program?.context?.[kind]?.[`$default:${name}`],
    program?.context?.[kind]?.["$default"],
    config?.definitions?.optionals?.[kind]?.["$optional"],
  ].some((root) => typeof defaultAt(root, path) === "number");

export const addDefineNumberCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  kind: string,
  name: string,
  path: string[],
  value: ConfigDefineValueAt,
) => {
  if (kind === "style" || (kind === "morph" && MORPH_LITERAL_KEYS.has(path[path.length - 1] ?? ""))) return;
  if (!readsNumber(program, config, kind, name, path)) return;
  if (getStack<SparkdownNodeName>(tree, offset, -1).some((node) => STRING_NODES.has(node.name))) return;
  const position = document.positionAt(offset);
  const line = document.getLineText(position.line);
  const before = line.slice(0, position.character);
  const typed = NAME_BEFORE.exec(before)![0];
  const from = offset - typed.length;
  const to = offset + NAME_AFTER.exec(line.slice(position.character))![0].length;
  const range = document.range(from, to);
  const prefix = before.slice(0, before.length - typed.length);
  if (prefix.endsWith(".")) {
    if (!/(?:^|[^\p{L}\p{N}_.])math\.$/u.test(prefix)) return;
    for (const [constant, number] of NUMBER_NAMES) {
      if (!constant.startsWith(MATH)) continue;
      const member = constant.slice(MATH.length);
      completions.set(constant, {
        label: member,
        filterText: member,
        textEdit: { range, newText: member },
        labelDetails: { description: "number" },
        detail: describe(constant, number),
        kind: CompletionItemKind.Constant,
      });
    }
    return;
  }
  const spacing = valueSpacing(value, from, (start, end) => document.read(start, end));
  for (const [constant, number] of NUMBER_NAMES) {
    completions.set(constant, {
      label: constant,
      filterText: constant,
      textEdit: { range, newText: `${spacing}${constant}` },
      labelDetails: { description: "number" },
      detail: describe(constant, number),
      kind: CompletionItemKind.Constant,
    });
  }
};

const isPlainLiteral = (expr: AstExpr): boolean =>
  expr instanceof AstExprConstantNumber || (expr instanceof AstExprUnary && expr.expr instanceof AstExprConstantNumber);

const scalarExprAt = (
  kind: string,
  fields: ConfigField[],
  offset: number,
  containerKey: string,
): { expr: AstExpr; from: number; to: number } | null => {
  for (const field of fields) {
    if (field.kind === "pending") continue;
    const value = field.value;
    if (value.kind === "table") {
      const inner = scalarExprAt(kind, value.fields, offset, field.kind === "field" ? field.key : "");
      if (inner) return inner;
    } else if (value.span.from <= offset && offset <= value.span.to) {
      const literal =
        kind === "morph" &&
        (field.kind === "item" ? MORPH_LITERAL_LIST_KEYS.has(containerKey) : MORPH_LITERAL_KEYS.has(field.key));
      return literal ? null : { expr: value.expr, from: value.span.from, to: value.span.to };
    }
  }
  return null;
};

export const getDefineNumberHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const define = getStack<SparkdownNodeName>(tree, offset, 1).find((node) => node.name === "LuauDefine");
  if (!define) return null;
  const read = (from: number, to: number) => document.read(from, to);
  const reading = readConfigDefine(define, read);
  if (!reading || reading.kind === "style") return null;
  const scalar = scalarExprAt(reading.kind, reading.fields, offset, "");
  if (!scalar || isPlainLiteral(scalar.expr)) return null;
  const { expr, from, to } = scalar;
  const number = constantNumber(expr);
  if (number === null) return null;
  const text = read(from, to).trim();
  const value = NUMBER_NAMES.has(text)
    ? `\`${text}\`: a number, ${describe(text, number)}.`
    : `Constant arithmetic, read as the number \`${numberText(number)}\`.`;
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(from, to),
  };
};
