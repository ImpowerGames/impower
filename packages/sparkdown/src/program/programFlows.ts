import {
  functionOfBody,
  functionShapeOf,
  type BodyShape,
  type FunctionShape,
  type StatementReads,
  type StatementShape,
} from "../compiler/lower/memo/statementShape";
import { AuthorWarning } from "../inkjs/compiler/Parser/ParsedHierarchy/AuthorWarning";
import { ConstantDeclaration } from "../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { Divert } from "../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { DivertTarget } from "../inkjs/compiler/Parser/ParsedHierarchy/Divert/DivertTarget";
import { FlowBase } from "../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { FunctionCall } from "../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { memoOf } from "../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import { Gather } from "../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Knot } from "../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Statement } from "../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { Stitch } from "../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import type { Story } from "../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { Text } from "../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { DebugMetadata } from "../compiler/diagnostics/DebugMetadata";
import type {
  BodySource,
  DeclarationSource,
  DeclaredGlobal,
  FlowSource,
  UnsupportedConstructSite,
  StatementSource,
} from "./ChunkStore";
import type { ProgramEmitter } from "./ProgramEmitter";
import { parameterKinds } from "./ProgramFacts";
import { Op } from "./ProgramInstructions";
import { SymbolKind } from "./ProgramSymbols";
import { functionPartOf, writerOf } from "./functionStatement";

export interface StatementRecord {
  uri: string;
  line: number;
  source: () => string;
  syntax: () => string;
  reads: string;
  range: DebugMetadata | null;
  shape?: StatementShape;
  lineAt?: (offset: number) => number;
  columnAt?: (offset: number) => number;
  text?: (from: number, to: number) => string;
  fingerprint: () => string;
  fingerprintOf?: (
    from: number,
    to: number,
    cuts?: readonly { from: number; to: number }[],
  ) => string;
  positionOf?: (offset: number) => { line: number; column: number };
  lineEnd?: (line: number) => number;
}

export interface ProgramFlowsInput {
  story: Story;
  uri: string;
  preludeUri?: string;
  blockOf(obj: ParsedObject): object | undefined;
  record(block: object): StatementRecord | undefined;
  lineCount(uri: string): number;
  flowEndLine?(uri: string, header: number): number | undefined;
}

export interface ProgramFlows {
  flows: FlowSource[];
  declarations: DeclarationSource[];
  unsupported?: UnsupportedConstructSite;
  unsupportedCounts: Record<string, number>;
  functions: number;
  walked: number;
}

export const programFlows = (input: ProgramFlowsInput): ProgramFlows => {
  const flows: FlowSource[] = [];
  const out: ProgramFlows = {
    flows,
    declarations: [],
    unsupportedCounts: {},
    functions: 0,
    walked: 0,
  };
  let walk: WalkedContent | undefined;
  const fail = (construct: string, uri: string, line: number) => {
    if (walk) {
      walk.failed = true;
    }
    out.unsupported ??= { construct, uri, line };
    out.unsupportedCounts[construct] = (out.unsupportedCounts[construct] ?? 0) + 1;
  };
  const headerLines: { uri: string; line: number }[] = [];
  const closes = new Map<FlowSource, number>();
  const functionFlows: FlowSource[] = [];
  const flowFunctions = new Set<ParsedObject>();
  const writes: DeclarationSource[] = [];

  const flowStatementsOf = (
    content: readonly ParsedObject[],
    uri: string,
    flowLine: number,
  ): StatementSource[] => {
    const walked = walkedContents.get(content);
    if (walked && walked.uri === uri && walked.holds(input)) {
      for (const [statement, writeUri] of walked.writes) {
        write(statement, writeUri);
      }
      return walked.statements.slice();
    }
    walk = new WalkedContent(uri);
    try {
      const statements = statementsOf(content, uri, flowLine);
      if (walk.failed) {
        walkedContents.delete(content);
      } else {
        walk.statements = statements.slice();
        walkedContents.set(content, walk);
      }
      return statements;
    } finally {
      walk = undefined;
    }
  };

  const statementsOf = (
    content: readonly ParsedObject[],
    uri: string,
    flowLine: number,
    found?: (statement: StatementSource) => void,
  ): StatementSource[] => {
    const statements: StatementSource[] = [];
    let block: object | undefined;
    let placed: ParsedObject | undefined;
    let objects: ParsedObject[] = [];
    const close = () => {
      if (!block) {
        return;
      }
      const record = input.record(block);
      if (objects.every(isDeclaration)) {
      } else if (!record) {
        fail("Statement", uri, flowLine);
      } else if (record.uri !== uri) {
        fail("a statement of another script", record.uri, record.line);
      } else {
        const statement = topLevelStatement(block, objects, record);
        out.walked += 1;
        walk?.pieces.push({ block, placed: placed!, record, line: record.line });
        if (found) {
          found(statement);
        } else {
          statements.push(statement);
        }
      }
      block = undefined;
      objects = [];
    };
    const visit = (list: readonly ParsedObject[]) => {
      list.forEach((obj, i) => {
        const owner = input.blockOf(obj);
        if (!owner) {
          close();
          if (obj instanceof Weave) {
            memberWrites(obj);
          } else if (isDeclaration(obj)) {
          } else if (!isCompilerEnding(list, i) && !isIncludeNewline(obj)) {
            fail(obj.typeName, uri, flowLine);
          }
          return;
        }
        if (owner !== block) {
          close();
          block = owner;
          placed = obj;
        }
        if (obj instanceof Weave && obj.isChooseBlock && obj.assembledFrom) {
          objects.push(obj.assembledFrom);
          visit(obj.content.slice(obj.assembledFrom.content.length));
          return;
        }
        objects.push(...(obj instanceof Statement ? obj.content : [obj]));
      });
    };
    visit(content);
    close();
    return statements;
  };

  const memberWrites = (weave: Weave) => {
    const uri = scriptOf(weave.content, input);
    if (uri !== undefined) {
      statementsOf(weave.content, uri, 0, (statement) => write(statement, uri));
    }
  };
  const write = (statement: StatementSource, uri: string) => {
    walk?.writes.push([statement, uri]);
    const kept = keptWrites.get(statement);
    if (kept?.uri === uri) {
      writes.push(kept);
      return;
    }
    const source = { ...statement, block: writeKey(statement.block), uri, globals: [] };
    keptWrites.set(statement, source);
    writes.push(source);
  };

  const visitFunction = (flow: FlowBase, header: object | undefined) => {
    out.functions += 1;
    const own = functionShapeOf.get(flow);
    if (own && !own.named && !(flow instanceof Knot)) {
      return;
    }
    const record = header ? input.record(header) : undefined;
    if (own?.named) {
      if (!record || !record.lineAt || !record.text) {
        fail(flow.typeName, record?.uri ?? input.uri, record?.line ?? 0);
        return;
      }
      functionFlows.push(evaluatorFlow(flow, own, record));
      return;
    }
    const shape = record?.shape;
    const lowered = flow._loweredFrom ?? flow;
    const writer = shape && writerOf(shape, lowered);
    if (!header || !record || !writer || !record.lineAt || !record.text) {
      fail(flow.typeName, record?.uri ?? input.uri, record?.line ?? 0);
      return;
    }
    const name = flow.identifier?.name ?? "";
    const nested = writer !== shape;
    const written = writer.bodies.length > 1 ? functionPartOf(writer, lowered) : writer;
    const part = written !== writer;
    const firstLine =
      nested || part ? record.lineAt(firstNonSpace(record.text, written)) : record.line;
    const definition = statementOf(
      part ? lowered : nested ? writer : header,
      [],
      nested || part ? (flow.ownDebugMetadata ?? null) : record.range,
      firstLine,
      written,
      record,
    );
    definition.defines = name;
    if (!nested) {
      flowFunctions.add(lowered);
    }
    functionFlows.push({
      name,
      kind: SymbolKind.Function,
      uri: record.uri,
      firstLine,
      span: record.lineAt(Math.max(0, written.to - 1)) + 1 - firstLine,
      statements: [definition],
    });
  };

  const visitFlow = (flow: FlowBase, prefix: string) => {
    const header = input.blockOf(flow);
    if (flow.isFunction) {
      visitFunction(flow, header);
      return;
    }
    const record = header ? input.record(header) : undefined;
    const name = prefix + (flow.identifier?.name ?? "");
    if (!record) {
      fail(flow.typeName, input.uri, 0);
      return;
    }
    if (record.uri === input.preludeUri) {
      fail(flow.typeName, record.uri, record.line);
      return;
    }
    headerLines.push({ uri: record.uri, line: record.line });
    const statements = flowStatementsOf(
      flow._weave?.content ?? [],
      record.uri,
      record.line,
    );
    const runsOwn = statements.length > 0;
    if (flow.hasParameters) {
      statements.unshift(flowEntry(flow, name, header!, record));
    }
    const end = input.flowEndLine?.(record.uri, record.line);
    statements.push(
      runsOwn
        ? flowEnd(header!, end ?? lineAfter(statements, record.line), false)
        : flowEnd(header!, end ?? record.line + 1, true),
    );
    const source: FlowSource = {
      name,
      kind: flow instanceof Stitch ? SymbolKind.Branch : SymbolKind.Scene,
      uri: record.uri,
      firstLine: record.line + 1,
      span: 0,
      statements,
      params: parameterKinds(flow.args),
    };
    flows.push(source);
    if (end !== undefined) {
      closes.set(source, end);
    }
    for (const sub of flow.subFlowsByName.values()) {
      visitFlow(sub, `${name}.`);
    }
  };

  statementsOf(input.story._weave?.content ?? [], input.uri, 0, (statement) =>
    write(statement, input.uri),
  );
  for (const flow of input.story.subFlowsByName.values()) {
    visitFlow(flow, "");
  }

  setFlowSpans(flows, closes, headerLines, (uri) => input.lineCount(uri));
  flows.push(...functionFlows);

  let current: { block: object; source: DeclarationSource } | undefined;
  const runs = new Map<object, number>();
  for (const [name, declaration] of input.story.DeclaredGlobals()) {
    if (!declaration.isGlobalDeclaration || !declaration.expression) {
      continue;
    }
    let placed: ParsedObject | null = declaration.isConstantDeclaration
      ? declaration.expression.parent
      : declaration;
    let block = placed ? input.blockOf(placed) : undefined;
    while (!block && placed?.parent) {
      placed = placed.parent;
      block = input.blockOf(placed);
    }
    const record = block ? input.record(block) : undefined;
    if (!block || !record) {
      fail(declaration.typeName, input.uri, 0);
      continue;
    }
    if (current?.block !== block) {
      const run = runs.get(block) ?? 0;
      runs.set(block, run + 1);
      current = {
        block,
        source: {
          block: run === 0 ? block : runKey(block, run),
          objects: [],
          range: record.range,
          firstLine: record.line,
          source: record.source,
          fingerprint: record.fingerprint,
          syntax:
            run === 0 ? record.syntax : () => `${record.syntax()}\u0000${run}`,
          reads: record.reads,
          fingerprintOf: record.fingerprintOf,
          positionOf: record.positionOf,
          uri: record.uri,
          globals: [],
        },
      };
      out.declarations.push(current.source);
    }
    (current.source.globals as DeclaredGlobal[]).push({
      name: declaration.isRefusedStore ? null : name,
      assignment: declaration,
    });
    const values = [declaration.expression, ...declaration.discarded];
    (current.source.objects as ParsedObject[]).push(...values);
    const bodies = bodiesOfValues(values, record, current.source.bodies?.at(-1));
    if (bodies.length > 0) {
      (current.source as { bodies?: BodySource[] }).bodies = [
        ...(current.source.bodies ?? []),
        ...bodies,
      ];
      current.source.lineEnd = record.lineEnd;
    }
  }
  out.declarations.forEach((declaration, i) => {
    out.declarations[i] = keptDeclaration(declaration);
  });
  placeBodiesOnce(flows, out.declarations, writes, flowFunctions);
  return out;
};

const placeBodiesOnce = (
  flows: readonly FlowSource[],
  declarations: DeclarationSource[],
  writes: readonly DeclarationSource[],
  flowFunctions: ReadonlySet<ParsedObject>,
): void => {
  const globalFunctions = new Set<ParsedObject>();
  for (const declaration of declarations) {
    for (const body of declaration.bodies ?? []) {
      if (body.fn) {
        globalFunctions.add(body.fn);
      }
    }
  }
  if (globalFunctions.size > 0) {
    for (const flow of flows) {
      flow.statements = withoutBodiesOf(flow.statements, globalFunctions);
    }
    for (const declaration of declarations) {
      if (declaration.bodies) {
        (declaration as { bodies?: BodySource[] }).bodies = declaration.bodies.map(
          (body) => withinBody(body, globalFunctions),
        );
      }
    }
  }
  const owned = new Set([...globalFunctions, ...flowFunctions]);
  declarations.push(...withoutBodiesOf(writes, owned));
};

const setFlowSpans = (
  flows: readonly FlowSource[],
  closes: ReadonlyMap<FlowSource, number>,
  headerLines: readonly { uri: string; line: number }[],
  lineCount: (uri: string) => number,
): void => {
  for (const flow of flows) {
    const close = closes.get(flow);
    if (close !== undefined && flow.kind === SymbolKind.Branch) {
      flow.span = Math.max(0, close + 1 - flow.firstLine);
      continue;
    }
    const after = close === undefined ? flow.firstLine : close + 1;
    let end = lineCount(flow.uri);
    for (const header of headerLines) {
      if (
        header.uri === flow.uri &&
        header.line >= after &&
        header.line < end
      ) {
        end = header.line;
      }
    }
    flow.span = Math.max(0, end - flow.firstLine);
  }
};

interface WalkedPiece {
  readonly block: object;
  readonly placed: ParsedObject;
  readonly record: StatementRecord;
  readonly line: number;
}

class WalkedContent {
  failed = false;
  statements: readonly StatementSource[] = [];
  readonly pieces: WalkedPiece[] = [];
  readonly writes: [statement: StatementSource, uri: string][] = [];

  constructor(readonly uri: string) {}

  holds(input: Pick<ProgramFlowsInput, "blockOf" | "record">): boolean {
    for (const piece of this.pieces) {
      if (
        input.blockOf(piece.placed) !== piece.block ||
        input.record(piece.block) !== piece.record ||
        piece.record.line !== piece.line
      ) {
        return false;
      }
    }
    return true;
  }
}

const walkedContents = new WeakMap<readonly ParsedObject[], WalkedContent>();

const keptWrites = new WeakMap<StatementSource, DeclarationSource>();

const keptDeclarations = new WeakMap<object, DeclarationSource>();

const keptDeclaration = (declaration: DeclarationSource): DeclarationSource => {
  if (declaration.bodies) {
    return declaration;
  }
  const kept = keptDeclarations.get(declaration.block);
  if (
    kept &&
    kept.uri === declaration.uri &&
    kept.firstLine === declaration.firstLine &&
    kept.range === declaration.range &&
    kept.source === declaration.source &&
    kept.reads === declaration.reads &&
    kept.globals.length === declaration.globals.length &&
    kept.globals.every(
      (global, i) =>
        global.name === declaration.globals[i]!.name &&
        global.assignment === declaration.globals[i]!.assignment,
    ) &&
    kept.objects.length === declaration.objects.length &&
    kept.objects.every((obj, i) => obj === declaration.objects[i])
  ) {
    return kept;
  }
  keptDeclarations.set(declaration.block, declaration);
  return declaration;
};

const withoutBodiesOf = <T extends StatementSource>(
  statements: readonly T[],
  owned: ReadonlySet<ParsedObject>,
): T[] =>
  statements.map((statement) => {
    if (!statement.bodies?.length) {
      return statement;
    }
    const bodies: BodySource[] = [];
    let skipped = 0;
    for (const body of statement.bodies) {
      if (body.fn && owned.has(body.fn)) {
        skipped += body.headLines + body.span;
        continue;
      }
      const within = withinBody(body, owned);
      bodies.push(skipped === 0 ? within : { ...within, headLines: within.headLines + skipped });
      skipped = 0;
    }
    return bodies.length === statement.bodies.length &&
      bodies.every((body, k) => body === statement.bodies![k])
      ? statement
      : { ...statement, bodies };
  });

const withinBody = (body: BodySource, owned: ReadonlySet<ParsedObject>): BodySource => {
  const statements = withoutBodiesOf(body.statements, owned);
  return statements.every((statement, i) => statement === body.statements[i])
    ? body
    : { ...body, statements };
};

export class FlowEntry extends ParsedObject {
  constructor(readonly flow: FlowBase) {
    super();
  }

  override get typeName(): string {
    return "FlowEntry";
  }

  protected override Prepare(): boolean {
    return false;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    emitter.bindParameters(
      (this.flow.args ?? []).map((arg) => ({
        name: arg.identifier?.name ?? "",
        vararg: !!arg.isVararg,
        rootSlot: arg.rootSlot,
      })),
    );
  }
}

const entryKeys = new WeakMap<object, Map<string, object>>();

const flowEntry = (
  flow: FlowBase,
  name: string,
  header: object,
  record: StatementRecord,
): StatementSource => {
  const params = (flow.args ?? [])
    .map(
      (arg) =>
        `${arg.isByReference ? "ref " : ""}${arg.identifier?.name ?? ""}${arg.isVararg ? "..." : ""}`,
    )
    .join(",");
  const source = `${name}(${params})`;
  const syntax = `FlowEntry\u0000${source}`;
  let keys = entryKeys.get(header);
  if (!keys) {
    keys = new Map();
    entryKeys.set(header, keys);
  }
  let block = keys.get(syntax);
  if (!block) {
    block = {};
    keys.set(syntax, block);
  }
  return {
    block,
    objects: [new FlowEntry(flow)],
    range: null,
    firstLine: record.line,
    source: () => source,
    syntax: () => syntax,
    reads: "",
  };
};

export class FlowEnd extends ParsedObject {
  override get typeName(): string {
    return "FlowEnd";
  }

  protected override Prepare(): boolean {
    return false;
  }

  public override EmitProgram(emitter: ProgramEmitter): void {
    emitter.emit(Op.Done);
  }
}

const lineRange = (line: number): DebugMetadata => {
  const range = new DebugMetadata();
  range.startLineNumber = line + 1;
  range.endLineNumber = line + 1;
  range.startCharacterNumber = 1;
  range.endCharacterNumber = 1;
  return range;
};

const lineAfter = (
  statements: readonly StatementSource[],
  header: number,
): number => {
  let last = header;
  for (const statement of statements) {
    last = Math.max(
      last,
      statement.range ? statement.range.endLineNumber - 1 : statement.firstLine,
    );
  }
  return last + 1;
};

const flowEndKeys = new WeakMap<object, Map<string, object>>();

const flowEnd = (
  header: object,
  line: number,
  row: boolean,
): StatementSource => {
  const syntax = `FlowEnd\u0000${row ? "row" : ""}`;
  let keys = flowEndKeys.get(header);
  if (!keys) {
    keys = new Map();
    flowEndKeys.set(header, keys);
  }
  let block = keys.get(syntax);
  if (!block) {
    block = {};
    keys.set(syntax, block);
  }
  return {
    block,
    objects: [new FlowEnd()],
    range: row ? lineRange(line) : null,
    firstLine: line,
    source: () => "end",
    syntax: () => syntax,
    reads: "",
  };
};

const scriptOf = (
  content: readonly ParsedObject[],
  input: ProgramFlowsInput,
): string | undefined => {
  for (const obj of content) {
    const block = input.blockOf(obj);
    const record = block ? input.record(block) : undefined;
    if (record) {
      return record.uri;
    }
  }
  return undefined;
};

const evaluatorFlow = (
  flow: FlowBase,
  own: FunctionShape,
  record: StatementRecord,
): FlowSource => {
  const name = flow.identifier?.name ?? "";
  const lineAt = record.lineAt!;
  const text = record.text!;
  const range = flow.ownDebugMetadata;
  const firstLine = lineAt(own.from);
  const statements = sourceStatementsOf(own.body).map((nested) => {
    const statement = nestedStatement(nested, record);
    return statement.range ? statement : { ...statement, range };
  });
  let source: string | undefined;
  const sourceOf = () => (source ??= text(own.from, own.to));
  let fingerprint: string | undefined;
  let syntax: string | undefined;
  const definition: StatementSource = {
    block: flow,
    objects: [],
    range,
    firstLine,
    source: sourceOf,
    fingerprint: () => (fingerprint ??= record.fingerprintOf!(own.from, own.to)),
    syntax: () =>
      (syntax ??= `${name}\u0000${record.columnAt?.(own.from) ?? 0}\u0000${sourceOf()}`),
    reads: "",
    fingerprintOf: record.fingerprintOf,
    positionOf: record.positionOf,
    bodies: [bodyOf(own.body, statements, lineAt, firstLine, record.fingerprintOf)],
    lineEnd: record.lineEnd,
    defines: name,
  };
  return {
    name,
    kind: SymbolKind.Function,
    uri: record.uri,
    firstLine,
    span: lineAt(Math.max(own.from, own.to - 1)) + 1 - firstLine,
    statements: [definition],
  };
};

const functionBodiesOf = (
  objects: readonly ParsedObject[],
  record: StatementRecord,
  above: number,
): BodySource[] => {
  if (!record.lineAt || !record.text) {
    return [];
  }
  const found: BodyShape[] = [];
  const seen = new Set<ParsedObject>();
  const visit = (obj: ParsedObject) => {
    if (obj instanceof DivertTarget) {
      const target = obj.divert.targetContent;
      const fn = target ? functionShapeOf.get(target) : undefined;
      if (target && fn && !seen.has(target)) {
        seen.add(target);
        found.push(fn.body);
      }
    }
    const children = obj instanceof FunctionCall ? obj.args : obj.content;
    for (const child of children ?? []) {
      visit(child);
    }
  };
  objects.forEach(visit);
  found.sort((a, b) => a.headEnd - b.headEnd);
  return found.map((shape) => {
    const statements = sourceStatementsOf(shape).map((nested) =>
      nestedStatement(nested, record),
    );
    const body = bodyOf(shape, statements, record.lineAt!, above, record.fingerprintOf);
    above = body.firstLine + body.span;
    return body;
  });
};

const bodiesOfValues = (
  values: readonly ParsedObject[],
  record: StatementRecord,
  last: BodySource | undefined,
): BodySource[] =>
  values.some(holdsDivertTarget)
    ? functionBodiesOf(values, record, last ? last.firstLine + last.span : record.line)
    : [];

const holdsDivertTarget = (obj: ParsedObject): boolean => {
  let holds = divertTargetHolders.get(obj);
  if (holds === undefined) {
    holds = obj instanceof DivertTarget;
    const children = obj instanceof FunctionCall ? obj.args : obj.content;
    for (const child of children ?? []) {
      holds = holdsDivertTarget(child) || holds;
    }
    divertTargetHolders.set(obj, holds);
  }
  return holds;
};

const divertTargetHolders = new WeakMap<ParsedObject, boolean>();

const writeKeys = new WeakMap<object, object>();

const writeKey = (block: object): object => {
  let key = writeKeys.get(block);
  if (!key) {
    key = {};
    writeKeys.set(block, key);
  }
  return key;
};

const runKeys = new WeakMap<object, object[]>();

const runKey = (block: object, run: number): object => {
  let keys = runKeys.get(block);
  if (!keys) {
    keys = [];
    runKeys.set(block, keys);
  }
  return (keys[run - 1] ??= {});
};

const topLevelStatement = (
  block: object,
  objects: ParsedObject[],
  record: StatementRecord,
): StatementSource => {
  const kept = keptStatements.get(block);
  if (
    kept &&
    kept.record === record &&
    kept.line === record.line &&
    kept.objects.length === objects.length &&
    kept.objects.every((obj, i) => obj === objects[i])
  ) {
    return kept.source;
  }
  const source = statementOfRecord(block, objects, record);
  keptStatements.set(block, { record, line: record.line, objects, source });
  return source;
};

const keptStatements = new WeakMap<
  object,
  {
    record: StatementRecord;
    line: number;
    objects: readonly ParsedObject[];
    source: StatementSource;
  }
>();

const statementOfRecord = (
  block: object,
  objects: ParsedObject[],
  record: StatementRecord,
): StatementSource => {
  const shape = record.shape;
  if (!shape || shape.bodies.length === 0 || !record.lineAt || !record.text) {
    return {
      block,
      objects,
      range: record.range,
      firstLine: record.line,
      source: record.source,
      fingerprint: record.fingerprint,
      syntax: record.syntax,
      reads: shape ? readsKeyOf(shape) : record.reads,
      fingerprintOf: record.fingerprintOf,
      positionOf: record.positionOf,
    };
  }
  return statementOf(block, objects, record.range, record.line, shape, record);
};

const statementOf = (
  block: object,
  objects: ParsedObject[],
  range: DebugMetadata | null,
  firstLine: number,
  shape: StatementShape,
  record: StatementRecord,
  inPlace = false,
): StatementSource => {
  const lineAt = record.lineAt!;
  const text = record.text!;
  const bodies: BodySource[] = [];
  let above = firstLine;
  const cuts: { from: number; to: number }[] = [];
  const ordered = [...shape.bodies].sort((a, b) => a.headEnd - b.headEnd);
  for (const body of ordered) {
    const statements = sourceStatementsOf(body).map((nested) =>
      nestedStatement(nested, record),
    );
    const source = bodyOf(body, statements, lineAt, above, record.fingerprintOf, inPlace);
    bodies.push(source);
    above = source.firstLine + source.span;
    cuts.push({ from: lineAt(body.headEnd) + 1, to: lineAt(body.nextStart) });
  }
  let own: string | undefined;
  const ownSource = () =>
    (own ??= cutLines(text(shape.from, shape.to), lineAt(shape.from), cuts));
  let fingerprint: string | undefined;
  let syntax: string | undefined;
  return {
    block,
    objects,
    range,
    firstLine,
    source: ownSource,
    fingerprint: () =>
      (fingerprint ??= record.fingerprintOf!(
        shape.from,
        shape.to,
        cutRanges(text(shape.from, shape.to), shape.from, ordered),
      )),
    syntax: () =>
      (syntax ??= `${shape.node}\u0000${record.columnAt?.(shape.from) ?? 0}\u0000${ownSource()}`),
    reads: readsKeyOf(shape),
    fingerprintOf: record.fingerprintOf,
    positionOf: record.positionOf,
    bodies,
    lineEnd: record.lineEnd,
  };
};

const nestedStatement = (
  shape: StatementShape,
  record: StatementRecord,
): StatementSource => {
  const firstLine = record.lineAt!(firstNonSpace(record.text!, shape));
  const served = shape.objects[0];
  if (served && memoOf(served) && shape.memo && shape.bodies.length > 0) {
    return {
      ...statementOf(shape.memo, [], served.ownDebugMetadata, firstLine, shape, record),
      memo: true,
      stands: [served],
    };
  }
  if (served && memoOf(served) && shape.memo) {
    let source: string | undefined;
    const sourceOf = () => (source ??= record.text!(shape.from, shape.to));
    let fingerprint: string | undefined;
    let syntax: string | undefined;
    return {
      block: shape.memo,
      objects: [],
      memo: true,
      stands: [served],
      range: served.ownDebugMetadata,
      firstLine,
      source: sourceOf,
      fingerprint: () => (fingerprint ??= record.fingerprintOf!(shape.from, shape.to)),
      syntax: () =>
        (syntax ??= `${shape.node}\u0000${record.columnAt!(shape.from)}\u0000${sourceOf()}`),
      reads: readsKeyOf(shape),
      fingerprintOf: record.fingerprintOf,
      positionOf: record.positionOf,
    };
  }
  const objects = shape.objects
    .flatMap((obj) => (obj instanceof Statement ? obj.content : [obj]))
    .filter((obj) => !isStoryFlow(obj));
  const range = objects[0]?.ownDebugMetadata ?? null;
  if (shape.bodies.length > 0) {
    return statementOf(
      shape.memo ?? shape,
      objects,
      range,
      firstLine,
      shape,
      record,
      objects.some((obj) => obj instanceof FlowBase),
    );
  }
  let source: string | undefined;
  const sourceOf = () => (source ??= record.text!(shape.from, shape.to));
  let fingerprint: string | undefined;
  let syntax: string | undefined;
  return {
    block: shape.memo ?? shape,
    objects,
    range,
    firstLine,
    source: sourceOf,
    fingerprint: () => (fingerprint ??= record.fingerprintOf!(shape.from, shape.to)),
    syntax: () =>
      (syntax ??= `${shape.node}\u0000${record.columnAt!(shape.from)}\u0000${sourceOf()}`),
    reads: readsKeyOf(shape),
    fingerprintOf: record.fingerprintOf,
    positionOf: record.positionOf,
  };
};

const bodyOf = (
  shape: BodyShape,
  statements: StatementSource[],
  lineAt: (offset: number) => number,
  above: number,
  fingerprintOf?: (from: number, to: number) => string,
  inPlace = false,
): BodySource => {
  let first = lineAt(shape.headEnd) + 1;
  let end = lineAt(shape.nextStart);
  for (const statement of statements) {
    first = Math.min(first, statement.firstLine);
  }
  first = Math.max(first, above);
  const last = statements[statements.length - 1];
  if (last) {
    end = Math.max(end, last.firstLine + 1);
  }
  end = Math.max(end, first);
  const fn = inPlace ? undefined : functionOfBody.get(shape);
  const part = fn ? functionShapeOf.get(fn) : undefined;
  return {
    shape,
    statements,
    firstLine: first,
    span: end - first,
    headLines: first - above,
    fn,
    partFingerprint:
      part && fingerprintOf ? () => fingerprintOf(part.from, part.to) : undefined,
    headFingerprint: fingerprintOf
      ? () => fingerprintOf(shape.headStart, shape.headEnd)
      : undefined,
  };
};

const firstNonSpace = (
  text: (from: number, to: number) => string,
  shape: StatementShape,
): number => {
  const source = text(shape.from, shape.to);
  const skipped = source.length - source.replace(/^[ \t]+/, "").length;
  return shape.from + skipped;
};

const cutLines = (
  text: string,
  firstLine: number,
  cuts: readonly { from: number; to: number }[],
): string => {
  const lines = text.split("\n");
  const kept: string[] = [];
  lines.forEach((line, i) => {
    const at = firstLine + i;
    const cut = cuts.find((c) => at >= c.from && at < c.to);
    if (!cut) {
      kept.push(line);
    } else if (at === cut.from) {
      kept.push("\u0002");
    }
  });
  return kept.join("\n");
};

const cutRanges = (
  text: string,
  from: number,
  bodies: readonly BodyShape[],
): { from: number; to: number }[] => {
  const out: { from: number; to: number }[] = [];
  for (const body of bodies) {
    const eol = text.indexOf("\n", body.headEnd - from);
    if (eol < 0) {
      continue;
    }
    const start = from + eol + 1;
    const end = from + text.lastIndexOf("\n", body.nextStart - from - 1) + 1;
    if (end > start) {
      out.push({ from: start, to: end });
    }
  }
  return out;
};

export const readsKey = (reads: StatementReads): string => {
  let key = readsKeys.get(reads);
  if (key === undefined) {
    key = JSON.stringify([
      [...reads.callable].sort(),
      [...reads.defineType].sort(),
      reads.other,
      reads.context,
      reads.recorded ?? "",
    ]);
    readsKeys.set(reads, key);
  }
  return key;
};

const readsKeys = new WeakMap<StatementReads, string>();

const memoReads = new WeakMap<object, StatementReads>();

const readsKeyOf = (shape: StatementShape): string => {
  const reads = shape.reads;
  const memo = shape.memo;
  if (!memo || readsKeys.has(reads)) {
    return readsKey(reads);
  }
  const held = memoReads.get(memo);
  memoReads.set(memo, reads);
  if (held && sameReads(held, reads)) {
    const key = readsKey(held);
    readsKeys.set(reads, key);
    return key;
  }
  return readsKey(reads);
};

const sameReads = (a: StatementReads, b: StatementReads): boolean =>
  a.context === b.context &&
  a.recorded === b.recorded &&
  sameEntries(a.callable, b.callable) &&
  sameEntries(a.defineType, b.defineType) &&
  a.other.length === b.other.length &&
  a.other.every((read, i) => read === b.other[i]);

const sameEntries = (a: ReadonlyMap<string, boolean>, b: ReadonlyMap<string, boolean>): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  for (const [name, value] of a) {
    if (b.get(name) !== value) {
      return false;
    }
  }
  return true;
};

export const bodyStatements = (body: BodyShape): StatementShape[] =>
  body.statements.filter(
    (statement) =>
      statement.objects.length === 0 || !statement.objects.every(isStoryFlow),
  );

const sourceStatementsOf = (body: BodyShape): StatementShape[] =>
  bodyStatements(body).filter(
    (statement) =>
      statement.objects.length === 0 || !statement.objects.every(isDeclaration),
  );

export const heldObjectsOf = (body: BodyShape): ParsedObject[] =>
  bodyStatements(body).flatMap((statement) =>
    statement.objects.filter((obj) => !isStoryFlow(obj)),
  );

const isStoryFlow = (obj: ParsedObject): boolean =>
  obj instanceof FlowBase && obj.parent !== null && obj.parent === obj.story;

const isDeclaration = (obj: ParsedObject): boolean =>
  (obj instanceof VariableAssignment && obj.isGlobalDeclaration) ||
  obj instanceof ConstantDeclaration ||
  obj instanceof AuthorWarning;

const isCompilerEnding = (
  content: readonly ParsedObject[],
  i: number,
): boolean => {
  const obj = content[i];
  if (obj instanceof Divert && obj.isDone && i === content.length - 1) {
    return true;
  }
  return (
    obj instanceof Gather &&
    i === content.length - 2 &&
    content[i + 1] instanceof Divert &&
    (content[i + 1] as Divert).isDone
  );
};

const isIncludeNewline = (obj: ParsedObject | undefined): boolean =>
  obj instanceof Text && obj.text === "\n";
