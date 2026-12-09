import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import {
  AstExpr,
  AstExprConstantNumber,
  AstExprError,
  AstExprConstantString,
  AstExprTable,
  QuoteStyle,
  TableItemKind,
} from "../../typecheck/Ast";
import type { LowerContext } from "../context";
import { nodeNameSet } from "../../utils/nodeNameSet";
import { stringLiteralBytes } from "../../utils/stringLiteralValue";
import { isUtf8, luauBytesText } from "../../../program/luauBytes";
import { nodeWithin, offsetAt, rangeOf, type LuauSource } from "../utils/luauAst";
import { reportValueInVain } from "../utils/lineContinuation";
import { validateAssignmentValue } from "../utils/validateAssignmentValue";
import { asOneValue, lowerExpression } from "./lowerExpression";

export function lowerTable(
  table: AstExprTable,
  source: LuauSource,
  ctx: LowerContext,
): ObjectExpression {
  const entries: ObjectExpressionEntry[] = [];
  let arrayIndex = 1;
  let spreadsLast = false;
  for (const item of table.items) {
    if (item.kind === TableItemKind.List) {
      reportValueInVain(item.value, source, ctx);
      const value = lowerExpression(item.value, source, ctx);
      if (value) {
        entries.push(new ObjectExpressionEntry(arrayIndex++, value));
        spreadsLast = true;
      }
      continue;
    }
    let key: ObjectExpressionKey | null = null;
    if (item.kind === TableItemKind.Record) {
      key = (item.key as AstExprConstantString).value || null;
    } else if (item.key) {
      key = staticKey(item.key, ctx);
      if (key === null) {
        const computed = lowerExpression(item.key, source, ctx);
        key = computed ? asOneValue(computed) : null;
      }
    }
    if (item.value instanceof AstExprError && item.key) {
      const operation = nodeWithin(
        source,
        offsetAt(item.key.location.end, ctx),
        offsetAt(item.value.location.end, ctx),
        ASSIGNMENT_OPERATION,
      );
      if (operation) validateAssignmentValue(operation, ctx);
    }
    const value = lowerExpression(item.value, source, ctx);
    if (key !== null && value) {
      entries.push(new ObjectExpressionEntry(key, asOneValue(value)));
      spreadsLast = false;
    }
  }
  return new ObjectExpression(entries, spreadsLast);
}

const ASSIGNMENT_OPERATION = nodeNameSet(["LuauAssignmentOperation"]);

function staticKey(key: AstExpr, ctx: LowerContext): string | number | null {
  if (key instanceof AstExprConstantNumber) {
    return key.malformed || Number.isNaN(key.value) ? null : key.value;
  }
  if (!(key instanceof AstExprConstantString)) return null;
  const range = rangeOf(key.location, ctx);
  const bytes = stringLiteralBytes(
    ctx.read(range.from, range.to),
    key.quoteStyle === QuoteStyle.QuotedRaw,
  );
  return isUtf8(bytes) ? luauBytesText(bytes) : null;
}
