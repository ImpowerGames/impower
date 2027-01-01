import { placedAt } from "../luau/bodyLocalReads";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LowerContext } from "../context";
import { buildDisplayCall } from "../display/displayCall";
import { PartObject } from "../display/partObjects";
import { lowerExpressionFromNodes } from "../expression/lowerExpression";
import { buildDebugMetadata, identifierAt, makeSource } from "./debugMetadata";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./diverts.diagnostics.ts";

function divertPartIdentifier(
  part: SyntaxNode,
  ctx: LowerContext,
): Identifier {
  return identifierAt(part, ctx);
}

export function lowerDivertPath(
  target: SyntaxNode,
  ctx: LowerContext,
): Identifier[] {
  const parts: Identifier[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.name === "DivertPartName") {
      const part = divertPartIdentifier(node, ctx);
      parts.push(parts.length === 0 ? placedAt(part, node.from, ctx) : part);
      return;
    }
    let child = node.firstChild;
    while (child) {
      visit(child);
      child = child.nextSibling;
    }
  };
  visit(target);
  return parts;
}

const CALL_NAMES = nodeNameSet(["LuauFunctionCall"]);
const CALLED_NAMES = [
  ...nodeNameSet(["LuauFunctionName", "LuauStdLibFunctions"]),
];
const PARAMETER_NAMES = nodeNameSet([
  "DivertArguments",
  "LuauFunctionCallParameters",
]);

function contentChildren(node: SyntaxNode): SyntaxNode[] {
  return containerValueNodes(node).filter((child) => child.to > child.from);
}

function readDivertTarget(targetNode: SyntaxNode): {
  nameNode: SyntaxNode | null;
  pathNode: SyntaxNode | null;
  params: SyntaxNode | null;
  extra: SyntaxNode[];
} {
  let nameNode: SyntaxNode | null = null;
  let pathNode: SyntaxNode | null = null;
  let params: SyntaxNode | null = null;
  const extra: SyntaxNode[] = [];
  for (const child of contentChildren(targetNode)) {
    if (
      child.name === "Annotation" ||
      child.name === "Tags" ||
      child.name === "ExtraWhitespace"
    ) {
      continue;
    }
    if (!nameNode && !pathNode && CALL_NAMES.has(child.name)) {
      nameNode = getDescendent(CALLED_NAMES, child) ?? null;
      for (const part of contentChildren(child)) {
        if (!params && PARAMETER_NAMES.has(part.name)) {
          params = part;
        } else if (part.name !== "ExtraWhitespace") {
          extra.push(part);
        }
      }
      continue;
    }
    if (!nameNode && !pathNode && child.name === "DivertPath") {
      pathNode = child;
      continue;
    }
    if (pathNode && !params && PARAMETER_NAMES.has(child.name)) {
      params = child;
      continue;
    }
    extra.push(child);
  }
  return { nameNode, pathNode, params, extra };
}

function lowerDivertArguments(params: SyntaxNode, ctx: LowerContext): Expression[] {
  const args: Expression[] = [];
  const content = getDescendent(
    [...PARAMETER_NAMES].map((name) => `${name}_content`),
    params,
  );
  if (!content) {
    return args;
  }
  let group: SyntaxNode[] = [];
  const flush = () => {
    if (group.length > 0) {
      const expr = lowerExpressionFromNodes(group, ctx);
      if (expr) args.push(expr);
      group = [];
    }
  };
  let arg = content.firstChild;
  while (arg) {
    if (arg.name === "LuauCommaSeparator") {
      flush();
    } else if (arg.name === "DivertArgumentsUnknown") {
      flush();
      const from = arg.from;
      while (arg.nextSibling?.name === "DivertArgumentsUnknown") {
        arg = arg.nextSibling;
      }
      reportTargetError(
        report(diagnostics["unread-divert-argument"], { text: ctx.read(from, arg.to) }),
        from,
        arg.to,
        ctx,
      );
    } else {
      group.push(arg);
    }
    arg = arg.nextSibling;
  }
  flush();
  return args;
}

function reportTargetError(
  reported: Reported,
  from: number,
  to: number,
  ctx: LowerContext,
): void {
  ctx.diagnostics?.push({
    report: reported,
    source: makeSource(from, to, ctx),
  });
}

function argumentListStart(params: SyntaxNode): number {
  return getDescendent("PunctuationParenOpen", params)?.from ?? params.from;
}

function reportExtraText(
  extra: SyntaxNode[],
  after: "target" | "arrow",
  ctx: LowerContext,
): void {
  if (extra.length === 0) {
    return;
  }
  const first = extra[0]!;
  const isList = PARAMETER_NAMES.has(first.name);
  const start = isList ? argumentListStart(first) : first.from;
  const read = ctx.read(start, extra[extra.length - 1]!.to);
  const text = read.trim();
  const from = start + (read.length - read.trimStart().length);
  const code = isList ? "second-divert-arguments" : (`text-after-divert-${after}` as const);
  reportTargetError(
    report(diagnostics[code], { text }),
    from,
    from + text.length,
    ctx,
  );
}

const STRAY_TEXT = nodeNameSet([
  "DivertTarget",
  "DivertUnknown",
  "ArmUnknown",
  "DivertLoad",
]);
const TUNNELS = nodeNameSet(["Tunnel", "ArmTunnel"]);

function closesChoiceBracket(bracketEnd: SyntaxNode): boolean {
  let cur: SyntaxNode | null = bracketEnd.parent;
  while (cur && cur.name !== "ChoiceSuppression") {
    cur = cur.parent;
  }
  return !!cur && !directChild(cur, "ChoiceInnerText");
}

function strayTextNodes(link: DivertLink, takesTunnel: boolean): SyntaxNode[] {
  const stray: SyntaxNode[] = [];
  for (const child of contentChildren(link.node)) {
    if (link.target && child.from < link.target.to) {
      continue;
    }
    if (child.name === "DivertBracketEnd") {
      const kept = closesChoiceBracket(child)
        ? getDescendent("DivertUnknown", child)
        : child;
      if (kept) {
        stray.push(kept);
      }
    } else if (
      STRAY_TEXT.has(child.name) ||
      (!takesTunnel && TUNNELS.has(child.name))
    ) {
      stray.push(child);
    }
  }
  return stray;
}

export function hasTextAfterDivert(divertNode: SyntaxNode): boolean {
  const link = linkOf(divertNode);
  const extra = link.target ? readDivertTarget(link.target).extra : [];
  return extra.length + strayTextNodes(link, true).length > 0;
}

export function writtenDivert(divertNode: SyntaxNode): { from: number; to: number; target: SyntaxNode } | null {
  const { target: written } = linkOf(divertNode);
  const { nameNode, pathNode } = written ? readDivertTarget(written) : {};
  const target = nameNode ?? pathNode;
  if (!target) return null;
  return { from: getDescendent("DivertMark", divertNode)?.from ?? divertNode.from, to: target.to, target };
}

function lowerLink(
  link: DivertLink,
  ctx: LowerContext,
  { takesTunnel }: { takesTunnel: boolean },
): Divert | null {
  const stray = strayTextNodes(link, takesTunnel);
  if (!link.target) {
    reportExtraText(stray, "arrow", ctx);
    return null;
  }
  const { nameNode, pathNode, params, extra } = readDivertTarget(link.target);
  reportExtraText([...extra, ...stray], "target", ctx);
  const path = nameNode
    ? [placedAt(divertPartIdentifier(nameNode, ctx), nameNode.from, ctx)]
    : pathNode
      ? lowerDivertPath(pathNode, ctx)
      : [];
  if (path.length === 0) {
    return null;
  }
  const divert = new Divert(path, params ? lowerDivertArguments(params, ctx) : []);
  divert.argumentsMalformed =
    !!params && !!getDescendent("DivertArgumentsUnknown", params);
  const mark = getDescendent(["DivertMark", "TunnelMark", "ThreadMark"], link.node);
  const from = (mark ?? link.node).from;
  const end = params ?? nameNode ?? pathNode ?? link.target;
  const written = ctx.read(from, end.to).trimEnd();
  divert.writtenAt = buildDebugMetadata(from, from + written.length, ctx);
  return divert;
}

export interface BuildDivertOptions {
  isThread?: boolean;
}

export type DivertLike = Divert | TunnelOnwards;

export function withDivertLoad(
  divertNode: SyntaxNode,
  objects: DivertLike[],
  ctx: LowerContext,
  options: { ownLine?: boolean } = {},
): ParsedObject[] {
  if (!getDescendent("DivertLoadKeyword", divertNode)) {
    return objects;
  }
  const target = getDescendent("DivertTarget", divertNode);
  const name = target ? loadTargetName(target, ctx) : "";
  if (!name) {
    return objects;
  }
  const lead = options.ownLine === false ? [new Text("\n")] : [];
  const directive = buildDisplayCall(
    undefined,
    undefined,
    [new PartObject({ kind: "directive", directive: { kind: "load", control: "load", target: name, assets: [], clauses: {} } })],
    divertNode,
    ctx,
  );
  return [...lead, directive, ...objects];
}

export function divertLoadShapeProblem(divertNode: SyntaxNode): Reported | null {
  if (!getDescendent("DivertLoadKeyword", divertNode)) {
    return null;
  }
  if (getDescendent("TunnelMark", divertNode)) {
    return report(diagnostics["load-without-target"]);
  }
  if (collectDivertChain(divertNode).links.filter((link) => link.target).length > 1) {
    return report(diagnostics["load-with-several-targets"]);
  }
  return null;
}

function loadTargetName(targetNode: SyntaxNode, ctx: LowerContext): string {
  const { nameNode, pathNode } = readDivertTarget(targetNode);
  if (nameNode) {
    return ctx.read(nameNode.from, nameNode.to);
  }
  const first = pathNode ? getDescendent("DivertPartName", pathNode) : null;
  return first ? ctx.read(first.from, first.to) : "";
}

export function buildDivert(
  divertNode: SyntaxNode,
  ctx: LowerContext,
  options: BuildDivertOptions = {},
): DivertLike[] {
  if (getDescendent("TunnelMark", divertNode) && !options.isThread) {
    const onwards = new TunnelOnwards();
    const after = lowerLink(linkOf(divertNode), ctx, { takesTunnel: false });
    if (after) {
      onwards.divertAfter = after;
    }
    return [onwards];
  }

  if (options.isThread) {
    const divert = lowerLink(linkOf(divertNode), ctx, { takesTunnel: false });
    if (!divert) return [];
    divert.isThread = true;
    return [divert];
  }

  const chain = collectDivertChain(divertNode);
  const lastTarget = chain.links.findLastIndex((link) => link.target);
  const results: DivertLike[] = [];
  chain.links.forEach((link, i) => {
    const divert = lowerLink(link, ctx, { takesTunnel: true });
    if (!divert) return;
    if (i < lastTarget || chain.trailingArrows >= 1) {
      divert.isTunnel = true;
    }
    results.push(divert);
  });
  if (lastTarget >= 0 && chain.trailingArrows >= 2) {
    results.push(new TunnelOnwards());
  }
  return results;
}

interface DivertLink {
  node: SyntaxNode;
  target: SyntaxNode | null;
}

interface DivertChain {
  links: DivertLink[];
  trailingArrows: number;
}

function linkOf(node: SyntaxNode): DivertLink {
  return { node, target: directChild(node, "DivertTarget") };
}

function collectDivertChain(divertNode: SyntaxNode): DivertChain {
  const links: DivertLink[] = [];
  let trailingArrows = 0;
  let cursor: SyntaxNode | null = divertNode;
  while (cursor) {
    const link = linkOf(cursor);
    if (link.target) {
      trailingArrows = 0;
    } else if (links.length > 0) {
      trailingArrows++;
    }
    links.push(link);
    cursor = directChild(cursor, "Tunnel") ?? directChild(cursor, "ArmTunnel");
  }
  return { links, trailingArrows };
}

function directChild(parent: SyntaxNode, name: string): SyntaxNode | null {
  const contentName = `${parent.name}_content`;
  let scan = parent.firstChild;
  while (scan) {
    if (scan.name === contentName) {
      let inner = scan.firstChild;
      while (inner) {
        if (inner.name === name) return inner;
        inner = inner.nextSibling;
      }
      return null;
    }
    if (scan.name === name) return scan;
    scan = scan.nextSibling;
  }
  return null;
}
