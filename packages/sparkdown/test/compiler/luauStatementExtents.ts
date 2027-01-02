import type { SyntaxNode, Tree } from "@lezer/common";
import { COMMENT, commaLineBreakValue, explicitRuleNames, NEUTRAL } from "../../src/compiler/syntax/ruleNames";
import { jsonLocation, jsonNodes } from "./officialAstTestUtils";
import type { Json } from "./officialLuau";
import { isFlowBlockPart, isStatement } from "../../src/compiler/syntax/cstTraversal";

export interface LuauUnitText {
  luau: string;
  root: Json;
  from: number;
  to: number;
  documentOffset: (luauOffset: number) => number;
  isBlanked?: (documentOffset: number) => boolean;
}

type AstJson = ReturnType<typeof jsonNodes>[number];

const STATEMENT_KINDS: Record<string, string | undefined> = {
  AstStatLocal: "VariableDefinition",
  AstStatFunction: "FunctionDefinition",
  AstStatLocalFunction: "FunctionDefinition",
  AstStatAssign: "Reassignment",
  AstStatCompoundAssign: "Reassignment",
  AstStatIf: "IfBlock",
  AstStatWhile: "WhileLoop",
  AstStatFor: "ForLoop",
  AstStatForIn: "ForLoop",
  AstStatRepeat: "RepeatLoop",
  AstStatBlock: "DoBlock",
  AstStatReturn: "ReturnStatement",
  AstStatBreak: "BreakStatement",
  AstStatContinue: "ContinueStatement",
  AstStatTypeAlias: "DataTypeDeclaration",
  AstStatTypeFunction: "FunctionTypeDeclaration",
  AstStatExpr: undefined,
};

const ALTERNATOR_ARMS: ReadonlySet<string> = new Set(explicitRuleNames("LuauAlternatorArms"));
const TREE_KINDS = new Set(Object.values(STATEMENT_KINDS));
const CLOSED_BY_END = new Set(["FunctionDefinition", "IfBlock", "WhileLoop", "ForLoop", "DoBlock", "FunctionTypeDeclaration"]);
const ACCESS = /^(AccessPart|Parenthetical|PropertyIndexer|PropertyAccessor|Chained\w+)$/;
const LINE_CONTINUATION = /^(Indexer)?LineContinuation$/;
const LOOP_PART = /^(WhileLoop|ForLoop|ExplicitLoop)(_|$)/;
const STATEMENT_LIST =
  /^(FunctionDefinition|FunctionBody|FunctionTypeDeclaration|MethodDefinition|IfBlock|ElseifBlock|ElseBlock|DoBlock|RepeatLoop|WhileLoop|ForLoop|ExplicitStatement|ExplicitBlockStatement|ExplicitLoop|ChooseBlock|ChooseThenClause|SparkleHandlerClosure)(_content)?$/;

export function luauKind(name: string): string {
  return name.replace(/^Luau(Sparkdown)?(Explicit(?!Statement|BlockStatement|Loop(_|$)))?/, "");
}

interface TreeExtent {
  kind: string;
  from: number;
  to: number;
}

function holdsAssignment(node: SyntaxNode): boolean {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (luauKind(child.name) === "AssignmentOperation" || holdsAssignment(child)) return true;
  }
  return false;
}

function previousPart(node: SyntaxNode): SyntaxNode | null {
  let part = node.prevSibling;
  while (part && (COMMENT.test(part.name) || NEUTRAL.test(part.name))) part = part.prevSibling;
  return part;
}

function contentKinds(node: SyntaxNode): string[] {
  const kinds: string[] = [];
  for (let part = node.getChild(`${node.name}_content`)?.firstChild ?? null; part; part = part.nextSibling) {
    if (!COMMENT.test(part.name) && !NEUTRAL.test(part.name)) kinds.push(luauKind(part.name));
  }
  return kinds;
}

function continuesTarget(part: SyntaxNode): boolean {
  const kind = luauKind(part.name);
  if (LINE_CONTINUATION.test(kind)) return contentKinds(part).every((inner) => ACCESS.test(inner));
  return ACCESS.test(kind);
}

const LIST_COMMA = /^Comma(Separator|LineBreak)$/;
const NO_LIST_VALUE = new Set([...TREE_KINDS, "AssignmentOperation", "SemicolonSeparator"]);
const VALUE_GOES_ON = /(Operation|String|^Table)$/;

function nextPart(node: SyntaxNode): SyntaxNode | null {
  let part = node.nextSibling;
  while (part && (COMMENT.test(part.name) || (NEUTRAL.test(part.name) && part.name !== "Newline"))) part = part.nextSibling;
  return part;
}

function splitListEnd(operation: SyntaxNode): number {
  let end = operation;
  let valueNext = false;
  for (let part = nextPart(end); part; part = nextPart(part)) {
    const kind = luauKind(part.name);
    const beginsStatement = NO_LIST_VALUE.has(kind) && !(valueNext && kind === "FunctionDefinition");
    const goesOn = LIST_COMMA.test(kind) || VALUE_GOES_ON.test(kind) || ACCESS.test(kind) || valueNext;
    if (part.name === "Newline" || beginsStatement || !goesOn) break;
    valueNext = LIST_COMMA.test(kind) && !commaLineBreakValue(part);
    end = part;
  }
  return end.to;
}

function splitAssignment(node: SyntaxNode): TreeExtent | undefined {
  if (luauKind(node.name) !== "AssignmentOperation" || !node.parent || !(isStatement(node) || STATEMENT_LIST.test(luauKind(node.parent.name)))) return undefined;
  const to = splitListEnd(node);
  const unowned = { kind: "Reassignment", from: node.from, to };
  let part = previousPart(node);
  while (part) {
    const kind = luauKind(part.name);
    const before = previousPart(part);
    if (kind === "VariableDefinition") return holdsAssignment(part) ? unowned : { kind, from: part.from, to };
    if (kind === "TypeAnnotationOperation") {
      if (!contentKinds(part).includes("TypeLiteral")) return unowned;
      part = before;
    } else if (kind === "AccessPath" || (kind === "Parenthetical" && !(before && (luauKind(before.name) === "AccessPath" || continuesTarget(before))))) {
      if (!before || luauKind(before.name) !== "CommaSeparator") return { kind: "Reassignment", from: part.from, to };
      part = previousPart(before);
    } else if (continuesTarget(part)) part = before;
    else return unowned;
  }
  return unowned;
}

function statementKind(node: SyntaxNode): string | undefined {
  const kind = luauKind(node.name);
  if (kind === "MethodDefinition") return "FunctionDefinition";
  if (kind === "DoBlock" && LOOP_PART.test(luauKind(node.parent?.name ?? ""))) return undefined;
  if (kind === "ExplicitLoop") {
    const begin = node.getChild(`${node.name}_begin`);
    for (let part = begin?.firstChild; part; part = part.nextSibling) if (part.getChild("LuauForKeyword")) return "ForLoop";
    return "WhileLoop";
  }

  return TREE_KINDS.has(kind) ? kind : undefined;
}

function byteOffsets(text: string): (line: number, column: number) => number {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (line, column) => {
    let at = starts[line] ?? text.length;
    for (let bytes = 0; bytes < column && at < text.length; ) {
      const code = text.codePointAt(at)!;
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      at += code > 0xffff ? 2 : 1;
    }
    return at;
  };
}

interface OfficialExtent {
  kind: string | undefined;
  type: string;
  from: number;
  to: number;
}

function officialExtents(unit: LuauUnitText, isCode: (offset: number) => boolean): OfficialExtent[] {
  const offsetOf = byteOffsets(unit.luau);
  const nodes = jsonNodes(unit.root);
  const extent = (node: AstJson, kind: string | undefined): OfficialExtent => {
    const { begin, end } = jsonLocation(node);
    let start = offsetOf(begin.line, begin.column);
    const attributes = ((node["func"] as AstJson | undefined) ?? node)["attributes"] as AstJson[] | undefined;
    const last = kind === "FunctionDefinition" ? attributes?.at(-1) : undefined;
    if (last) {
      const past = jsonLocation(last).end;
      start = offsetOf(past.line, past.column);
      while (!isCode(unit.documentOffset(start)) || /[\],]/.test(unit.luau[start]!)) start++;
    }
    let to = unit.documentOffset(offsetOf(end.line, end.column) - 1) + 1;
    const from = unit.documentOffset(start);
    while (to > from && !isCode(to - 1)) to--;
    return { kind, type: String(node["type"]), from, to };
  };
  const statements = nodes
    .filter((node) => node["type"] === "AstStatBlock")
    .flatMap((node) => node["body"] as AstJson[])
    .map((statement) => {
      const type = String(statement["type"]);
      if (!(type in STATEMENT_KINDS)) throw new Error(`luauStatementExtents reads no statement of type ${type}`);
      return extent(statement, STATEMENT_KINDS[type]);
    });
  const declared = new Set(
    nodes.filter((node) => /^AstStat(Local|Type)?Function$/.test(String(node["type"]))).map((node) => ((node["func"] ?? node["body"]) as AstJson)["location"]),
  );
  const values = nodes.filter((node) => node["type"] === "AstExprFunction" && !declared.has(node["location"]!)).map((node) => extent(node, "FunctionDefinition"));
  return [...statements, ...values];
}

export function statementExtentProblems(tree: Tree, text: string, unit: LuauUnitText): string[] {
  const code = new Uint8Array(unit.to - unit.from);
  for (let i = 0; i < code.length; i++) {
    const at = unit.from + i;
    code[i] = /\s/.test(text[at]!) || unit.isBlanked?.(at) ? 0 : 1;
  }
  const nodes: TreeExtent[] = [];
  tree.iterate({
    from: unit.from,
    to: unit.to,
    enter: (ref) => {
      if (COMMENT.test(ref.name)) {
        code.fill(0, Math.max(ref.from - unit.from, 0), Math.max(ref.to - unit.from, 0));
        return false;
      }
      if (ALTERNATOR_ARMS.has(ref.name)) return false;
      const kind = ref.to > unit.from && ref.from < unit.to ? statementKind(ref.node) : undefined;
      if (kind) nodes.push({ kind, from: ref.from, to: ref.to });
      const assignment = splitAssignment(ref.node);
      if (assignment) nodes.push(assignment);
      return true;
    },
  });
  const isCode = (at: number) => code[at - unit.from] === 1 && text[at] !== ";";
  const show = (from: number, to: number) => {
    const line = text.slice(0, from).split("\n").length;
    const column = from - (text.lastIndexOf("\n", from - 1) + 1);
    const written = JSON.stringify(text.slice(from, to));
    return `${line}:${column} ${written.length > 90 ? `${written.slice(0, 55)} … ${written.slice(-30)}` : written}`;
  };
  const extents = nodes.flatMap(({ kind, from, to }) => {
    while (from < to && !isCode(from)) from++;
    while (to > from && !isCode(to - 1)) to--;
    return from < to ? [{ kind, from, to }] : [];
  });
  const joinedPast = (lastToken: number, nextToken: number): string | undefined => {
    for (let node: SyntaxNode | null = tree.resolveInner(lastToken, 1); node && !node.type.isTop && !isFlowBlockPart(node); node = node.parent) {
      if (node.to > nextToken) return STATEMENT_LIST.test(luauKind(node.name)) ? undefined : node.name;
    }
    return undefined;
  };
  const official = officialExtents(unit, isCode);
  const problems: string[] = [];
  for (const statement of official) {
    if (statement.kind) {
      const same = extents.filter((extent) => extent.kind === statement.kind && extent.from === statement.from);
      if (same.length === 0) {
        problems.push(`the tree begins no ${statement.kind} where Luau begins its ${statement.type}, ${show(statement.from, statement.to)}`);
        continue;
      }
      const end = Math.max(...same.map((extent) => extent.to));
      if (end > statement.to || (CLOSED_BY_END.has(statement.kind) && end !== statement.to)) {
        problems.push(`the tree ends the ${statement.kind} ${show(statement.from, end)} where Luau ends it as ${show(statement.from, statement.to)}`);
        continue;
      }
      let rest = end;
      while (rest < statement.to && !isCode(rest)) rest++;
      if (statement.kind !== "RepeatLoop" && rest < statement.to && !text.slice(end, rest).includes("\n")) {
        problems.push(`the tree ends the ${statement.kind} ${show(statement.from, end)} before the end Luau gives it, ${show(statement.from, statement.to)}`);
        continue;
      }
    }
    if (statement.type === "AstExprFunction") continue;
    let next = statement.to;
    while (next < unit.to && code[next - unit.from] !== 1) next++;
    if (next >= unit.to) continue;
    const joined = joinedPast(statement.to - 1, next);
    if (joined) problems.push(`the tree's ${joined} runs past the end of Luau's ${statement.type} ${show(statement.from, statement.to)}, into ${show(next, Math.min(next + 20, unit.to))}`);
  }
  for (const extent of extents) {
    if (!official.some((statement) => statement.kind === extent.kind && statement.from === extent.from)) {
      problems.push(`the tree has a ${extent.kind} that Luau does not, ${show(extent.from, extent.to)}`);
    }
  }
  return problems;
}
