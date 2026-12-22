import type { IFileHandler } from "../../inkjs/compiler/IFileHandler";
import { Choice } from "../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ExternalDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { Divert } from "../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { FunctionCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Gather } from "../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { IncludedFile } from "../../inkjs/compiler/Parser/ParsedHierarchy/IncludedFile";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { ReturnType as ParsedReturnType } from "../../inkjs/compiler/Parser/ParsedHierarchy/ReturnType";
import { Stitch } from "../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { Tag } from "../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import type { StatementRecord } from "../../program/programFlows";
import type { MemoCandidate } from "../../program/ProgramResolver";
import { parsedChildren } from "../lower/weave/parsedChildren";
import { DebugMetadata } from "../../runtime/DebugMetadata";
import type { SourceMetadata } from "../../runtime/Error";
import {
  firstLineRange,
  isDecidedByProject,
  statementDiagnostics,
} from "../diagnostics/loweringDiagnostics";
import { evaluatedIn, type PassWorkCounter } from "../diagnostics/passWork";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { BINDING_ID_PREFIX } from "../lower/sparkle/sparkleExpressions";
import type { SparkdownCompilerState } from "../types/configTypes";
import type { File, SparkProgram } from "../types/programTypes";
import type { ChunkRecord, FlowRun, FlowRunCache } from "./FlowRunCache";
import { rebasedSparkleSpans, rebaseSparkleSpans } from "./rebaseSparkleSpans";
import { resolveRunWrapper } from "./runLuauResolution";
import type { StatementMemoCoordinator } from "./StatementMemoCoordinator";
import {
  addToWeave,
  assemblyWeave,
  closestWeave,
  lastStoryEntry,
  placedContent,
} from "../lower/weave/storyWeave";
import {
  recordSparkleDeclarations,
  type StoryDiagnosticCallback,
} from "./storyDiagnostics";

export function collectChunkRecords(
  annotations: ReturnType<SparkdownDocumentRegistry["annotations"]>,
): ChunkRecord[] {
  const chunkRecords: ChunkRecord[] = [];
  const cur = annotations.compilations.iter();
  while (cur.value) {
    chunkRecords.push({ block: cur.value.type, from: cur.from, to: cur.to });
    cur.next();
  }
  return chunkRecords;
}

export function saveParent(
  obj: ParsedObject,
  previewUndo?: (() => void)[],
): void {
  if (!previewUndo) return;
  const prev = obj.parent;
  previewUndo.push(() => {
    obj.parent = prev;
  });
}

function saveWeaveParents(
  content: readonly ParsedObject[],
  previewUndo?: (() => void)[],
): void {
  if (!previewUndo) return;
  for (const child of content) {
    saveParent(child, previewUndo);
  }
  const last = content.at(-1);
  if (last instanceof Weave) {
    saveWeaveParents(last.content, previewUndo);
  }
}

export interface RestampParams {
  readonly uri: string;
  readonly fileName: string | null;
  readonly version: number;
  readonly previewUndo?: (() => void)[];
  readonly offsetDebugMetadata: (
    metadata: DebugMetadata,
    lineNumberOffset: number,
    version: number,
  ) => void;
}

function ownIdentifiers(c: ParsedObject): Identifier[] {
  return [
    (c as any).identifier,
    (c as any).variableIdentifier,
    (c as any).unresolvedMember,
  ].filter(
    (id): id is Identifier => id instanceof Identifier && !!id.debugMetadata,
  );
}

function restampMetadata(
  metadata: DebugMetadata,
  lineNumberOffset: number,
  params: RestampParams,
): void {
  if (params.previewUndo && metadata.version !== params.version) {
    const prevStart = metadata.startLineNumber;
    const prevEnd = metadata.endLineNumber;
    const prevVersion = metadata.version;
    const prevFileName = metadata.fileName;
    const prevFilePath = metadata.filePath;
    params.previewUndo.push(() => {
      metadata.startLineNumber = prevStart;
      metadata.endLineNumber = prevEnd;
      metadata.version = prevVersion;
      metadata.fileName = prevFileName;
      metadata.filePath = prevFilePath;
    });
  }
  params.offsetDebugMetadata(metadata, lineNumberOffset, params.version);
  metadata.fileName = params.fileName;
  metadata.filePath = params.uri;
}

function restampContent(
  content: ParsedObject[],
  lineNumberOffset: number,
  params: RestampParams,
): void {
  for (const c of content) {
    if (c.debugMetadata) {
      restampMetadata(c.debugMetadata, lineNumberOffset, params);
    }
    for (const id of ownIdentifiers(c)) {
      restampMetadata(id.debugMetadata!, lineNumberOffset, params);
    }
    if ("pathIdentifiers" in c && Array.isArray(c.pathIdentifiers)) {
      for (const p of c.pathIdentifiers) {
        if (p instanceof Identifier && p.debugMetadata) {
          restampMetadata(p.debugMetadata, lineNumberOffset, params);
        }
      }
    }
    restampContent(parsedChildren(c), lineNumberOffset, params);
  }
}

function placeHoistedKnots(params: {
  hoistedKnots: ParsedObject[];
  compiledBlock: object;
  sparkleCollides: boolean;
  bindingEvaluators: Map<string, FlowBase>;
  supersededEvaluators: Set<FlowBase>;
  topLevelFlowBaseObjs: FlowBase[];
  placedBy: WeakMap<ParsedObject, object>;
  previewUndo?: (() => void)[];
}): void {
  const {
    hoistedKnots,
    compiledBlock,
    sparkleCollides,
    bindingEvaluators,
    supersededEvaluators,
    topLevelFlowBaseObjs,
    placedBy,
    previewUndo,
  } = params;
  for (const k of hoistedKnots) {
    if (!(k instanceof FlowBase)) continue;
    const name = k.identifier?.name;
    if (name?.startsWith(BINDING_ID_PREFIX)) {
      if (sparkleCollides) continue;
      const earlier = bindingEvaluators.get(name);
      if (earlier) supersededEvaluators.add(earlier);
      bindingEvaluators.set(name, k);
    }
    saveParent(k, previewUndo);
    topLevelFlowBaseObjs.push(k);
    placedBy.set(k, compiledBlock);
  }
}

interface PlaceBlockContentParams {
  readonly flow: ParsedObject;
  readonly compiledBlock: object;
  readonly recFrom: number;
  readonly uuid: string | undefined;
  readonly hoisted: boolean;
  readonly resumesScene: (from: number) => boolean;
  readonly topLevelFlowBaseObjs: FlowBase[];
  readonly topLevelWeaveObjs: ParsedObject[];
  readonly topLevelContent: (FlowBase | Weave)[];
  readonly placedBy: WeakMap<ParsedObject, object>;
  readonly startRun: (flow: FlowBase, declBlock: object) => void;
  readonly continueRun: (flow: ParsedObject | undefined, block: object) => void;
  readonly previewUndo?: (() => void)[];
}

function placeFlowContent(params: PlaceBlockContentParams): void {
  const { flow } = params;
  if (flow instanceof Knot) {
    placeKnot(flow, params);
  } else if (flow instanceof Stitch) {
    placeStitch(flow, params);
  } else if (flow instanceof ExternalDeclaration) {
    saveParent(flow, params.previewUndo);
    const weave = new Weave([flow]);
    params.topLevelWeaveObjs.push(weave);
    params.topLevelContent.push(weave);
    params.placedBy.set(flow, params.compiledBlock);
  } else if (flow instanceof Weave) {
    placeWeave(flow, params);
  }
}

function placeKnot(flow: Knot, params: PlaceBlockContentParams): void {
  if (flow._weave) {
    saveWeaveParents(flow._weave.content, params.previewUndo);
  }
  const rootWeave = flow._weave ? assemblyWeave(flow._weave) : new Weave([]);
  rootWeave.debugMetadata = flow.debugMetadata;
  const knot = new Knot(flow.identifier!, [], flow.args ?? [], flow.isFunction);
  knot._bodyClosed = flow._bodyClosed;
  knot._loweredFrom = flow;
  knot.debugMetadata = flow.debugMetadata;
  knot._weave = rootWeave;
  knot.AddContent(rootWeave);
  for (const [subName, subFlow] of flow._subFlowsByName) {
    saveParent(subFlow, params.previewUndo);
    knot._subFlowsByName.set(subName, subFlow);
    knot.AddContent(subFlow);
  }
  params.topLevelFlowBaseObjs.push(knot);
  params.topLevelContent.push(knot);
  params.startRun(knot, params.compiledBlock);
  params.placedBy.set(knot, params.compiledBlock);
}

function placeStitch(flow: Stitch, params: PlaceBlockContentParams): void {
  const rootWeave = new Weave([]);
  const stitch = new Stitch(flow.identifier!, [], flow.args ?? [], flow.isFunction);
  stitch._bodyClosed = flow._bodyClosed;
  stitch._loweredFrom = flow;
  stitch.debugMetadata = flow.debugMetadata;
  stitch._weave = rootWeave;
  stitch.AddContent(rootWeave);
  rootWeave.debugMetadata = flow.debugMetadata;
  params.placedBy.set(stitch, params.compiledBlock);
  const last = lastStoryEntry(params.topLevelContent);
  if (last instanceof Knot) {
    if (stitch.identifier?.name) {
      last.subFlowsByName.set(stitch.identifier.name, stitch);
    }
    last.AddContent(stitch);
    params.continueRun(last, params.compiledBlock);
  } else {
    params.topLevelFlowBaseObjs.push(stitch);
    params.topLevelContent.push(stitch);
    params.startRun(stitch, params.compiledBlock);
  }
}

function placeWeave(flow: Weave, params: PlaceBlockContentParams): void {
  if (flow.ownDebugMetadata) {
    for (const child of flow.content) {
      if (
        !child.ownDebugMetadata &&
        (child instanceof Text || child instanceof Tag)
      ) {
        if (params.previewUndo) {
          params.previewUndo.push(() => {
            child.debugMetadata = null;
          });
        }
        child.debugMetadata = flow.ownDebugMetadata;
      }
    }
  }
  const firstStatement = flow.content[0];
  const isWeavePoint =
    firstStatement instanceof Choice || firstStatement instanceof Gather;
  if (params.uuid && isWeavePoint) {
    if (params.previewUndo) {
      const prevUuid = firstStatement.uuid;
      params.previewUndo.push(() => {
        firstStatement.uuid = prevUuid;
      });
    }
    firstStatement.uuid = params.uuid;
  }
  saveWeaveParents(flow.content, params.previewUndo);
  const flowContent = placedContent(flow, params.uuid);
  for (const placed of flowContent) {
    params.placedBy.set(placed, params.compiledBlock);
  }
  const scene = lastStoryEntry(params.topLevelContent);
  const openWeave = params.hoisted
    ? undefined
    : scene instanceof Knot && scene._weave && params.resumesScene(params.recFrom)
      ? closestWeave([scene._weave])
      : closestWeave(params.topLevelContent);
  if (openWeave) {
    addToWeave(openWeave, flowContent);
    params.continueRun(lastStoryEntry(params.topLevelContent), params.compiledBlock);
  } else {
    const weave = new Weave(flowContent);
    params.topLevelWeaveObjs.push(weave);
    if (!params.hoisted) {
      params.topLevelContent.push(weave);
    }
  }
}

function publishSparkleBlock(params: {
  sparkle: NonNullable<CompiledBlock["sparkle"]>;
  sparkleCollides: boolean;
  lineNumberOffset: number;
  recFrom: number;
  commit: boolean;
  sparkleSpanOffset: WeakMap<object, { line: number; from: number }>;
  program: SparkProgram;
}): void {
  const {
    sparkle,
    sparkleCollides,
    lineNumberOffset,
    recFrom,
    commit,
    sparkleSpanOffset,
    program,
  } = params;
  const stamped = sparkleSpanOffset.get(sparkle) ?? { line: 0, from: 0 };
  const deltaLines = lineNumberOffset - stamped.line;
  const deltaFrom = recFrom - stamped.from;
  let publishedSparkle = sparkle;
  if (deltaLines !== 0 || deltaFrom !== 0) {
    if (commit) {
      rebaseSparkleSpans(sparkle, deltaLines, deltaFrom);
      sparkleSpanOffset.set(sparkle, { line: lineNumberOffset, from: recFrom });
    } else {
      publishedSparkle = rebasedSparkleSpans(sparkle, deltaLines, deltaFrom);
    }
  }
  for (const kind of ["layouts", "screens", "components"] as const) {
    const trees = publishedSparkle[kind];
    if (trees && !sparkleCollides) {
      program.sparkle ??= {};
      program.sparkle[kind] ??= {};
      Object.defineProperties(
        program.sparkle[kind]!,
        Object.getOwnPropertyDescriptors(trees),
      );
    }
  }
}

function autoTerminateFlow(flow: FlowBase): void {
  if (!flow.isFunction) {
    const rootWeave = flow._weave;
    if (rootWeave) {
      const last = rootWeave.content[rootWeave.content.length - 1];
      const alreadyTerminates =
        last instanceof Divert ||
        last instanceof TunnelOnwards ||
        last instanceof ParsedReturnType;
      if (!alreadyTerminates) {
        const doneDivert = new Divert([Identifier.Done()]);
        doneDivert.debugMetadata = flow.debugMetadata;
        rootWeave.AddContent(doneDivert);
      }
    }
  }
  for (const sub of flow.subFlowsByName.values()) {
    autoTerminateFlow(sub);
  }
}

function firstLineSource(
  document: SparkdownDocument,
  uri: string,
  fileName: string | null,
  from: number,
): SourceMetadata {
  const { start, end } = firstLineRange(document, from);
  return {
    fileName,
    filePath: uri,
    startLineNumber: start.line + 1,
    endLineNumber: end.line + 1,
    startCharacterNumber: start.character + 1,
    endCharacterNumber: end.character + 1,
  };
}

function reportStatementDiagnostics(
  uri: string,
  document: SparkdownDocument | undefined,
  rec: ChunkRecord,
  isRefused: boolean,
  reportedByFastTier: boolean,
  program: SparkProgram,
): void {
  if (!document || (!isRefused && !rec.block.diagnostics)) return;
  const found = statementDiagnostics(uri, document, rec.from, rec.block, isRefused);
  const reported = reportedByFastTier ? found.filter(isDecidedByProject) : found;
  if (reported.length > 0) {
    ((program.diagnostics ??= {})[uri] ??= []).push(...reported);
  }
}

export interface ChunkPassContext {
  readonly uri: string;
  readonly fileName: string | null;
  readonly preludeUri: string;
  readonly uriPathsAsWritten: boolean | undefined;
  readonly document: SparkdownDocument | undefined;
  readonly documents: Pick<SparkdownDocumentRegistry, "get" | "has" | "tree" | "add">;
  readonly allFiles: () => Iterable<File>;
  readonly projectLuauFilesOf: (uri: string) => string[];
  readonly fileHandler: IFileHandler;
  readonly state: SparkdownCompilerState;
  readonly program: SparkProgram;
  readonly commit: boolean;
  readonly injectingPrelude: boolean;
  readonly flowReuseDisabled: boolean;
  readonly onDiagnostic: StoryDiagnosticCallback;
  readonly previewUndo?: (() => void)[];
  readonly restampParams: RestampParams;
  readonly chunkRecords: readonly ChunkRecord[];
  readonly topLevel: ReadonlyMap<number, boolean> | undefined;
  readonly refused: (rec: ChunkRecord) => boolean;
  readonly sceneResumes: ReadonlySet<number>;
  readonly reportedByFastTier: boolean;
  readonly prevCompilationIds: ReadonlySet<object> | undefined;
  readonly compilationIds: Set<object>;
  readonly defineScopeBlocks: object[];
  readonly chunkStoreChanges: Map<string, Array<[number, number]>>;
  readonly statementRecords: Map<object, StatementRecord>;
  readonly memoBlocks: Set<CompiledBlock>;
  readonly memoCandidates: Map<ParsedObject, MemoCandidate>;
  readonly nextFlowRuns: Map<object, FlowRun>;
  readonly contextContributions: Record<string, any>[];
  readonly reuseSkipBlocks: Set<object>;
  readonly runsByFlow: Map<ParsedObject, FlowRun>;
  readonly blockWalk: ReturnType<PassWorkCounter["pass"]>;
  readonly flowRunsWork: ReturnType<PassWorkCounter["pass"]>;
  readonly topLevelIncludedFileObjs: IncludedFile[];
  readonly topLevelFlowBaseObjs: FlowBase[];
  readonly bindingEvaluators: Map<string, FlowBase>;
  readonly supersededEvaluators: Set<FlowBase>;
  readonly topLevelWeaveObjs: ParsedObject[];
  readonly topLevelContent: (FlowBase | Weave)[];
  readonly placedBy: WeakMap<ParsedObject, object>;
  readonly sparkleSpanOffset: WeakMap<object, { line: number; from: number }>;
  readonly flowRuns: FlowRunCache;
  readonly memos: StatementMemoCoordinator;
  readonly hasChunkBlock: (block: object) => boolean;
  readonly isUnchangedChunkBlock: (block: object) => boolean;
  readonly invalidateResolver: () => void;
  readonly parseVirtualDocument: (virtualUri: string) => Story;
}

const statementRecordsOf = (ctx: ChunkPassContext): Map<object, StatementRecord> =>
  ctx.uri === ctx.preludeUri ? ctx.memos.preludeStatementRecords : ctx.statementRecords;

function carryPlacedRecord(ctx: ChunkPassContext, { block, from, to }: ChunkRecord): boolean {
  if (
    !ctx.reuseSkipBlocks.has(block) ||
    block.hoistedKnots ||
    block.sparkle ||
    block.context ||
    block.defaultDefinitions ||
    block.diagnostics ||
    !ctx.isUnchangedChunkBlock(block)
  ) {
    return false;
  }
  const record = ctx.memos.unmovedRecord(block, from, to, ctx.document?.lineAt(from) ?? 0, ctx.previewUndo);
  if (!record) {
    return false;
  }
  ctx.compilationIds.add(block);
  ctx.defineScopeBlocks.push(block);
  statementRecordsOf(ctx).set(block, record);
  if (block.memoized?.length) {
    ctx.memoBlocks.add(block);
  }
  return true;
}

function recordBlockMetadata(
  ctx: ChunkPassContext,
  compiledBlock: object,
  rec: ChunkRecord,
  lineNumberOffset: number,
): void {
  ctx.compilationIds.add(compiledBlock);
  if (!ctx.injectingPrelude) {
    ctx.defineScopeBlocks.push(compiledBlock);
  }
  if (!ctx.isUnchangedChunkBlock(compiledBlock)) {
    const chunkStart = lineNumberOffset;
    const chunkEnd = ctx.document?.lineAt(rec.to) ?? chunkStart;
    let ranges = ctx.chunkStoreChanges.get(ctx.uri);
    if (!ranges) {
      ranges = [];
      ctx.chunkStoreChanges.set(ctx.uri, ranges);
    }
    ranges.push([chunkStart, chunkEnd]);
  }
  const record = ctx.memos.statementRecord({
    block: rec.block as CompiledBlock,
    from: rec.from,
    to: rec.to,
    line: lineNumberOffset,
    uri: ctx.uri,
    documents: ctx.documents,
    previewUndo: ctx.previewUndo,
  });
  statementRecordsOf(ctx).set(compiledBlock, record);
  ctx.memos.noteMemos(
    rec.block as CompiledBlock,
    record,
    ctx.prevCompilationIds,
    ctx.memoBlocks,
    ctx.memoCandidates,
  );
}

function resolveChunkRuns(
  ctx: ChunkPassContext,
  rec: ChunkRecord,
  compiledBlock: object,
  lineNumberOffset: number,
): ParsedObject[] | undefined {
  let content = rec.block.content;
  const runHost = {
    uriPathsAsWritten: ctx.uriPathsAsWritten,
    documents: ctx.documents,
    allFiles: ctx.allFiles,
    projectLuauFilesOf: ctx.projectLuauFilesOf,
  };
  const resolveWrapper = (operand: NonNullable<CompiledBlock["run"]>) =>
    resolveRunWrapper({
      run: operand,
      lineNumberOffset,
      uri: ctx.uri,
      fileName: ctx.fileName,
      state: ctx.state,
      program: ctx.program,
      fileHandler: ctx.fileHandler,
      host: runHost,
      onDiagnostic: ctx.onDiagnostic,
      topLevelIncludedFileObjs: ctx.topLevelIncludedFileObjs,
      parseVirtualDocument: ctx.parseVirtualDocument,
    });
  if (rec.block.run) {
    const wrapperName = resolveWrapper(rec.block.run);
    if (wrapperName) {
      const call = new FunctionCall(new Identifier(wrapperName), []);
      call.shouldPopReturnedValue = true;
      const line = new DebugMetadata();
      line.startLineNumber = rec.block.run.line.startLineNumber;
      line.endLineNumber = rec.block.run.line.endLineNumber;
      line.startCharacterNumber = rec.block.run.line.startCharacterNumber;
      line.endCharacterNumber = rec.block.run.line.endCharacterNumber;
      call.debugMetadata = line;
      content = [new Weave([call])];
    }
  }
  let retargeted = false;
  for (const call of ctx.flowRuns.scanChunk(rec.block).runCalls) {
    if (call.target(resolveWrapper(call.operand) ?? null)) {
      retargeted = true;
    }
  }
  if (retargeted && ctx.hasChunkBlock(compiledBlock)) {
    ctx.invalidateResolver();
  }
  return content;
}

function placeChunkContent(
  ctx: ChunkPassContext,
  rec: ChunkRecord,
  chunkIdx: number,
  content: ParsedObject[],
  compiledBlock: object,
  lineNumberOffset: number,
): void {
  if (!ctx.reuseSkipBlocks.has(compiledBlock)) {
    const first = content[0];
    const declaresTopLevelFlow =
      first instanceof Knot ||
      (first instanceof Stitch &&
        !(lastStoryEntry(ctx.topLevelContent) instanceof Knot));
    if (declaresTopLevelFlow) {
      const reusedFlow = ctx.flowRuns.tryReuseFlowRun({
        declBlock: compiledBlock,
        startIdx: chunkIdx,
        chunkRecords: ctx.chunkRecords,
        flowReuseDisabled: ctx.flowReuseDisabled,
        refused: ctx.refused,
        reuseSkipBlocks: ctx.reuseSkipBlocks,
        nextFlowRuns: ctx.nextFlowRuns,
        flowRunsWork: ctx.flowRunsWork,
      });
      if (reusedFlow) {
        saveParent(reusedFlow, ctx.previewUndo);
        ctx.topLevelFlowBaseObjs.push(reusedFlow);
        ctx.topLevelContent.push(reusedFlow as Knot | Stitch);
      }
    }
  }
  if (ctx.reuseSkipBlocks.has(compiledBlock)) {
    if (ctx.flowRuns.stampOffsetOf(compiledBlock) !== lineNumberOffset) {
      restampContent(content, lineNumberOffset, ctx.restampParams);
    }
    ctx.flowRuns.noteStampOffset(compiledBlock, lineNumberOffset, ctx.commit);
    return;
  }
  if (
    content !== rec.block.content ||
    ctx.flowRuns.stampOffsetOf(compiledBlock) !== lineNumberOffset
  ) {
    restampContent(content, lineNumberOffset, ctx.restampParams);
  }
  ctx.flowRuns.noteStampOffset(compiledBlock, lineNumberOffset, ctx.commit);
  const flow = content[0];
  if (!flow) return;
  placeFlowContent({
    flow,
    compiledBlock,
    recFrom: rec.from,
    uuid: rec.block.uuid,
    hoisted: ctx.topLevel?.get(rec.from) === true,
    resumesScene: (from) => ctx.sceneResumes.has(from),
    topLevelFlowBaseObjs: ctx.topLevelFlowBaseObjs,
    topLevelWeaveObjs: ctx.topLevelWeaveObjs,
    topLevelContent: ctx.topLevelContent,
    placedBy: ctx.placedBy,
    startRun: (startedFlow, declBlock) => {
      const run: FlowRun = { flow: startedFlow, contentChunks: [declBlock] };
      ctx.runsByFlow.set(startedFlow, run);
      ctx.nextFlowRuns.set(declBlock, run);
      evaluatedIn(ctx.flowRunsWork, ctx.uri);
    },
    continueRun: (targetFlow, block) => {
      if (targetFlow) {
        ctx.runsByFlow.get(targetFlow)?.contentChunks.push(block);
      }
    },
    previewUndo: ctx.previewUndo,
  });
}

export function processChunkRecord(
  ctx: ChunkPassContext,
  rec: ChunkRecord,
  chunkIdx: number,
): void {
  if (carryPlacedRecord(ctx, rec)) {
    ctx.blockWalk.reused += 1;
    return;
  }
  evaluatedIn(ctx.blockWalk, ctx.uri);
  const { context, sparkle, defaultDefinitions, hoistedKnots } = rec.block;
  const lineNumberOffset = ctx.document?.lineAt(rec.from) ?? 0;
  if (ctx.refused(rec)) {
    reportStatementDiagnostics(
      ctx.uri,
      ctx.document,
      rec,
      true,
      ctx.reportedByFastTier,
      ctx.program,
    );
    return;
  }
  const sparkleCollides =
    !!sparkle &&
    !ctx.injectingPrelude &&
    recordSparkleDeclarations({
      sparkle,
      uri: ctx.uri,
      rootUri: ctx.program.uri,
      uriPathsAsWritten: ctx.uriPathsAsWritten,
      state: ctx.state,
      source: firstLineSource(ctx.document!, ctx.uri, ctx.fileName, rec.from),
      onDiagnostic: ctx.onDiagnostic,
    });
  const compiledBlock = rec.block as object;
  recordBlockMetadata(ctx, compiledBlock, rec, lineNumberOffset);
  if (hoistedKnots) {
    restampContent(hoistedKnots, lineNumberOffset, ctx.restampParams);
    placeHoistedKnots({
      hoistedKnots,
      compiledBlock,
      sparkleCollides,
      bindingEvaluators: ctx.bindingEvaluators,
      supersededEvaluators: ctx.supersededEvaluators,
      topLevelFlowBaseObjs: ctx.topLevelFlowBaseObjs,
      placedBy: ctx.placedBy,
      previewUndo: ctx.previewUndo,
    });
  }
  const content = resolveChunkRuns(ctx, rec, compiledBlock, lineNumberOffset);
  reportStatementDiagnostics(
    ctx.uri,
    ctx.document,
    rec,
    false,
    ctx.reportedByFastTier,
    ctx.program,
  );
  if (content) {
    placeChunkContent(ctx, rec, chunkIdx, content, compiledBlock, lineNumberOffset);
  }
  if (context && !ctx.injectingPrelude && !sparkleCollides) {
    ctx.contextContributions.push(context);
  }
  if (sparkle && !ctx.injectingPrelude) {
    publishSparkleBlock({
      sparkle,
      sparkleCollides,
      lineNumberOffset,
      recFrom: rec.from,
      commit: ctx.commit,
      sparkleSpanOffset: ctx.sparkleSpanOffset,
      program: ctx.program,
    });
  }
  if (defaultDefinitions && !ctx.injectingPrelude) {
    for (const [type, struct] of Object.entries(defaultDefinitions)) {
      ctx.state.defaultDefinitions ??= {};
      ctx.state.defaultDefinitions[type] ??= struct;
    }
  }
}

export function assembleWalkedStory(
  ctx: ChunkPassContext,
  projectFileObjs: readonly IncludedFile[],
  isInclude: boolean,
): Story {
  const topLevelFlows =
    ctx.supersededEvaluators.size > 0
      ? ctx.topLevelFlowBaseObjs.filter((flow) => !ctx.supersededEvaluators.has(flow))
      : ctx.topLevelFlowBaseObjs;
  for (const flow of topLevelFlows) autoTerminateFlow(flow);
  return new Story(
    [
      ...ctx.topLevelIncludedFileObjs,
      ...ctx.topLevelWeaveObjs.flatMap((w) => w.content),
      ...projectFileObjs,
      ...topLevelFlows,
    ],
    isInclude,
  );
}
