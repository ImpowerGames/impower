import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { AuthorWarning } from "../../../inkjs/compiler/Parser/ParsedHierarchy/AuthorWarning";
import { Choice } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import type { ContentList } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import {
  MemoizedDivert,
  memoDivertOf,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/MemoizedDivert";
import { FlowBase } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import {
  MemoizedGather,
  memoGatherOf,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/MemoizedGather";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import {
  type MemoPosition,
  MemoizedStatement,
  markHolder,
  memoOf,
  placeIdentifier,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import {
  MemoizedAssignment,
  MemoizedMultiAssignment,
  memoAssignmentOf,
  memoMultiOf,
  type MemoAssignment,
  type MemoMultiAssignment,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MemoizedAssignment";
import { MultiVariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MultiVariableAssignment";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { Wrap } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Wrap";
import { parsedChildren } from "../../../program/ProgramResolver";
import { ControlCommand as RuntimeControlCommand } from "../../../runtime/ControlCommand";
import { DebugMetadata } from "../../../runtime/DebugMetadata";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { buildDebugMetadata, statementBounds } from "../weave/debugMetadata";
import {
  type MemoAssignmentGroup,
  type MemoDiagnostic,
  type MemoHolder,
  type MemoOwner,
  type PendingMemo,
  StatementMemoEntry,
} from "./memoTypes";
import { isLoopInternal, loopExitOf, loopOf, type StatementShape } from "./statementShape";
import { namesHeldBy } from "./syntheticNameFields";

export type SparkdownNode = GrammarSyntaxNode<SparkdownNodeName>;

export const MEMO_TRIVIA: ReadonlySet<string> = new Set([
  "Newline",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "SparkdownBlockComment",
  "SparkdownLineComment",
]);

export const previewKept = new WeakMap<StatementShape, StatementMemoEntry>();

export const memoKey = (syntax: string, at: number): string => `${syntax}\u0001${at}`;

export const eachStatement = (shape: StatementShape, visit: (statement: StatementShape) => void): void => {
  for (const body of shape.bodies) {
    for (const statement of body.statements) {
      visit(statement);
      eachStatement(statement, visit);
    }
  }
};

export const collectMemos = (
  shape: StatementShape | undefined,
  base: number,
  into: Map<string, StatementMemoEntry>,
): void => {
  if (!shape) {
    return;
  }
  eachStatement(shape, (statement) => {
    const entry = statement.memo;
    if (entry && !entry.stale) {
      into.set(memoKey(entry.syntax, base + statement.from), entry);
    }
    const kept = previewKept.get(statement);
    if (kept && kept !== entry && !kept.stale && kept.complete) {
      const key = memoKey(kept.syntax, base + statement.from);
      if (!into.get(key)?.complete) {
        into.set(key, kept);
      }
    }
  });
};

export const namesOf = (node: SparkdownNode, to: number): string => {
  const names: string[] = [];
  for (
    let at: SparkdownNode | null = node;
    at && at.from < to;
    at = at.nextSibling as SparkdownNode | null
  ) {
    const children: string[] = [];
    for (
      let child = at.firstChild as SparkdownNode | null;
      child;
      child = child.nextSibling as SparkdownNode | null
    ) {
      children.push(child.name);
    }
    names.push(`${at.name}(${children.join(",")})`);
    if (at.to >= to) {
      break;
    }
  }
  return names.join(" ");
};

export const ancestorsOf = (node: SparkdownNode): string => {
  const ancestors: string[] = [];
  for (let at = node.parent as SparkdownNode | null; at; at = at.parent as SparkdownNode | null) {
    ancestors.push(at.name);
  }
  return ancestors.join(" ");
};

const relativeTo = (first: DebugMetadata, at: DebugMetadata | null | undefined): MemoPosition | null =>
  at
    ? {
        line: at.startLineNumber - first.startLineNumber,
        endLine: at.endLineNumber - first.startLineNumber,
        start: at.startCharacterNumber,
        end: at.endCharacterNumber,
      }
    : null;

const placedAt = (first: DebugMetadata, at: MemoPosition): DebugMetadata => {
  const position = new DebugMetadata(first);
  position.startLineNumber = first.startLineNumber + at.line;
  position.endLineNumber = first.startLineNumber + at.endLine;
  position.startCharacterNumber = at.start;
  position.endCharacterNumber = at.end;
  return position;
};

const boundsOf = (
  entry: StatementMemoEntry,
  from: number,
  to: number,
  ctx: LowerContext,
): DebugMetadata => {
  const line = ctx.lineNumber(from) + 1;
  if (entry.bounds?.length !== to - from) {
    const range = statementBounds(from, to, ctx);
    const own = buildDebugMetadata(range.from, range.to, ctx);
    entry.bounds = {
      length: to - from,
      at: {
        line: own.startLineNumber - line,
        endLine: own.endLineNumber - line,
        start: own.startCharacterNumber,
        end: own.endCharacterNumber,
      },
    };
    return own;
  }
  const { at } = entry.bounds;
  const own = new DebugMetadata();
  own.startLineNumber = line + at.line;
  own.endLineNumber = line + at.endLine;
  own.startCharacterNumber = at.start;
  own.endCharacterNumber = at.end;
  if (ctx.filePath) {
    own.filePath = ctx.filePath;
  }
  return own;
};

const placeTargets = (assignment: MultiVariableAssignment, recorded: MemoMultiAssignment): void => {
  assignment.targetAssignments.forEach((target, i) => {
    target.debugMetadata = assignment.ownDebugMetadata;
    placeIdentifier(target, recorded.at[i] ?? null);
  });
};

export const standInFor = (
  entry: StatementMemoEntry,
  from: number,
  to: number,
  ctx: LowerContext,
): ParsedObject => {
  const statement =
    entry.stand?.kind === "divert"
      ? new MemoizedDivert(entry, entry.stand)
      : entry.stand?.kind === "assignment"
        ? new MemoizedAssignment(entry, entry.stand)
        : entry.stand?.kind === "multi"
          ? new MemoizedMultiAssignment(entry, entry.stand)
          : entry.stand?.kind === "gather"
            ? new MemoizedGather(entry, entry.stand)
            : new MemoizedStatement(entry);
  statement.debugMetadata = boundsOf(entry, from, to, ctx);
  if (statement instanceof MultiVariableAssignment && entry.stand?.kind === "multi") {
    placeTargets(statement, entry.stand);
  } else if (entry.stand?.kind === "group") {
    for (const part of entry.stand.parts) {
      const assignment =
        part.kind === "multi"
          ? new MultiVariableAssignment(
              part.names.map((name) => new Identifier(name)),
              [],
              part.local,
            )
          : new VariableAssignment({
              variableIdentifier: new Identifier(part.name),
              isTemporaryNewDeclaration: part.local,
            });
      statement.AddContent(assignment);
      assignment.debugMetadata = statement.ownDebugMetadata;
      if (assignment instanceof MultiVariableAssignment && part.kind === "multi") {
        placeTargets(assignment, part);
      } else if (part.kind === "assignment") {
        placeIdentifier(assignment, part.at);
      }
    }
  } else if (entry.stand && entry.stand.kind !== "divert" && entry.stand.kind !== "multi") {
    placeIdentifier(statement, entry.stand.at);
  }
  return statement;
};

export interface PlacedObject {
  key: readonly [number, number, number];
  obj: ParsedObject;
}

export const keyAt = (at: number, rank: number, ctx: LowerContext): PlacedObject["key"] => [
  ctx.lineNumber(at) + 1,
  ctx.characterNumber(at) + 1,
  rank,
];

export const placeInOrder = (items: PlacedObject[]): ParsedObject[] =>
  items
    .map((item, i) => ({ item, i }))
    .sort(
      (a, b) =>
        a.item.key[0] - b.item.key[0] ||
        a.item.key[1] - b.item.key[1] ||
        a.item.key[2] - b.item.key[2] ||
        a.i - b.i,
    )
    .map(({ item }) => item.obj);

const buildHolderObject = (holder: MemoHolder, name: Identifier): ParsedObject => {
  switch (holder.kind) {
    case "label": {
      const gather = new Gather(name, holder.depth);
      gather.endsChooseBlock = holder.endsChooseBlock;
      gather.endLinesAfterBody = holder.endLinesAfterBody;
      return gather;
    }
    case "choice": {
      const choice = new Choice(
        null as unknown as ContentList,
        null as unknown as ContentList,
        null as unknown as ContentList,
      );
      choice.identifier = name;
      choice.indentationDepth = holder.depth;
      choice.onceOnly = holder.onceOnly;
      return choice;
    }
    default:
      return new VariableAssignment({
        variableIdentifier: name,
        isTemporaryNewDeclaration: holder.kind === "local",
      });
  }
};

export const holdersInto = (
  owner: MemoOwner,
  from: number,
  to: number,
  statement: ParsedObject,
  ctx: LowerContext,
  items: PlacedObject[],
): void => {
  if (owner.holders.length === 0 && !owner.scoped) {
    return;
  }
  const own = statement.ownDebugMetadata;
  if (owner.scoped) {
    items.push({ key: keyAt(from, 0, ctx), obj: new Wrap(RuntimeControlCommand.BeginScope()) });
    items.push({ key: keyAt(to, 3, ctx), obj: new Wrap(RuntimeControlCommand.EndScope()) });
  }
  for (const holder of owner.holders) {
    const { before, shift, after } = holder.name;
    const name = new Identifier(`${before}${shift === null ? "" : from + shift}${after}`);
    const obj = buildHolderObject(holder, name);
    markHolder(obj);
    const place = holder.place;
    if (own && place?.own) {
      obj.debugMetadata = placedAt(own, place.own);
    }
    if (own && place?.name && obj.identifier) {
      obj.identifier.debugMetadata = placedAt(own, place.name);
    }
    const { anchor } = holder;
    items.push({
      key:
        anchor.kind === "end"
          ? keyAt(to, 2, ctx)
          : keyAt(from + anchor.at, anchor.kind === "before" ? 0 : 1, ctx),
      obj,
    });
  }
};

export const shiftedDiagnostic = (diagnostic: InkDiagnostic, line: number): InkDiagnostic =>
  diagnostic.source
    ? {
        ...diagnostic,
        source: {
          ...diagnostic.source,
          startLineNumber: diagnostic.source.startLineNumber + line,
          endLineNumber: diagnostic.source.endLineNumber + line,
        },
      }
    : { ...diagnostic };

const relativeDiagnostics = (
  diagnostics: readonly InkDiagnostic[] | undefined,
  line: number,
  endLine: number,
): MemoDiagnostic[] | undefined => {
  const out: MemoDiagnostic[] = [];
  for (const diagnostic of diagnostics ?? []) {
    const source = diagnostic.source;
    if (source) {
      const start = source.startLineNumber - 1 - line;
      const end = source.endLineNumber - 1 - line;
      if (start < 0 || end > endLine - line) {
        return undefined;
      }
    }
    out.push({ diagnostic: shiftedDiagnostic(diagnostic, -line) });
  }
  return out;
};

const ownerReads = (obj: ParsedObject, top: boolean): boolean => {
  if (
    obj instanceof Choice ||
    obj instanceof Gather ||
    obj instanceof TunnelOnwards ||
    obj instanceof AuthorWarning ||
    obj instanceof FlowBase ||
    (top && obj instanceof Weave) ||
    (obj instanceof Divert && !obj.isFunctionCall && !loopExitOf.has(obj))
  ) {
    return true;
  }
  return (obj.content ?? []).some((child) => ownerReads(child, false));
};

const ownerReadsOwn = (
  obj: ParsedObject,
  nested: ReadonlySet<ParsedObject>,
  held: (obj: ParsedObject) => boolean,
): boolean => {
  if (nested.has(obj)) {
    return false;
  }
  if (
    !held(obj) &&
    (obj instanceof Choice ||
      obj instanceof Gather ||
      obj instanceof TunnelOnwards ||
      obj instanceof AuthorWarning ||
      obj instanceof FlowBase ||
      (obj instanceof Divert && !obj.isFunctionCall))
  ) {
    return true;
  }
  return (obj.content ?? []).some((child) => ownerReadsOwn(child, nested, held));
};

const memoGroupOf = (objects: readonly ParsedObject[]): MemoAssignmentGroup | null => {
  const parts: (MemoAssignment | MemoMultiAssignment)[] = [];
  for (const obj of objects) {
    const part =
      obj instanceof VariableAssignment
        ? memoAssignmentOf(obj)
        : obj instanceof MultiVariableAssignment
          ? memoMultiOf(obj)
          : null;
    if (!part) {
      return null;
    }
    parts.push(part);
  }
  return { kind: "group", parts };
};

interface HolderPart {
  obj: ParsedObject;
  name: string;
}

interface WalkPosition {
  order: number;
  inside: StatementShape | null;
  entered: number;
}

const isPlacedHolderName = (name: string): boolean => {
  // value-level: the name of a label or a local its lowering made
  return name.includes("$");
};

const parseHolderName = (name: string, from: number): MemoHolder["name"] | null => {
  // value-level: the name of a label or a local its lowering made
  if (!name.includes("$")) {
    return { before: name, shift: null, after: "" };
  }
  // value-level: the name of a label or a local its lowering made
  const parts = /^([^$]*\$)(\d+)(\D[^$]*)?$/.exec(name);
  if (!parts) {
    return null;
  }
  return {
    before: parts[1]!,
    shift: Number(parts[2]) - from,
    after: parts[3] ?? "",
  };
};

const collectHolderParts = (
  shape: StatementShape,
  nested: ReadonlySet<ParsedObject>,
  held: (obj: ParsedObject) => boolean,
): HolderPart[] => {
  const parts: HolderPart[] = [];
  const collect = (obj: ParsedObject) => {
    if (nested.has(obj)) {
      return;
    }
    const name =
      obj instanceof Gather || obj instanceof Choice
        ? obj.name
        : obj instanceof VariableAssignment
          ? obj.variableName
          : null;
    if (held(obj) && name) {
      parts.push({ obj, name });
    }
    for (const child of obj.content ?? []) {
      collect(child);
    }
  };
  shape.objects.forEach(collect);
  return parts;
};

const indexHolderPositions = (
  shape: StatementShape,
  parts: readonly HolderPart[],
): {
  entered: StatementShape[];
  nameAt: Map<string, WalkPosition>;
  objectAt: Map<ParsedObject, WalkPosition>;
  stepCount: number;
} => {
  const names = new Set(parts.filter(({ name }) => isPlacedHolderName(name)).map(({ name }) => name));
  const objects = new Set(parts.map(({ obj }) => obj));
  const statementOf = new Map<ParsedObject, StatementShape>();
  eachStatement(shape, (statement) => {
    for (const obj of statement.objects) {
      statementOf.set(obj, statement);
    }
  });
  const entered: StatementShape[] = [];
  const seen = new Set<StatementShape>();
  const nameAt = new Map<string, WalkPosition>();
  const objectAt = new Map<ParsedObject, WalkPosition>();
  let step = 0;
  const walk = (obj: ParsedObject, inside: StatementShape | null) => {
    const statement = statementOf.get(obj) ?? inside;
    if (statement && !seen.has(statement)) {
      seen.add(statement);
      entered.push(statement);
    }
    if (objects.has(obj)) {
      objectAt.set(obj, { order: step++, inside: statement, entered: entered.length });
    }
    for (const name of namesHeldBy(obj)) {
      if (names.has(name) && !nameAt.has(name)) {
        nameAt.set(name, { order: step++, inside: statement, entered: entered.length });
      }
    }
    for (const child of parsedChildren(obj)) {
      walk(child, statement);
    }
  };
  shape.objects.forEach((obj) => walk(obj, null));
  return { entered, nameAt, objectAt, stepCount: step };
};

const holdersOf = (
  pending: PendingMemo,
  nested: ReadonlySet<ParsedObject>,
  held: (obj: ParsedObject) => boolean,
): MemoHolder[] | null => {
  const { shape } = pending;
  const first = shape.objects[0]?.ownDebugMetadata ?? null;
  const parts = collectHolderParts(shape, nested, held);
  const { entered, nameAt, objectAt, stepCount } = indexHolderPositions(shape, parts);
  const atOf = ({ obj, name }: HolderPart) =>
    isPlacedHolderName(name) ? nameAt.get(name) : objectAt.get(obj);
  const anchorOf = (at: WalkPosition | undefined): MemoHolder["anchor"] => {
    if (at?.inside) {
      return { kind: "in", at: at.inside.from - shape.from };
    }
    const next = at ? entered[at.entered] : undefined;
    return next ? { kind: "before", at: next.from - shape.from } : { kind: "end" };
  };
  const order = (part: HolderPart) => atOf(part)?.order ?? stepCount;
  const sorted = parts
    .map((part, i) => ({ part, i }))
    .sort((a, b) => order(a.part) - order(b.part) || a.i - b.i);
  const out: MemoHolder[] = [];
  for (const { part } of sorted) {
    const { obj, name } = part;
    const parsedName = parseHolderName(name, pending.from);
    if (!parsedName) {
      return null;
    }
    out.push({
      kind:
        obj instanceof Gather
          ? "label"
          : obj instanceof Choice
            ? "choice"
            : (obj as VariableAssignment).isNewTemporaryDeclaration
              ? "local"
              : "assign",
      name: parsedName,
      depth: obj instanceof Gather || obj instanceof Choice ? obj.indentationDepth : 0,
      endsChooseBlock: obj instanceof Gather && obj.endsChooseBlock,
      endLinesAfterBody: obj instanceof Gather ? obj.endLinesAfterBody : 0,
      onceOnly: obj instanceof Choice && obj.onceOnly,
      anchor: anchorOf(atOf(part)),
      place: first
        ? {
            own: relativeTo(first, obj.ownDebugMetadata),
            name: relativeTo(first, obj.identifier?.debugMetadata),
          }
        : null,
    });
  }
  return out;
};

const ownerOf = (pending: PendingMemo): MemoOwner | null => {
  const { shape } = pending;
  if (!pending.nested || !pending.nestedLoweringReads || !pending.pushed) {
    return null;
  }
  const nestedObjs = new Set<ParsedObject>();
  const descendants: StatementMemoEntry[] = [];
  let remembered = true;
  eachStatement(shape, (statement) => {
    if (!statement.memo) {
      remembered = false;
      return;
    }
    descendants.push(statement.memo);
    for (const obj of statement.objects) {
      nestedObjs.add(obj);
    }
  });
  const loop = loopOf.has(shape.objects[0]!);
  const declaresLocal =
    !loop &&
    descendants.some(
      (entry) =>
        ((entry.stand?.kind === "assignment" || entry.stand?.kind === "multi") && entry.stand.local) ||
        (entry.stand?.kind === "group" && entry.stand.parts.some((part) => part.local)),
    );
  const only = shape.objects.length === 1 ? shape.objects[0] : undefined;
  const choose = only instanceof Weave && only.isChooseBlock;
  const held = (obj: ParsedObject) =>
    loop ? isLoopInternal(obj) : choose && (obj instanceof Choice || obj instanceof Gather);
  if (
    !remembered ||
    declaresLocal ||
    shape.objects.some((obj) => ownerReadsOwn(obj, nestedObjs, held))
  ) {
    return null;
  }
  const holders = holdersOf(pending, nestedObjs, held);
  if (!holders) {
    return null;
  }
  const at = (offset: number) => offset - shape.from;
  return {
    bodies: shape.bodies.map((body) => ({
      headStart: at(body.headStart),
      headEnd: at(body.headEnd),
      nextStart: at(body.nextStart),
      statements: body.statements.map((statement) => ({
        entry: statement.memo!,
        node: statement.node,
        from: at(statement.from),
        to: at(statement.to),
      })),
    })),
    reads: pending.nested,
    descendants,
    holders,
    scoped: loop,
    choose,
  };
};

export const rememberPending = (
  pending: PendingMemo,
  inBodies: ReadonlySet<StatementShape>,
): StatementMemoEntry | undefined => {
  const { shape, recording } = pending;
  const only = shape.objects.length === 1 ? shape.objects[0] : undefined;
  const stand =
    only instanceof Divert
      ? loopExitOf.has(only)
        ? null
        : memoDivertOf(only)
      : only instanceof VariableAssignment
        ? memoAssignmentOf(only)
        : only instanceof MultiVariableAssignment
          ? memoMultiOf(only)
          : only instanceof Gather
            ? memoGatherOf(only)
            : shape.objects.length > 1
              ? memoGroupOf(shape.objects)
              : null;
  if (recording.unkeyable !== null || !inBodies.has(shape) || shape.objects.length === 0) {
    return undefined;
  }
  let owner: MemoOwner | null = null;
  if (shape.bodies.length > 0) {
    owner = ownerOf(pending);
    if (!owner) {
      return undefined;
    }
  } else if (!stand && shape.objects.some((obj) => ownerReads(obj, true))) {
    return undefined;
  }
  const diagnostics = relativeDiagnostics(
    owner ? pending.pushed : recording.diagnostics,
    pending.line,
    pending.endLine,
  );
  const blockDiagnostics = relativeDiagnostics(
    pending.block?.diagnostics,
    pending.line,
    pending.endLine,
  );
  if (!diagnostics || !blockDiagnostics) {
    return undefined;
  }
  return new StatementMemoEntry({
    syntax: pending.syntax,
    reads: recording.reads,
    loweringReads: [
      ...recording.loweringReads.map((read) => ({
        kind: read.kind,
        value: read.value,
        node: read.node,
        at: read.from - pending.from,
      })),
      ...(owner ? pending.nestedLoweringReads! : []),
    ],
    diagnostics,
    blockDiagnostics,
    own: {
      other: [...shape.reads.other],
      context: shape.reads.context,
      recorded: shape.reads.recorded,
    },
    holdsBlock: pending.holdsBlock,
    stand,
    owner,
  });
};

export const memosOf = (
  shape: StatementShape | undefined,
): { served: StatementShape[]; lowered: StatementShape[] } => {
  const served: StatementShape[] = [];
  const lowered: StatementShape[] = [];
  if (shape) {
    eachStatement(shape, (statement) => {
      if (!statement.memo) {
        return;
      }
      (memoOf(statement.objects[0]) ? served : lowered).push(statement);
    });
  }
  return { served, lowered };
};

export const nestedObjects = (shape: StatementShape): Set<ParsedObject> => {
  const out = new Set<ParsedObject>();
  eachStatement(shape, (statement) => {
    for (const obj of statement.objects) {
      out.add(obj);
    }
  });
  return out;
};
