import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { LowerContext } from "../context";
import { wrapInWeave } from "../weave/blockWrappers";
import { isBuiltInTagName } from "../../../display/storyTags";
import { ErrorType } from "../../types/Error";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";
import type { ValueReferences } from "./configDefineEval";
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

export type StructKind = ConfigDefineKind;

export interface StructDeclarationInput {
  type: StructKind;
  name: string;
  parent: string;
  body: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  references: ValueReferences;
  nameNode: SourceSpan;
  ctx: LowerContext;
  diagnostics: InkDiagnostic[];
}

function withoutPoseEntries(body: Record<string, unknown>, references: ValueReferences): ValueReferences {
  const kept = new Map(references);
  for (const { pose } of poseContainers(body)) {
    for (const [key, value] of Object.entries(pose)) {
      if (key !== OFFSET_KEY) kept.delete(value);
    }
  }
  return kept;
}

function referencesHeldBy(value: unknown, references: ValueReferences): VariableReference[] {
  const reference = references.get(value);
  if (reference) return [reference];
  if (!value || typeof value !== "object" || value instanceof ConfigVariable) return [];
  return Object.values(value).flatMap((item) => referencesHeldBy(item, references));
}

export function lowerStructDeclaration({
  type,
  name,
  parent,
  body,
  sources,
  references,
  nameNode,
  ctx,
  diagnostics,
}: StructDeclarationInput): CompiledBlock {
  if (type === "framing") {
    diagnostics.push(...validateFramingBody(body, sources.get(body), nameNode, ctx));
  }
  if ((type === "animation" || type === "texteffect") && KEYFRAMES_KEY in body) {
    body[KEYFRAMES_KEY] = keyframesAsList(body[KEYFRAMES_KEY], type === "texteffect");
  }
  if (type === "texteffect") {
    if (isBuiltInTagName(name)) {
      diagnostics.push({
        message: `Text effect \`${name}\` shares its name with the built-in \`<${name.toLowerCase()}>\` tag; \`<${name}>\` will play the built-in tag, not this effect.`,
        severity: ErrorType.Warning,
        source: makeSource(nameNode.from, nameNode.to, ctx),
      });
    }
    diagnostics.push(...validateAndLowerTextEffectBody(body, sources, nameNode, ctx));
  }

  const held = referencesHeldBy(body, type === "morph" ? withoutPoseEntries(body, references) : references);
  const literal = withoutVariables(body);
  const struct: Record<string, unknown> = {
    $type: type,
    $name: name,
    ...(parent ? { $extends: parent } : {}),
    ...literal,
  };
  if (type === "style" && literal === body && held.length === 0) {
    return {
      content: [],
      context: { [type]: { [name]: struct } },
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
  }

  const declared = type === "style" ? onlyVariables(body) : body;
  const table = ObjectExpression.ofProperties(
    Object.entries(declared).map(
      ([k, v]) => new ObjectExpressionEntry(k, contextValueToExpression(v)),
    ),
  );
  table.addCheckedReferences(held);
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
