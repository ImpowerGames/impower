import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { LowerContext } from "../context";
import { wrapInWeave } from "../weave/blockWrappers";
import { isBuiltInTagName } from "../../../display/storyTags";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";
import type { ValueCheck } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ValueCheck";
import {
  ConfigVariable,
  contextValueToExpression,
  onlyVariables,
  withoutVariables,
} from "./defineScalars";
import {
  KEYFRAMES_KEY,
  keyframesAsList,
  OFFSET_KEY,
  type SourceSpan,
  type StructSource,
} from "./structSource";
import { poseContainers } from "../../syntax/morphPoseStates";
import { validateFramingBody } from "../validation/validateConfigDefineBody";
import type { ConfigDefineKind } from "../../syntax/defineSyntax";
import { validateAndLowerTextEffectBody } from "../validation/validateTextEffectBody";
import { namesDefinition } from "../../types/mergedBlock";
import ownDiagnostics from "./configDefineDeclaration.diagnostics.ts";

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

function acceptPoseNames(body: Record<string, unknown>): void {
  for (const { pose } of poseContainers(body)) {
    for (const [key, value] of Object.entries(pose)) {
      const expression = value instanceof ConfigVariable ? value.expression : null;
      if (key !== OFFSET_KEY && expression instanceof DefinitionReference) expression.warnsOfUnknownName = false;
    }
  }
}

function readFromContext(style: Record<string, unknown>): void {
  for (const value of Object.values(style)) {
    if (value instanceof ConfigVariable) {
      if (value.expression instanceof DefinitionReference) value.expression.isPublishedOnly = true;
    } else if (value && typeof value === "object" && !Array.isArray(value) && !namesDefinition(value as Record<string, unknown>)) {
      readFromContext(value as Record<string, unknown>);
    }
  }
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
  const checks: ValueCheck[] = [];
  if (type === "framing") {
    diagnostics.push(...validateFramingBody(body, sources.get(body), nameNode, ctx, checks));
  }
  if ((type === "animation" || type === "texteffect") && KEYFRAMES_KEY in body) {
    body[KEYFRAMES_KEY] = keyframesAsList(body[KEYFRAMES_KEY], type === "texteffect");
  }
  if (type === "texteffect") {
    if (isBuiltInTagName(name)) {
      diagnostics.push({
        report: report(ownDiagnostics["text-effect-named-as-tag"], { name, tag: name.toLowerCase() }),
        source: makeSource(nameNode.from, nameNode.to, ctx),
      });
    }
    diagnostics.push(...validateAndLowerTextEffectBody(body, sources, nameNode, ctx, checks));
  }

  if (type === "morph") acceptPoseNames(body);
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

  if (type === "style") readFromContext(body);
  const declared = type === "style" ? onlyVariables(body) : body;
  const table = ObjectExpression.ofProperties(
    Object.entries(declared).map(
      ([k, v]) => new ObjectExpressionEntry(k, contextValueToExpression(v)),
    ),
  );
  table.addChecks(checks);
  const defineExpr = new FunctionCall(new Identifier("__defs"), [
    table,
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
