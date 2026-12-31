import { setStructField } from "../../program/StructDefinition";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { LowerContext } from "../lower/context";
import { evaluateConfigDefine } from "../lower/define/configDefineEval";
import { readConfigDefine } from "../lower/define/configDefineReading";
import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { getContextEntry, type VariableLookup } from "../syntax/contextEntries";
import { appliedConfigKind } from "../syntax/amendHeaders";
import { amendModeOf, configDefinitionName } from "../syntax/amendSyntax";
import { defineParentNode } from "../syntax/defineSyntax";
import type { AmendMode } from "../types/definitionTypes";
import { findKeywordNodes } from "../syntax/findKeywordNodes";
import { withoutMorphOwnFields } from "./morphSchema";
import { isRecord } from "./morphValidationRules";
import { plainPoseStates, poseStateProblems, type MorphBody, type MorphIssue } from "./readMorphBody";
import { unreadFields, type UnreadPath } from "./unreadFields";
import { validateMorphDeclaration, type MorphDeclaration } from "./validateMorph";
import type { PlainText } from "../types/diagnosticTypes";

export type MorphContext = { [type: string]: { [name: string]: any } };

export type LocatedMorphIssue = MorphIssue & { related?: { uri: string; message?: PlainText } };

export interface MorphScript {
  read: (from: number, to: number) => string;
  position: (offset: number) => { line: number; character: number };
  tree: Tree;
  isRedefinition?: (from: number) => boolean;
}

export interface WrittenMorph {
  uri: string;
  node: SyntaxNode;
  name: string;
  nameNode: SyntaxNode | null;
  parentNode: SyntaxNode | null;
  parent: string;
  amends?: AmendMode;
  own: MorphBody;
  unread: readonly UnreadPath[];
}

export interface MorphLayer {
  name: string;
  struct: Record<string, unknown>;
  written: boolean;
}

export interface MorphLookups {
  written(name: string): { own: Record<string, unknown>; parent: string } | undefined;
  typeOrder(): Iterable<string>;
  has(type: string, name: string): boolean;
  entry(type: string, name: string): unknown;
}

export const MORPH_WORDS = ["morph"];

export const isMorphNode = (node: SyntaxNode, read: (from: number, to: number) => string): boolean =>
  node.name === "LuauDefine" && appliedConfigKind(node, read) === "morph";

const morphNodesByTree = new WeakMap<Tree, { text: string; nodes: SyntaxNode[] }>();

export function findMorphNodes(tree: Tree, text: string): SyntaxNode[] {
  const memo = morphNodesByTree.get(tree);
  if (memo && memo.text === text) return memo.nodes;
  const read = (from: number, to: number) => text.slice(from, to);
  const nodes = findKeywordNodes(tree, text, MORPH_WORDS, (node) => isMorphNode(node, read));
  morphNodesByTree.set(tree, { text, nodes });
  return nodes;
}

export const contextTypeOrder = (context: object | undefined): readonly string[] =>
  Object.freeze(Object.keys(context ?? {}).filter((type) => isRecord((context as Record<string, unknown>)[type])));

export const contextMorphLookups = (
  context: MorphContext,
  written?: ReadonlyMap<string, { own: Record<string, unknown>; parent: string }>,
): MorphLookups => {
  let types: readonly string[] | undefined;
  return {
    written: (name) => written?.get(name),
    typeOrder: () => (types ??= contextTypeOrder(context)),
    has: (type, name) => getContextEntry(context, type, name) !== undefined,
    entry: (type, name) => getContextEntry(context, type, name),
  };
};

export function compiledAncestorThrough(
  lookups: MorphLookups,
  name: string,
): { struct: Record<string, unknown>; parent?: string } | undefined {
  if (name.startsWith("$")) return undefined;
  const direct = lookups.entry("morph", name);
  if (isRecord(direct)) return { struct: plainPoseStates(direct) };
  for (const type of lookups.typeOrder()) {
    if (type === "morph" || !lookups.has(type, name)) continue;
    const struct = lookups.entry(type, name);
    if (isRecord(struct) && struct["$type"] === type) {
      return { struct: plainPoseStates(struct), parent: type };
    }
  }
  return undefined;
}

export function morphAncestorsThrough(lookups: MorphLookups, name: string): MorphLayer[] {
  const layers: MorphLayer[] = [];
  let unconfirmed: MorphLayer[] = [];
  const seen = new Set<string>([name]);
  let current = lookups.written(name)?.parent;
  while (current && !seen.has(current)) {
    seen.add(current);
    const body = lookups.written(current);
    if (body) {
      layers.push(...unconfirmed, { name: current, struct: body.own, written: true });
      unconfirmed = [];
      current = body.parent;
      continue;
    }
    const found = compiledAncestorThrough(lookups, current);
    if (!found) break;
    unconfirmed.push({ name: current, struct: found.struct, written: false });
    if (found.parent === undefined) {
      layers.push(...unconfirmed);
      unconfirmed = [];
      break;
    }
    current = found.parent;
  }
  return layers;
}

export const morphDefaults = (
  compiled: unknown,
  written: Record<string, unknown> | undefined,
  inherit: (base: any, override: any) => any,
): Record<string, unknown> | undefined => {
  const base = isRecord(compiled) ? compiled : undefined;
  return written ? inherit(base ?? {}, written) : base;
};

export function effectiveMorph(
  base: Record<string, unknown> | undefined,
  ancestors: readonly MorphLayer[],
  own: Record<string, unknown>,
  inherit: (base: any, override: any) => any,
): Record<string, unknown> {
  let result: Record<string, unknown> = isRecord(base) ? base : {};
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    result = inherit(result, ancestors[i]!.struct);
  }
  return inherit(withoutMorphOwnFields(result), own);
}

const RUNTIME_READ_FIELDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["timing", new Set(["trigger"])],
  ["replay", new Set<string>()],
]);

function bakedFields(struct: Record<string, unknown>, sources: WeakMap<object, StructSource>): [Record<string, unknown>, string][] {
  const fields: [Record<string, unknown>, string][] = [];
  const visit = (holder: object, baked: ReadonlySet<string> | null) => {
    if (!Array.isArray(holder)) {
      for (const key of sources.get(holder)?.values.keys() ?? []) {
        if (!baked || baked.has(key)) fields.push([holder as Record<string, unknown>, key]);
      }
    }
    for (const [key, value] of Object.entries(holder)) {
      if (!value || typeof value !== "object") continue;
      visit(value, holder === struct ? (RUNTIME_READ_FIELDS.get(key) ?? baked) : baked);
    }
  };
  visit(struct, null);
  return fields;
}

function unreadVariables(
  struct: Record<string, unknown>,
  sources: WeakMap<object, StructSource>,
  lookup: VariableLookup,
): MorphIssue[] {
  const issues: MorphIssue[] = [];
  for (const [holder, key] of bakedFields(struct, sources)) {
    const source = sources.get(holder);
    const span = source?.values.get(key);
    const name = source?.unresolved?.get(key);
    if (!source || !span || name === undefined || Object.hasOwn(holder, key)) continue;
    (source.unread ??= []).push({ key, span });
    if (lookup(name) !== null) continue;
    const advice = name.includes(".")
      ? `Write the value here, or write the name of a variable whose initial value is a string, number or boolean.`
      : `Give \`${name}\` a string, number or boolean as its initial value, or write the value here.`;
    issues.push({
      from: span.from,
      to: span.to,
      severity: "error",
      message: `A morph needs \`${key}\` before the game starts, and \`${name}\` has no value until then. ${advice}`,
    });
  }
  return issues;
}

export function readWrittenMorphs(scripts: readonly (MorphScript & { uri: string })[], lookup?: VariableLookup): WrittenMorph[] {
  const morphs: WrittenMorph[] = [];
  for (const script of scripts) {
    const ctx: LowerContext = {
      read: script.read,
      lineNumber: (pos) => script.position(pos).line,
      characterNumber: (pos) => script.position(pos).character,
      documentText: () => script.read(0, script.tree.length),
    };
    for (const node of findMorphNodes(script.tree, script.read(0, script.tree.length))) {
      if (script.isRedefinition?.(node.from)) continue;
      const amends = amendModeOf(node, script.read);
      const nameNode = getDescendent("LuauDefineName", node);
      const parentNode = amends ? null : defineParentNode(node);
      const shared = readConfigDefine(node, script.read)!;
      const read = lookup && shared.variables.length > 0 ? evaluateConfigDefine(shared.fields, "morph", ctx, { lookup }) : shared;
      const variables = lookup ? unreadVariables(read.body, read.sources, lookup) : [];
      const own: MorphBody = { struct: read.body, sources: read.sources, issues: [...read.issues, ...variables] };
      morphs.push({
        uri: script.uri,
        node,
        name: configDefinitionName(node, script.read),
        nameNode: nameNode ?? null,
        parentNode,
        parent: parentNode ? script.read(parentNode.from, parentNode.to).trim() : "",
        ...(amends ? { amends } : {}),
        own,
        unread: unreadFields(own.struct, own.sources).map(({ path }) => path),
      });
    }
  }
  return morphs;
}

export function writtenTimingFields(
  ancestors: readonly MorphLayer[],
  own: Record<string, unknown>,
  declared: MorphContext,
): Set<string> {
  const fields = new Set<string>();
  for (const layer of [{ name: "", struct: own, written: true }, ...ancestors]) {
    const timing = (layer.written ? layer.struct : compiledAncestorThrough(contextMorphLookups(declared), layer.name)?.struct)?.["timing"];
    if (isRecord(timing)) for (const field of Object.keys(timing)) fields.add(field);
  }
  return fields;
}

export function inheritedFields(
  effective: Record<string, unknown>,
  own: Record<string, unknown>,
  sources: { get(obj: object): StructSource | undefined },
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const unread = sources.get(own)?.unread;
  for (const [key, value] of Object.entries(effective)) {
    if (key.startsWith("$")) continue;
    if (!Object.hasOwn(own, key)) {
      if (!unread?.some((entry) => entry.key === key)) setStructField(result, key, value);
      continue;
    }
    const written = own[key];
    if (isRecord(value) && isRecord(written)) {
      const nested = inheritedFields(value, written, sources);
      if (Object.keys(nested).length > 0) setStructField(result, key, nested);
    }
  }
  return result;
}

export function validateWithUnwrittenParents(
  decl: MorphDeclaration,
  ancestors: readonly MorphLayer[],
  span: SourceSpan,
  inherit: (base: any, override: any) => any,
): LocatedMorphIssue[] {
  const firstWritten = ancestors.findIndex((layer) => layer.written);
  const defines = ancestors.slice(0, firstWritten < 0 ? ancestors.length : firstWritten);
  if (defines.length === 0) return validateMorphDeclaration(decl);
  let merged: Record<string, unknown> = {};
  for (let i = defines.length - 1; i >= 0; i -= 1) merged = inherit(merged, defines[i]!.struct);
  const own = decl.own.struct;
  const inherited = inheritedFields(withoutMorphOwnFields(merged), own, decl.own.sources);
  if (Object.keys(inherited).length === 0) return validateMorphDeclaration(decl);
  const supplier = (field: string) => defines.find((layer) => Object.hasOwn(layer.struct, field))?.name ?? defines[0]!.name;
  const aliases = new WeakMap<object, { written: object; unwritten: Set<string> }>();
  const fromParent = new WeakSet<object>();
  const mark = (value: unknown) => {
    if (!value || typeof value !== "object" || fromParent.has(value)) return;
    fromParent.add(value);
    for (const child of Object.values(value)) mark(child);
  };
  const combine = (written: Record<string, unknown>, from: Record<string, unknown>): Record<string, unknown> => {
    const combined: Record<string, unknown> = { ...written };
    const unwritten = new Set<string>();
    for (const [key, value] of Object.entries(from)) {
      const mine = Object.hasOwn(written, key) ? written[key] : undefined;
      if (isRecord(mine) && isRecord(value)) {
        setStructField(combined, key, combine(mine, value));
      } else if (!Object.hasOwn(written, key)) {
        mark(value);
        setStructField(combined, key, value);
        unwritten.add(key);
      }
    }
    aliases.set(combined, { written, unwritten });
    return combined;
  };
  const struct = combine(own, inherited);
  const everywhere = { get: () => span } as unknown as Map<string, SourceSpan>;
  const everyItem = new Proxy([] as SourceSpan[], {
    get: (target, prop) => (typeof prop === "string" && /^[0-9]+$/.test(prop) ? span : Reflect.get(target, prop)),
  });
  const atParent: StructSource = { line: span, keys: everywhere, values: everywhere, lines: everywhere, items: everyItem, itemValues: everyItem };
  const base = decl.own.sources;
  const combinedSources = new WeakMap<object, StructSource>();
  const combinedSource = (obj: object, alias: { written: object; unwritten: Set<string> }): StructSource => {
    const known = combinedSources.get(obj);
    if (known) return known;
    const ownSource = base.get(alias.written);
    const lookup = (map: Map<string, SourceSpan> | undefined) =>
      ({ get: (key: string) => map?.get(key) ?? (alias.unwritten.has(key) ? span : undefined) }) as Map<string, SourceSpan>;
    const source: StructSource = {
      ...(ownSource?.line ? { line: ownSource.line } : {}),
      ...(ownSource?.unread ? { unread: ownSource.unread } : {}),
      keys: lookup(ownSource?.keys),
      values: lookup(ownSource?.values),
      lines: lookup(ownSource?.lines),
      items: ownSource?.items ?? [],
      itemValues: ownSource?.itemValues ?? [],
    };
    combinedSources.set(obj, source);
    return source;
  };
  const sources = {
    get: (obj: object) => {
      if (fromParent.has(obj)) return { ...atParent, values: { get: (key: string) => (Object.hasOwn(obj, key) ? span : undefined) } as Map<string, SourceSpan> };
      const alias = aliases.get(obj);
      return alias ? combinedSource(obj, alias) : base.get(obj);
    },
  } as WeakMap<object, StructSource>;
  const issues: LocatedMorphIssue[] = validateMorphDeclaration({
    ...decl,
    own: { ...decl.own, struct, sources },
    ...(Object.hasOwn(inherited, "keyframes") ? { keyframesFromUnwrittenParent: true as const } : {}),
  });
  for (const { group, keyframe, report } of poseStateProblems(inherited)) {
    const label = keyframe === undefined ? `\`rest.${group}.state\`` : `\`keyframes\` (keyframe ${keyframe + 1})`;
    const field = keyframe === undefined ? "rest" : "keyframes";
    issues.push({ from: span.from, to: span.to, severity: "error", message: `${label}, inherited from \`${supplier(field)}\`: ${report.message.value}` });
  }
  return issues;
}
