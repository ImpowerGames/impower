import { setStructField } from "../../../program/StructDefinition";
import { type SyntaxNode } from "@lezer/common";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ReturnType } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ReturnType";
import { firstDescendant } from "../../syntax/cstTraversal";
import { documentTag } from "../../syntax/parser";
import { pictureReferenceParts } from "../../syntax/luauTreeHelpers";
import { drawsSource, IMAGE_SOURCE_PROP, pictureValue } from "../../syntax/pictureReference";
import { isExplicitRuleName, nodeNameSet, propClosureHoldsExpression } from "../../syntax/ruleNames";
import { sparkleAttributeName, sparkleClosureAttributeEnd } from "../../syntax/braceBlocks";
import { VALUE_CHECKED_PROPS } from "../../syntax/swapProp";
import { locateProp } from "../../syntax/styleSyntax";
import { closureReadingErrors } from "../../typecheck/bridge/closureReading";
import type { SparkRange } from "../../types/programTypes";
import type {
  Binding,
  ContentPart,
  EventBinding,
  PropValue,
} from "../../types/sparkleTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import {
  lowerExpressionFromContainer,
  lowerExpressionFromNodes,
  outsideStatements,
} from "../expression/lowerExpression";
import {
  inFunctionScopes,
  reportBodySyntaxErrors,
  type ReadingErrorScope,
} from "../expression/lowerFunction";
import { lowerStatements } from "../lower";
import {
  closureBodyAst,
  closureSyntaxErrors,
  documentText,
  unescapeString,
} from "../luau/luauAst";
import { reportErasedConstErrors } from "../luau/publishesConst";
import {
  closeFunctionBody,
  lowerEvaluatorStatement,
  openEvaluatorBody,
} from "../memo/statementShape";
import { stampDebugMetadata } from "../weave/debugMetadata";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./sparkleExpressions.diagnostics.ts";

export const BINDING_ID_PREFIX = "__binding$";

const FIELD_VALUE_NAMES = nodeNameSet([
  "LuauElementContentStringInterpolated",
  "LuauElementContentStringPlain",
  "LuauElementContentStringSingleQuoted",
]);

const INTERP_CONTENT_NODES = nodeNameSet([
  "LuauElementContentStringInterpolated",
]);

const PLAIN_CONTENT_NODES = nodeNameSet([
  "LuauElementContentStringPlain",
  "LuauElementContentStringSingleQuoted",
]);

const ATTRIBUTE_NODES = nodeNameSet([
  "LuauSparkleEventAttribute",
  "LuauSparklePropAttribute",
  "LuauSparkleEventClosureAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparkleEventParenAttribute",
  "LuauSparklePropParenAttribute",
]);

function bindingId(from: number, ctx: LowerContext): string {
  const tag = documentTag(ctx.filePath);
  if (ctx.chunkFrom === undefined || ctx.sparkleOwner === undefined) {
    return `${BINDING_ID_PREFIX}${tag}${from}`;
  }
  return `${BINDING_ID_PREFIX}${tag}${ctx.sparkleOwner}_${from - ctx.chunkFrom}`;
}

export function bindingSpan(from: number, to: number, ctx: LowerContext): SparkRange {
  const chunkFrom = ctx.chunkFrom ?? 0;
  return {
    file: ctx.filePath,
    line: ctx.lineNumber(from),
    from: from - chunkFrom,
    to: to - chunkFrom,
  };
}

export function childrenByName(node: SyntaxNode, names: ReadonlySet<string>): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  let c = node.firstChild;
  while (c) {
    if (names.has(c.name)) out.push(c);
    c = c.nextSibling;
  }
  return out;
}

function firstContentDescendant(
  node: SyntaxNode,
  names: ReadonlySet<string>,
): SyntaxNode | null {
  if (names.has(node.name)) return node;
  let c = node.firstChild;
  while (c) {
    if (!ATTRIBUTE_NODES.has(c.name)) {
      const found = firstContentDescendant(c, names);
      if (found) return found;
    }
    c = c.nextSibling;
  }
  return null;
}

function descendants(node: SyntaxNode, names: Set<string>): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const walk = (n: SyntaxNode) => {
    let c = n.firstChild;
    while (c) {
      if (names.has(c.name)) {
        out.push(c);
      } else if (!ATTRIBUTE_NODES.has(c.name)) {
        walk(c);
      }
      c = c.nextSibling;
    }
  };
  walk(node);
  return out;
}

export function lowerBinding(
  interpNode: SyntaxNode,
  ctx: LowerContext,
  extraParams: string[] = [],
  scope: ReadingErrorScope = "string",
  isHandler = false,
): Binding {
  const exprId = bindingId(interpNode.from, ctx);
  const source = ctx.read(interpNode.from, interpNode.to);
  const span = bindingSpan(interpNode.from, interpNode.to, ctx);
  const loopVars = [...new Set([...(ctx.sparkleLoopVars ?? []), ...extraParams])];
  const already = ctx.hoistedKnots?.some(
    (o) => o instanceof Function && o.identifier?.name === exprId,
  );
  if (!already && ctx.hoistedKnots) {
    const body = openEvaluatorBody(ctx, interpNode.from, interpNode.to);
    const fn = new Function(
      new Identifier(exprId),
      lowerEvaluatorStatement(ctx, body, interpNode, interpNode, () => [
        new ReturnType(lowerExpressionFromContainer(interpNode, ctx, scope) ?? null),
      ]),
      loopVars.map((n) => new Argument(new Identifier(n), false, false)),
    );
    fn.isHandler = isHandler;
    stampDebugMetadata([fn], interpNode.from, interpNode.to, ctx);
    closeFunctionBody(ctx, body, fn, interpNode, [], true);
    ctx.hoistedKnots.push(fn);
  }
  return {
    exprId,
    source,
    span,
    ...(loopVars.length > 0 ? { params: [...loopVars] } : {}),
  };
}

export function lowerBindingFromNodes(nodes: SyntaxNode[], ctx: LowerContext): Binding {
  const first = nodes[0]!;
  const last = nodes[nodes.length - 1]!;
  const exprId = bindingId(first.from, ctx);
  const source = ctx.read(first.from, last.to);
  const span = bindingSpan(first.from, last.to, ctx);
  const loopVars = [...new Set(ctx.sparkleLoopVars ?? [])];
  const already = ctx.hoistedKnots?.some(
    (o) => o instanceof Function && o.identifier?.name === exprId,
  );
  if (!already && ctx.hoistedKnots) {
    const body = openEvaluatorBody(ctx, first.from, last.to);
    const fn = new Function(
      new Identifier(exprId),
      lowerEvaluatorStatement(ctx, body, first, last, () => [
        new ReturnType(lowerExpressionFromNodes(nodes, ctx) ?? null),
      ]),
      loopVars.map((n) => new Argument(new Identifier(n), false, false)),
    );
    stampDebugMetadata([fn], first.from, last.to, ctx);
    closeFunctionBody(ctx, body, fn, { from: first.from, to: last.to }, [], true);
    ctx.hoistedKnots.push(fn);
  }
  return {
    exprId,
    source,
    span,
    ...(loopVars.length > 0 ? { params: [...loopVars] } : {}),
  };
}

const COMPONENT_CALL_CONTENT = nodeNameSet(["LuauSparkleCallArguments_content"]);
const ARG_SKIP_RE = /Whitespace|Newline|Comment|Separator/;

export function readComponentArgs(callNode: SyntaxNode, ctx: LowerContext): PropValue[] {
  const content = firstDescendant(callNode, COMPONENT_CALL_CONTENT);
  if (!content) return [];
  const args: PropValue[] = [];
  let group: SyntaxNode[] = [];
  const flush = () => {
    if (group.length > 0) {
      args.push(lowerComponentArg(group, ctx));
      group = [];
    }
  };
  let child = content.firstChild;
  while (child) {
    if (child.name === "LuauCommaSeparator") {
      flush();
    } else if (!ARG_SKIP_RE.test(child.name)) {
      group.push(child);
    }
    child = child.nextSibling;
  }
  flush();
  return args;
}

function lowerComponentArg(argNodes: SyntaxNode[], ctx: LowerContext): PropValue {
  if (
    argNodes.length === 1 &&
    (INTERP_CONTENT_NODES.has(argNodes[0]!.name) ||
      PLAIN_CONTENT_NODES.has(argNodes[0]!.name))
  ) {
    return { kind: "content", content: readContentParts(argNodes[0]!, ctx) };
  }
  return { kind: "binding", binding: lowerBindingFromNodes(argNodes, ctx) };
}

const EVENT_ATTR = nodeNameSet([
  "LuauSparkleEventAttribute",
  "LuauSparkleEventClosureAttribute",
  "LuauSparkleEventParenAttribute",
]);
const EVENT_CONTENT = nodeNameSet([
  "LuauSparkleEventHandler",
  "LuauSparkleEventParenAttribute_content",
]);
const EVENT_HANDLER_NAME = nodeNameSet(["LuauSparkleEventHandlerName"]);
const EVENT_CLOSURE = nodeNameSet(["LuauSparkleHandlerClosure"]);
const EVENT_CLOSURE_BODY = nodeNameSet(["LuauSparkleHandlerClosure_content"]);
const EVENT_CLOSURE_END = nodeNameSet(["LuauSparkleHandlerClosure_end"]);

function eventAttributes(node: SyntaxNode): SyntaxNode[] {
  if (EVENT_ATTR.has(node.name)) return [node];
  const out: SyntaxNode[] = [];
  const walk = (n: SyntaxNode) => {
    let c = n.firstChild;
    while (c) {
      if (EVENT_ATTR.has(c.name)) out.push(c);
      else walk(c);
      c = c.nextSibling;
    }
  };
  walk(node);
  return out;
}

function handlerContent(node: SyntaxNode | null): SyntaxNode | null {
  if (node?.name === "LuauSparkleEventHandler") return node.firstChild ?? node;
  return node;
}

function readEvents(lineNode: SyntaxNode, ctx: LowerContext): EventBinding[] {
  const events: EventBinding[] = [];
  for (const attr of eventAttributes(lineNode)) {
    const nameNode = sparkleAttributeName(attr);
    const event = nameNode ? ctx.read(nameNode.from, nameNode.to).trim() : "";
    if (!event) continue;
    const add = (handler: EventBinding["handler"]) =>
      events.push(locateProp({ event, handler }, bindingSpan(attr.from, sparkleClosureAttributeEnd(attr), ctx)));
    const closureNode = firstDescendant(attr, EVENT_CLOSURE);
    if (closureNode) {
      add({ kind: "closure", binding: lowerHandlerClosure(closureNode, ctx, ["event"]) });
      continue;
    }
    const refNode = firstDescendant(attr, EVENT_HANDLER_NAME);
    if (refNode) {
      add({ kind: "ref", name: ctx.read(refNode.from, refNode.to).trim() });
      continue;
    }
    const handlerNode = handlerContent(firstDescendant(attr, EVENT_CONTENT));
    if (handlerNode) {
      add({ kind: "call", binding: lowerBinding(handlerNode, ctx, ["event"], "string", true) });
    }
  }
  return events;
}

function lowerHandlerClosure(
  closureNode: SyntaxNode,
  ctx: LowerContext,
  extraParams: string[] = [],
): Binding {
  const exprId = bindingId(closureNode.from, ctx);
  const source = ctx.read(closureNode.from, closureNode.to);
  const span = bindingSpan(closureNode.from, closureNode.to, ctx);
  const loopVars = [...new Set([...(ctx.sparkleLoopVars ?? []), ...extraParams])];
  const closeBrace = childrenByName(closureNode, EVENT_CLOSURE_END)[0];
  if ((!closeBrace || closeBrace.to === closeBrace.from) && ctx.diagnostics) {
    const open = closureNode.from;
    ctx.diagnostics.push({
      report: report(diagnostics[closeBrace ? "unclosed-handler-block" : "unclosed-handler"]),
      source: makeSource(open, open + 1, ctx),
    });
  }
  const already = ctx.hoistedKnots?.some(
    (o) => o instanceof Function && o.identifier?.name === exprId,
  );
  if (!already && ctx.hoistedKnots) {
    const body = firstDescendant(closureNode, EVENT_CLOSURE_BODY);
    const shape = openEvaluatorBody(ctx, closureNode.from, closureNode.to);
    const localConsts = ctx.localConsts;
    ctx.localConsts = true;
    const closureBody = body ? closureBodyAst(body, ctx) : null;
    const { result: stmts, hoisted, nested } = inFunctionScopes(
      loopVars.map((name) => ({ name })),
      loopVars,
      closureBody,
      ctx,
      () => {
        const inner = outsideStatements(ctx, () => lowerStatements(body, ctx, undefined, shape));
        if (closureBody) reportErasedConstErrors(closureBody, closureNode, ctx);
        return inner;
      },
    );
    ctx.localConsts = localConsts;
    if (body) {
      reportBodySyntaxErrors(
        closureReadingErrors(closureSyntaxErrors(body, ctx), closureNode, documentText(ctx), ctx.luauCache),
        ctx,
      );
    }
    const fn = new Function(
      new Identifier(exprId),
      [...hoisted, ...stmts, ...nested],
      loopVars.map((n) => new Argument(new Identifier(n), false, false)),
    );
    fn.isHandler = true;
    stampDebugMetadata([fn], closureNode.from, closureNode.to, ctx);
    closeFunctionBody(ctx, shape, fn, closureNode, hoisted, true);
    ctx.hoistedKnots.push(fn);
  }
  return {
    exprId,
    source,
    span,
    ...(loopVars.length > 0 ? { params: [...loopVars] } : {}),
  };
}

const PROP_ATTR = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);
const PROP_CLOSURE = nodeNameSet(["LuauSparklePropClosure"]);
const UNREAD_CODE = nodeNameSet(["LuauStrayCloser", "LuauUnreadCharacter"]);
const PROP_OVERFLOW = nodeNameSet(["LuauSparklePropParenOverflow", "LuauSparklePropRunOverflow"]);
const PROP_ASSIGN = nodeNameSet(["EqualOperator"]);
const PROP_INTERP = nodeNameSet([
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
]);
const PROP_QUOTED = nodeNameSet(["InlinePropQuotedValue"]);
const PROP_PICTURE = nodeNameSet(["LuauSparklePictureReference"]);
const PROP_LITERAL = nodeNameSet([
  "InlinePropNumericValue",
  "InlinePropBooleanValue",
  "InlinePropWordValue",
  "LuauSparklePropWord",
]);

function propAttributes(node: SyntaxNode): SyntaxNode[] {
  if (PROP_ATTR.has(node.name)) return [node];
  const out: SyntaxNode[] = [];
  const walk = (n: SyntaxNode) => {
    let c = n.firstChild;
    while (c) {
      if (PROP_ATTR.has(c.name)) out.push(c);
      else walk(c);
      c = c.nextSibling;
    }
  };
  walk(node);
  return out;
}

function readProps(lineNode: SyntaxNode, tag: string, ctx: LowerContext): Record<string, PropValue> {
  const props: Record<string, PropValue> = {};
  for (const attr of propAttributes(lineNode)) {
    const nameNode = sparkleAttributeName(attr);
    const name = nameNode ? ctx.read(nameNode.from, nameNode.to).trim() : "";
    if (!name) continue;
    const takesPicture = name !== IMAGE_SOURCE_PROP || drawsSource(tag, name);
    const value = readProp(attr, takesPicture, ctx) ?? (VALUE_CHECKED_PROPS.has(name) ? emptyValue(attr) : undefined);
    if (value) {
      setStructField(props, name, locateProp(value, bindingSpan(attr.from, sparkleClosureAttributeEnd(attr), ctx)));
    }
  }
  return props;
}

function emptyValue(attr: SyntaxNode): PropValue | undefined {
  return attr.name === "LuauSparklePropParenAttribute" ? undefined : { kind: "literal", value: "" };
}

function readProp(attr: SyntaxNode, takesPicture: boolean, ctx: LowerContext): PropValue | undefined {
  const closure = firstDescendant(attr, PROP_CLOSURE);
  if (closure) {
    if (!propClosureHoldsExpression(closure)) return undefined;
    const readToItsEnd =
      ctx.lineNumber(closure.from) !== ctx.lineNumber(closure.to) || !!firstDescendant(closure, UNREAD_CODE);
    return {
      kind: "binding",
      binding: lowerBinding(closure, ctx, [], readToItsEnd ? "expression" : "string"),
    };
  }
  const contentStr = firstDescendant(attr, INTERP_CONTENT_NODES);
  if (contentStr) {
    return { kind: "content", content: readContentParts(contentStr, ctx) };
  }
  const interp = firstDescendant(attr, PROP_INTERP);
  if (interp) {
    return { kind: "binding", binding: lowerBinding(interp, ctx) };
  }
  const quoted = firstDescendant(attr, PROP_QUOTED);
  if (quoted) {
    const raw = ctx.read(quoted.from, quoted.to);
    return { kind: "literal", value: raw.replace(/^"|"$/g, "") };
  }
  const picture = pictureReferenceParts(firstDescendant(attr, PROP_PICTURE));
  if (picture) {
    return {
      kind: "literal",
      value: takesPicture
        ? pictureValue(ctx.read(picture.name.from, picture.optionsEnd))
        : ctx.read(picture.node.from, picture.node.to),
    };
  }
  const literal = firstDescendant(attr, PROP_LITERAL);
  if (literal) {
    const to = firstDescendant(literal, PROP_OVERFLOW)?.from ?? literal.to;
    return {
      kind: "literal",
      value:
        literal.name === "InlinePropNumericValue"
          ? Number(ctx.read(literal.from, to))
          : literal.name === "InlinePropBooleanValue"
            ? ctx.read(literal.from, to) === "true"
            : ctx.read(literal.from, to),
    };
  }
  if (attr.name === "LuauSparklePropAttribute" && !firstDescendant(attr, PROP_ASSIGN)) {
    return { kind: "literal", value: true };
  }
  return undefined;
}

function readContentParts(value: SyntaxNode | null, ctx: LowerContext): ContentPart[] {
  if (value && INTERP_CONTENT_NODES.has(value.name)) {
    const inner = firstDescendant(value, new Set([`${value.name}_content`]));
    const parts: ContentPart[] = [];
    let textBuf = "";
    const flush = () => {
      if (textBuf.length > 0) {
        parts.push({ kind: "literal", text: unescapeString(textBuf) });
        textBuf = "";
      }
    };
    let child = inner?.firstChild ?? null;
    while (child) {
      if (
        isExplicitRuleName(child.name, "LuauInterpolatedStringExpression") ||
        isExplicitRuleName(child.name, "LuauFunctionCallShorthand")
      ) {
        flush();
        parts.push({ kind: "binding", binding: lowerBinding(child, ctx) });
      } else {
        textBuf += ctx.read(child.from, child.to);
      }
      child = child.nextSibling;
    }
    flush();
    return parts.length > 0 ? parts : [{ kind: "literal", text: "" }];
  }
  const literal = readLiteralValue(value, ctx);
  if (literal.kind === "literal") {
    const text =
      typeof literal.value === "string"
        ? unescapeString(literal.value)
        : String(literal.value);
    return [{ kind: "literal", text }];
  }
  if (literal.kind === "content") {
    return literal.content;
  }
  return [{ kind: "binding", binding: literal.binding }];
}

const PLAIN_STRING_CONTENT = nodeNameSet([
  "PlainStringContent",
  "PlainStringContentSingleQuoted",
]);

function readLiteralValue(value: SyntaxNode | null, ctx: LowerContext): PropValue {
  if (!value) return { kind: "literal", value: "" };
  if (PLAIN_CONTENT_NODES.has(value.name)) {
    const inner = firstDescendant(value, PLAIN_STRING_CONTENT);
    if (inner) {
      return { kind: "literal", value: ctx.read(inner.from, inner.to) };
    }
    const raw = ctx.read(value.from, value.to).trim();
    return { kind: "literal", value: raw.replace(/^"|"$/g, "") };
  }
  return { kind: "literal", value: ctx.read(value.from, value.to).trim() };
}

export interface ElementParts {
  classes: string[];
  content?: ContentPart[];
  props: Record<string, PropValue>;
  events: EventBinding[];
}

const CLOSURE_ATTRIBUTES = nodeNameSet([
  "LuauSparkleEventClosureAttribute",
  "LuauSparklePropClosureAttribute",
]);

const HEAD_CLASS_NAMES = nodeNameSet(["LuauSparkleClassName"]);

export function partClassNodes(parts: SyntaxNode[]): SyntaxNode[] {
  return parts.flatMap((part) =>
    CLOSURE_ATTRIBUTES.has(part.name) ? [] : descendants(part, HEAD_CLASS_NAMES),
  );
}

export function partClasses(parts: SyntaxNode[], ctx: LowerContext): string[] {
  return partClassNodes(parts)
    .map((t) => ctx.read(t.from, t.to).trim())
    .filter(Boolean);
}

export function readParts(parts: SyntaxNode[], tag: string, ctx: LowerContext): ElementParts {
  const out: ElementParts = { classes: partClasses(parts, ctx), props: {}, events: [] };
  for (const part of parts) {
    if (part.name === "LuauSparklePropClosureAttribute") {
      out.props = { ...out.props, ...readProps(part, tag, ctx) };
      continue;
    }
    if (part.name !== "LuauSparkleEventClosureAttribute") {
      if (!out.content) {
        const contentNode = firstContentDescendant(part, FIELD_VALUE_NAMES);
        if (contentNode) {
          out.content = readContentParts(contentNode, ctx);
          locateProp(out.content[0]!, bindingSpan(contentNode.from, contentNode.to, ctx));
        }
      }
      out.props = { ...out.props, ...readProps(part, tag, ctx) };
    }
    out.events.push(...readEvents(part, ctx));
  }
  return out;
}
