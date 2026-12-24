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
import { writtenValuesIn } from "../define/writtenValues";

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
  const read = new Map([...values].flatMap(([field, value]) => (field.kind === "field" ? [[field.keySpan.from, value]] : [])));
  block.writtenValues = writtenValuesIn(
    nodeRef.node,
    kind,
    name,
    (_, key) => {
      const value = read.get(key.from);
      return value instanceof ConfigVariable ? undefined : withoutVariables(value);
    },
    ctx,
  );
  return block;
}
