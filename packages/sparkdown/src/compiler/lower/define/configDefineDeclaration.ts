import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { LowerContext } from "../context";
import { wrapInWeave } from "../weave/blockWrappers";
import { buildDebugMetadata } from "../weave/debugMetadata";
import {
  contextValueToExpression,
  onlyVariables,
  withoutVariables,
} from "./defineScalars";
import {
  KEYFRAMES_KEY,
  keyframesAsList,
  type SourceSpan,
  type StructSource,
} from "./structSource";
import {
  validateFramingBody,
  validateStreamBody,
} from "../validation/validateConfigDefineBody";
import type { ConfigDefineKind } from "../../syntax/defineSyntax";
import { validateAndLowerTextEffectBody } from "../validation/validateTextEffectBody";

export type StructKind = ConfigDefineKind;

export interface StructDeclarationInput {
  type: StructKind;
  name: string;
  parent: string;
  body: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  nameNode: SourceSpan;
  ctx: LowerContext;
  diagnostics: InkDiagnostic[];
}

export function lowerStructDeclaration({
  type,
  name,
  parent,
  body,
  sources,
  nameNode,
  ctx,
  diagnostics,
}: StructDeclarationInput): CompiledBlock {
  if (type === "framing") {
    diagnostics.push(...validateFramingBody(body, sources.get(body), nameNode, ctx));
  }
  if (type === "stream") {
    diagnostics.push(...validateStreamBody(body, sources.get(body), nameNode, ctx));
  }
  if ((type === "animation" || type === "texteffect") && KEYFRAMES_KEY in body) {
    const rawKeyframes = body[KEYFRAMES_KEY];
    if (
      type === "texteffect" &&
      rawKeyframes &&
      typeof rawKeyframes === "object" &&
      !Array.isArray(rawKeyframes) &&
      Object.keys(rawKeyframes).length === 0
    ) {
      body[KEYFRAMES_KEY] = [];
    } else {
      body[KEYFRAMES_KEY] = keyframesAsList(rawKeyframes);
    }
  }
  if (type === "texteffect") {
    diagnostics.push(...validateAndLowerTextEffectBody(body, sources, nameNode, ctx));
  }

  const literal = withoutVariables(body);
  const struct: Record<string, unknown> = {
    $type: type,
    $name: name,
    ...(parent ? { $extends: parent } : {}),
    ...literal,
  };
  if (type === "style" && literal === body) {
    return {
      content: [],
      context: { [type]: { [name]: struct } },
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
  }

  const declared = type === "style" ? onlyVariables(body) : body;
  const defineExpr = new FunctionCall(new Identifier("__defs"), [
    new ObjectExpression(
      Object.entries(declared).map(
        ([k, v]) => new ObjectExpressionEntry(k, contextValueToExpression(v)),
      ),
    ),
    new StringExpression([new Text(name)]),
    new StringExpression([new Text(type)]),
    new StringExpression([new Text(type === "style" ? "" : parent)]),
  ]);
  const variableIdentifier = new Identifier(`$${type}_${name}`);
  variableIdentifier.debugMetadata = buildDebugMetadata(
    nameNode.from,
    nameNode.to,
    ctx,
  );
  const declaration = new VariableAssignment({
    variableIdentifier,
    assignedExpression: defineExpr,
    isGlobalDeclaration: true,
    isDefineDeclaration: true,
  });
  const block = wrapInWeave([declaration]);
  block.context = { [type]: { [name]: struct } };
  if (diagnostics.length > 0) {
    block.diagnostics = [...(block.diagnostics ?? []), ...diagnostics];
  }
  return block;
}
