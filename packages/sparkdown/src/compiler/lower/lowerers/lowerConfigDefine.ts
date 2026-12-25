import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { configDefinitionName, defineKeywordAround } from "../../syntax/amendSyntax";
import { type ConfigDefineKind, defineHeader } from "../../syntax/defineSyntax";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  type ConfigDefineReport,
  replayConfigDefineReport,
} from "../define/configDefineBody";
import {
  type ConfigField,
  evaluateConfigDefine,
} from "../define/configDefineEval";
import type { CompiledBlock, InkDiagnostic } from "../types";
import { lowerStructDeclaration } from "../define/configDefineDeclaration";
import { ConfigVariable, withoutVariables } from "../define/defineScalars";
import { ContextVariable } from "../../syntax/contextEntries";
import { AstExprGlobal } from "../../typecheck/luau/Ast";
import type { WrittenValue } from "../../types/definitionTypes";

export function lowerConfigDefine(
  nodeRef: SparkdownSyntaxNodeRef,
  kind: ConfigDefineKind,
  ctx: LowerContext,
  reading: { fields: ConfigField[]; report: ConfigDefineReport },
): CompiledBlock {
  const dropped = replayConfigDefineReport(reading.report, ctx);
  const diagnostics: InkDiagnostic[] = [];
  const { body, sources, references, values } = evaluateConfigDefine(reading.fields, kind, ctx, {
    variables: true,
    diagnostics,
    keyword: defineKeywordAround(nodeRef.node, (from, to) => ctx.read(from, to)),
    dropped,
  });
  const header = defineHeader(nodeRef.node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  const name = configDefinitionName(nodeRef.node, (from, to) => ctx.read(from, to));
  if (!nameNode || !name) return {};
  const parentNode = header ? getDescendent("LuauDefineParentName", header) : null;
  const parent = parentNode ? ctx.read(parentNode.from, parentNode.to).trim() : "";
  const block = lowerStructDeclaration({
    type: kind,
    name,
    parent,
    body,
    sources,
    references,
    nameNode,
    ctx,
    diagnostics,
  });
  const written = reading.fields.flatMap((field): WrittenValue[] => {
    if (field.kind !== "field") return [];
    const line = ctx.read(field.line.from, field.line.to).trim();
    const value = values.get(field);
    const known = value instanceof ConfigVariable ? undefined : withoutVariables(value);
    const read = value instanceof ConfigVariable && field.value.kind === "scalar" ? field.value.expr : undefined;
    return [
      {
        property: ctx.read(field.keySpan.from, field.keySpan.to).trim(),
        key: field.key,
        written: field.written ?? line,
        line,
        value: read instanceof AstExprGlobal ? new ContextVariable(read.name) : known,
        table: field.value.kind === "table" && !Array.isArray(value),
        runtime: known !== value,
        nil: field.written === "nil",
      },
    ];
  });
  block.writtenValues = { type: kind, name, values: written };
  return block;
}
