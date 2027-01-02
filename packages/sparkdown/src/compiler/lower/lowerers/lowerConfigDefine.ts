import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { configDefinitionName, defineKeywordAround } from "../../syntax/amendSyntax";
import { type ConfigDefineKind, defineHeader } from "../../syntax/defineSyntax";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  type ConfigDefineReport,
  replayConfigDefineReport,
} from "../define/configDefineBody";
import {
  type ConfigEvaluation,
  type ConfigField,
  evaluateConfigDefine,
  fieldsInBlocks,
} from "../define/configDefineEval";
import type { CompiledBlock, InkDiagnostic } from "../types";
import { lowerStructDeclaration } from "../define/configDefineDeclaration";
import { ConfigVariable, holdsUnpublished, keysOfBody, withoutVariables } from "../define/defineScalars";
import { ContextVariable } from "../../syntax/contextEntries";
import { AstExprGlobal } from "../../typecheck/luau/Ast";
import type { WrittenValue } from "../../types/definitionTypes";

interface ReportedReading {
  fields: ConfigField[];
  report: ConfigDefineReport;
}

export function evaluateDefineReading(
  define: SyntaxNode,
  kind: ConfigDefineKind,
  ctx: LowerContext,
  { fields, report }: ReportedReading,
  diagnostics: InkDiagnostic[],
): ConfigEvaluation {
  const dropped = replayConfigDefineReport(report, ctx);
  return evaluateConfigDefine(fields, kind, ctx, {
    variables: true,
    diagnostics,
    keyword: defineKeywordAround(define, (from, to) => ctx.read(from, to)),
    dropped,
  });
}

export function lowerConfigDefine(
  nodeRef: SparkdownSyntaxNodeRef,
  kind: ConfigDefineKind,
  ctx: LowerContext,
  reading: ReportedReading,
): CompiledBlock {
  const diagnostics: InkDiagnostic[] = [];
  const { body, sources, values } = evaluateDefineReading(nodeRef.node, kind, ctx, reading, diagnostics);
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
    nameNode,
    ctx,
    diagnostics,
  });
  const writtenIn = (fields: readonly ConfigField[]) => fields.flatMap((field): WrittenValue[] => {
    if (field.kind !== "field") return [];
    const line = ctx.read(field.line.from, field.line.to).trim();
    const value = values.get(field);
    const known = value instanceof ConfigVariable ? value.published : withoutVariables(value);
    const read = value instanceof ConfigVariable && known === undefined && field.value.kind === "scalar" ? field.value.expr : undefined;
    return [
      {
        property: field.key,
        key: field.key,
        written: kind === "style" ? ctx.read(field.value.span.from, field.value.span.to) : (field.written ?? line),
        line,
        value: read instanceof AstExprGlobal ? new ContextVariable(read.name) : known,
        table: field.value.kind === "table" && !Array.isArray(value),
        runtime: holdsUnpublished(value),
        nil: field.written === "nil",
      },
    ];
  });
  const inner = kind === "style" ? writtenIn(fieldsInBlocks(reading.fields)) : [];
  block.writtenValues = { type: kind, name, values: writtenIn(reading.fields), keys: keysOfBody(body), ...(inner.length > 0 ? { inner } : {}) };
  return block;
}
