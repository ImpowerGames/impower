import { type SyntaxNode } from "@lezer/common";
import { setStructField } from "../../../program/StructDefinition";
import { sparkleAttributeName, sparkleClosureAttributeEnd } from "../../syntax/braceBlocks";
import { findChildByName, firstDescendant } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LowerContext } from "../context";
import type { SourceSpan } from "../define/structSource";
import { unescapeString } from "../luau/luauAst";
import {
  sparkleBlockContent,
  sparkleBlockEntries,
  sparkleControlBranches,
  sparkleElementParts,
  sparklePartNodes,
} from "./sparkleBlockEntries";
import { joinSparkleContinuations, type SparkleJoins } from "./sparkleContinuations";

export type StructEntryKind = "header" | "other";

export interface StructEntry {
  kind: StructEntryKind;
  shape: SyntaxNode;
  line: SourceSpan;
  children: StructEntry[] | null;
  element?: boolean;
  continuations?: SyntaxNode[];
}

export function readStructBodyEntries(contentNode: SyntaxNode | null): StructEntry[] {
  if (!contentNode) return [];
  const joins = joinSparkleContinuations(contentNode);
  const entries: StructEntry[] = [];
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleBraceBody") {
        entries.push(...elementEntries(sparkleBlockEntries(child), joins));
      } else {
        walk(child);
      }
    }
  };
  walk(contentNode);
  return entries;
}

function elementEntries(nodes: SyntaxNode[], joins: SparkleJoins): StructEntry[] {
  const entries: StructEntry[] = [];
  for (const node of nodes) {
    if (node.name === "LuauSparkleElementContinuation" || joins.joined.has(node.from)) continue;
    if (node.name === "LuauSparkleElement") {
      const parts = sparkleElementParts(node);
      const block = parts.block ?? joins.blocks.get(node.from);
      const content = block ? sparkleBlockContent(block) : null;
      const children = block
        ? content
          ? elementEntries(sparkleBlockEntries(content), joins)
          : []
        : null;
      if (!parts.args) {
        entries.push({
          kind: block ? "header" : "other",
          shape: node,
          line: node,
          element: true,
          children,
          continuations: joins.continuations.get(node.from)?.flatMap(sparklePartNodes),
        });
      } else if (children) {
        entries.push(...children);
      }
    } else {
      for (const branch of sparkleControlBranches(node)) {
        entries.push(...elementEntries(sparkleBlockEntries(branch.content), joins));
      }
    }
  }
  return entries;
}

const FIELD_VALUE_NAMES: ReadonlySet<string> = nodeNameSet([
  "LuauElementContentStringInterpolated",
  "LuauElementContentStringPlain",
]);

const ATTRIBUTE_NAMES: ReadonlySet<string> = nodeNameSet([
  "LuauSparkleEventAttribute",
  "LuauSparklePropAttribute",
  "LuauSparkleEventClosureAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparkleEventParenAttribute",
  "LuauSparklePropParenAttribute",
]);

function attributeRanges(node: SyntaxNode): TextEdit[] {
  return nodesOutsideAttributes(node, ATTRIBUTE_NAMES, true);
}

function nodesOutsideAttributes(
  node: SyntaxNode,
  names: ReadonlySet<string>,
  attributes = false,
): TextEdit[] {
  const ranges: TextEdit[] = [];
  const walk = (n: SyntaxNode) => {
    let c = n.firstChild;
    while (c) {
      if (ATTRIBUTE_NAMES.has(c.name)) {
        if (attributes) ranges.push({ from: c.from, to: c.to, text: "" });
      } else if (!attributes && names.has(c.name)) {
        ranges.push({ from: c.from, to: c.to, text: "" });
      } else {
        walk(c);
      }
      c = c.nextSibling;
    }
  };
  walk(node);
  return ranges;
}

function wordBreaks(node: SyntaxNode, names: ReadonlySet<string>): TextEdit[] {
  return nodesOutsideAttributes(node, names).map((r) => ({
    ...r,
    separator: true,
  }));
}

const CLASS_DOT_NAMES: ReadonlySet<string> = nodeNameSet(["LuauSparkleClassDot"]);

interface TextEdit {
  from: number;
  to: number;
  text?: string;
  separator?: boolean;
}

function textExcluding(
  node: SyntaxNode,
  ctx: LowerContext,
  ranges: TextEdit[],
  to: number = node.to,
): string {
  if (ranges.length === 0) return ctx.read(node.from, to);
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  let result = "";
  let pos = node.from;
  for (const { from, to: end, text, separator } of sorted) {
    if (from > pos) result += ctx.read(pos, from);
    if (from >= pos && separator) {
      if (result && !/\s$/.test(result)) result += " ";
    } else if (from >= pos && text) result += text;
    pos = Math.max(pos, end);
  }
  if (to > pos) result += ctx.read(pos, to);
  return result;
}

export function parseStructBody(
  entries: StructEntry[],
  ctx: LowerContext,
): Record<string, unknown> {
  return evaluate(entries, ctx);
}

const TEXT_OUTSIDE_KEY_NAMES: ReadonlySet<string> = nodeNameSet([
  "LuauLineComment",
  "LuauBlockComment",
  "LuauDocLineComment",
  "LuauSparkleStraySlash",
]);

interface ElementSegment {
  node: SyntaxNode;
  to: number;
  edits: TextEdit[];
  value: SyntaxNode | null;
}

const CLOSURE_PROP = "LuauSparklePropClosureAttribute";

const SCOPED_ATTRIBUTES = nodeNameSet([
  "LuauSparkleEventClosureAttribute",
  CLOSURE_PROP,
  "LuauSparkleEventParenAttribute",
  "LuauSparklePropParenAttribute",
]);

function joinSegments(
  segments: ElementSegment[],
  read: (from: SyntaxNode, edits: TextEdit[], to: number) => string,
): string {
  const runs: ElementSegment[][] = [];
  for (const segment of segments) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (run && last && segment.node.from === last.to) run.push(segment);
    else runs.push([segment]);
  }
  return runs
    .map((run) =>
      read(
        run[0]!.node,
        run.flatMap((s) => s.edits),
        run[run.length - 1]!.to,
      ),
    )
    .join(" ");
}

function elementSegments(entry: StructEntry): ElementSegment[] {
  const part = (node: SyntaxNode): ElementSegment =>
    SCOPED_ATTRIBUTES.has(node.name)
      ?
        { node, to: sparkleClosureAttributeEnd(node), edits: [], value: null }
      : {
          node,
          to: node.to,
          edits: [
            ...attributeRanges(node),
            ...nodesOutsideAttributes(node, TEXT_OUTSIDE_KEY_NAMES),
            ...wordBreaks(node, CLASS_DOT_NAMES),
          ],
          value: node,
        };
  const segments: ElementSegment[] = [];

    const element = entry.shape;
    const { beginTo } = sparkleElementParts(element);
    const begin = findChildByName(element, "LuauSparkleElement_begin");
    const comments = begin ? wordBreaks(begin, TEXT_OUTSIDE_KEY_NAMES) : [];
    segments.push({ node: element, to: beginTo, edits: comments, value: null });
    for (const node of sparklePartNodes(element)) segments.push(part(node));
  for (const node of entry.continuations ?? []) segments.push(part(node));
  return segments;
}

function evaluateElement(
  entry: StructEntry,
  obj: Record<string, unknown>,
  ctx: LowerContext,
): void {
  const segments = elementSegments(entry);
  const keyOf = (value: SyntaxNode | null) =>
    oneSpace(
      joinSegments(
        segments
          .filter((s) => !SCOPED_ATTRIBUTES.has(s.node.name))
          .map((s) => value && s.value ? {
            ...s,
            edits: [...s.edits, ...nodesOutsideAttributes(s.node, FIELD_VALUE_NAMES)],
          } : s),
        (node, edits, to) =>
          textExcluding(
            node,
            ctx,
            edits,
            to,
          ),
      ),
    );
  if (entry.kind === "header") {
    const value = entry.children
      ? evaluate(entry.children, ctx)
      : {};
    if (holdsClearProp(segments, ctx)) {
      value["$clear"] = true;
    }
    setStructField(obj, keyOf(null), value);
    return;
  }
  let valueNode: SyntaxNode | null = null;
  for (const segment of segments) {
    if (valueNode) break;
    if (segment.value && !SCOPED_ATTRIBUTES.has(segment.node.name)) {
      valueNode = firstDescendant(segment.value, FIELD_VALUE_NAMES);
    }
  }
  const key = keyOf(valueNode);
  if (!key) return;
  setStructField(
    obj,
    key,
    valueNode
      ? readScalar(valueNode, ctx)
      : holdsClearProp(segments, ctx)
        ? { $clear: true }
        : {},
  );
}

const CLEAR_PROP_NAMES: ReadonlySet<string> = nodeNameSet(["LuauSparklePropAttribute", CLOSURE_PROP]);
const PROP_ASSIGN_NAMES: ReadonlySet<string> = nodeNameSet(["EqualOperator"]);
const PROP_BOOLEAN_NAMES: ReadonlySet<string> = nodeNameSet(["InlinePropBooleanValue"]);

function holdsClearProp(segments: ElementSegment[], ctx: LowerContext): boolean {
  const found = new Map<number, SyntaxNode>();
  const walk = (n: SyntaxNode) => {
    if (CLEAR_PROP_NAMES.has(n.name)) {
      const name = sparkleAttributeName(n);
      if (name && ctx.read(name.from, name.to) === "clear") found.set(n.from, n);
      if (n.name !== CLOSURE_PROP) return;
    }
    if (n.name === "LuauSparkleElementBlock") return;
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
  };
  for (const segment of segments) walk(segment.node);
  const last = [...found.values()].sort((a, b) => a.from - b.from).at(-1);
  if (!last || last.name === CLOSURE_PROP) return false;
  if (!firstDescendant(last, PROP_ASSIGN_NAMES)) return true;
  const value = firstDescendant(last, PROP_BOOLEAN_NAMES);
  return !!value && ctx.read(value.from, value.to) === "true";
}

function evaluate(
  entries: StructEntry[],
  ctx: LowerContext,
): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (const entry of entries) evaluateElement(entry, obj, ctx);
  return obj;
}

function oneSpace(key: string): string {
  let out = "";
  let quote = "";
  for (let i = 0; i < key.length; i++) {
    const c = key[i]!;
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < key.length) out += key[++i];
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      out += c;
    } else if (c === " " || c === "\t") {
      if (!out.endsWith(" ")) out += " ";
    } else {
      out += c;
    }
  }
  return out.trim();
}

const CONTENT_CODE_NAMES: ReadonlySet<string> = nodeNameSet([
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
]);

function readScalar(value: SyntaxNode, ctx: LowerContext): unknown {
  const written = ctx.read(value.from, value.to);
  const text = written.trim();
  const from = value.from + written.length - written.trimStart().length;
  const to = from + text.length;
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) return text;
  let read = "";
  let at = from + 1;
  const content = firstDescendant(value, new Set([`${value.name}_content`]));
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (!CONTENT_CODE_NAMES.has(child.name)) continue;
    read += unescapeString(ctx.read(at, child.from)) + ctx.read(child.from, child.to);
    at = child.to;
  }
  return read + unescapeString(ctx.read(at, Math.max(at, to - 1)));
}
