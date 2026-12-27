import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendModeOf } from "../../syntax/amendSyntax";
import { defineHeader, defineMemberContent, isDefineMethodCall } from "../../syntax/defineSyntax";
import { isStatement, treeOf } from "../../syntax/cstTraversal";
import { mergeShapes } from "../../syntax/definitionShapes";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { findOwnDeclarationName } from "../../syntax/luauTreeHelpers";
import { readLuauType } from "../../typecheck/bridge/readLuauAst";
import { lineIndexFor } from "../../typecheck/bridge/luauDocumentCache";
import type { DefinitionLayerByName, DefinitionShape, WrittenNames } from "../../types/definitionTypes";
import type { LowerContext } from "../context";
import type { ConfigField, ConfigValue } from "./configDefineEval";
import { type ConfigDefineReading, type DefineFields, readDefine } from "./configDefineReading";
import { fieldAnnotations } from "./fieldAnnotations";
import { KEYFRAMES_KEY } from "./structSource";
import { ANY_NAMES, WrittenNamesReader } from "./writtenNames";

const POSITIONED_KINDS: ReadonlySet<string> = new Set(["animation", "texteffect"]);

type FieldLevel = Pick<DefineFields, "fields"> & { openKeys?: DefineFields["openKeys"] };

type Declares = NonNullable<DefinitionShape["declares"]>;

interface TypedNames {
  ofField(field: ConfigField): WrittenNames | undefined;
  ofLevel(fields: readonly ConfigField[]): WrittenNames | undefined;
}

const UNTYPED: TypedNames = { ofField: () => undefined, ofLevel: () => undefined };

function typedNames(define: SyntaxNode, fields: readonly ConfigField[], ctx: LowerContext): TypedNames {
  const written = ctx.read(define.from, define.to);
  if (!written.includes(":") || !ctx.documentText) return UNTYPED;
  const { ofFields, ofLevels } = fieldAnnotations(define, fields, treeOf(define), written);
  if (ofFields.size === 0 && ofLevels.size === 0) return UNTYPED;
  const text = ctx.documentText();
  const index = lineIndexFor(text, ctx.luauCache);
  const reader = new WrittenNamesReader(ctx, define.from);
  const isResolved = isStatement(define);
  const namesOf = (annotation: SyntaxNode | undefined): WrittenNames | undefined =>
    annotation && (isResolved ? reader.namesOf(readLuauType(annotation, text, index)) : ANY_NAMES);
  return { ofField: (field) => namesOf(ofFields.get(field)), ofLevel: (fields) => namesOf(ofLevels.get(fields)) };
}

export function listedKeyframes(type: string, path: readonly string[], value: ConfigValue): ConfigValue {
  if (value.kind !== "table" || path.length !== 1 || path[0] !== KEYFRAMES_KEY || !POSITIONED_KINDS.has(type)) {
    return value;
  }
  const keyed = value.fields.filter((field) => field.kind !== "item");
  if (keyed.length === 0 || keyed.length < value.fields.length) return value;
  const isPosition = (field: ConfigField) => field.kind !== "item" && isKeyframePosition(field.key);
  const positioned = value.fields.filter(isPosition);
  if (positioned.length === 0) {
    return { ...value, fields: [{ kind: "item", line: value.span, value }] };
  }
  return {
    ...value,
    fields: positioned.flatMap((field): ConfigField[] =>
      field.kind === "field" ? [{ kind: "item", line: field.line, value: field.value }] : [],
    ),
  };
}

const isEmpty = (shape: DefinitionShape): boolean =>
  !shape.declares && !shape.open && !shape.keys && !shape.items;

function valueShape(
  type: string,
  path: readonly string[],
  value: ConfigValue | undefined,
  within: Declares | undefined,
  types: TypedNames,
): DefinitionShape {
  if (value?.kind !== "table") return {};
  return levelShape(type, path, listedKeyframes(type, path, value) as typeof value, within, types);
}

function levelShape(
  type: string,
  path: readonly string[],
  level: FieldLevel,
  within: Declares | undefined,
  types: TypedNames,
): DefinitionShape {
  const keys = new Map<string, DefinitionShape>();
  let items: DefinitionShape | undefined;
  for (const field of level.fields) {
    if (field.kind === "item") {
      const item = valueShape(type, [...path, "0"], field.value, within, types);
      if (!isEmpty(item)) items = mergeShapes(items, item);
      continue;
    }
    const declares = field.declared ? "own" : within;
    const inner = within === "own" ? "own" : declares && "within";
    const written = declares && types.ofField(field);
    const shape: DefinitionShape = {
      ...valueShape(type, [...path, field.key], field.kind === "field" ? field.value : undefined, inner, types),
      ...(declares ? { declares } : {}),
      ...(written ? { written } : {}),
    };
    if (!isEmpty(shape)) keys.set(field.key, mergeShapes(keys.get(field.key), shape));
  }
  const listed = level.fields.some((field) => field.kind === "item");
  const openWritten = level.openKeys && types.ofLevel(level.fields);
  return {
    ...(level.openKeys ? { open: level.openKeys } : {}),
    ...(openWritten ? { openWritten } : {}),
    ...(keys.size > 0 || (within && !listed) ? { keys: Object.fromEntries(keys) } : {}),
    ...(items ? { items } : {}),
  };
}

function methodNames(define: SyntaxNodeLike, ctx: LowerContext): string[] {
  const names: string[] = [];
  for (let child = defineMemberContent(define)?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name !== "LuauMethodDefinition" && child.name !== "LuauFunctionDefinition") continue;
    if (isDefineMethodCall(child, (pos) => ctx.lineNumber(pos))) continue;
    const holder = child.name === "LuauMethodDefinition" ? child : findOwnDeclarationName(child);
    const name = holder ? getDescendent("LuauFunctionName", holder) : null;
    if (name) names.push(ctx.read(name.from, name.to));
  }
  return names;
}

export function definitionLayerOf(
  define: SyntaxNode,
  ctx: LowerContext,
  reading: ConfigDefineReading | null,
): DefinitionLayerByName | undefined {
  const header = defineHeader(define);
  if (!header) return undefined;
  const written = (node: SyntaxNodeLike | null | undefined) => (node ? ctx.read(node.from, node.to).trim() : "");
  const kind = written(getDescendent("LuauDefineKindName", header));
  const name = written(getDescendent("LuauDefineName", header));
  const amends = amendModeOf(define, (from, to) => ctx.read(from, to)) !== undefined;
  const parent = !amends && kind && written(getDescendent("LuauDefineParentName", header));
  if (!name) return undefined;
  const level = reading ?? readDefine(define, (from, to) => ctx.read(from, to));
  const methods = reading ? [] : methodNames(define, ctx);
  const fields = levelShape(kind || name, [], level, kind || amends ? undefined : "own", typedNames(define, level.fields, ctx));
  const shape = mergeShapes(fields, {
    ...(methods.length > 0
      ? { keys: Object.fromEntries(methods.map((method) => [method, { declares: "own" as const }])) }
      : {}),
  });
  if (isEmpty(shape) && !parent) return undefined;
  return {
    [kind || name]: {
      [kind ? name : "$default"]: {
        ...(parent ? { parents: [parent] } : {}),
        ...(isEmpty(shape) ? {} : { shape }),
      },
    },
  };
}
