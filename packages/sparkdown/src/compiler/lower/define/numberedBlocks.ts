import type { SyntaxNode } from "@lezer/common";
import type { NumberedBlock } from "../../syntax/numberedBlocks";
import type { FieldText } from "../../syntax/unassignedFields";
import { AstExprConstantNumber } from "../../typecheck/luau/Ast";
import { type ConfigField, type ConfigValue, readDefine } from "./configDefineReading";

function holdsNumberKey(define: SyntaxNode): boolean {
  const cursor = define.cursor();
  do if (cursor.name === "LuauTableIndexDeclaration") return true;
  while (cursor.next() && cursor.from < define.to);
  return false;
}

const isUnfinished = (value: ConfigValue): boolean =>
  value.kind === "scalar"
    ? value.reported
    : value.close >= value.span.to ||
      value.fields.some(
        (field) => field.kind === "pending" || (field.kind === "item" && field.misread === true) || isUnfinished(field.value),
      );

function blocksIn(fields: readonly ConfigField[], found: NumberedBlock[]): NumberedBlock[] {
  for (const field of fields) {
    if (field.kind === "pending" || field.value.kind !== "table" || field.value.form !== "block") continue;
    const { value } = field;
    const items = value.fields.filter((item) => item.kind === "item");
    const keys = items.flatMap(({ numberKey }) =>
      numberKey?.expr instanceof AstExprConstantNumber ? [{ value: numberKey.expr.value, ...numberKey.span }] : [],
    );
    if (keys.length > 0 && !isUnfinished(value)) {
      found.push({ from: value.span.from, to: value.span.to, listed: items.filter((item) => item.number === undefined).length, keys });
    }
    blocksIn(value.fields, found);
  }
  return found;
}

export const numberedBlocks = (defines: readonly SyntaxNode[], { read }: FieldText): NumberedBlock[] =>
  defines.flatMap((define) => (holdsNumberKey(define) ? blocksIn(readDefine(define, read).fields, []) : []));
