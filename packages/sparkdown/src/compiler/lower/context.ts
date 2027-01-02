import { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { BodyLocals } from "../typecheck/bridge/readLuauAst";
import type { InkDiagnostic } from "../types/diagnosticTypes";
import type { UnreadLines } from "../syntax/unreadLines";
import type { DeclarationKind, FileDeclarations } from "./luau/fileDeclarations";
import type { FunctionBinding } from "./luau/functionBindings";
import type { StatementMemoSession } from "./memo/StatementMemoSession";
import type { StatementShape } from "./memo/statementShape";
import type { SlotOwner } from "./sparkle/slotList";
import type { SparkleJoins } from "./sparkle/sparkleContinuations";
import type { CompilationConfig } from "./types";

export interface LoweringRead {
  kind: "routing" | "unreachable" | "bodyLocal" | "bodyDeclaration" | "bindingPaths" | "localPlace" | "declaredPlace" | "declarationPosition" | DeclarationKind;
  value: string;
  node: string;
  from: number;
}

export interface LowerContext {
  recordRead?: (read: LoweringRead) => void;
  unreadLines?: UnreadLines;
  read: (from: number, to: number) => string;
  documentText?: () => string;
  luauCache?: LuauDocumentCache;
  lineNumber: (pos: number) => number;
  characterNumber: (pos: number) => number;
  filePath?: string;
  chunkFrom?: number;
  sparkleOwner?: string;
  sparkleSlots?: SlotOwner;
  sparkleTemplateOwner?: string;
  config?: CompilationConfig;
  hoistedKnots?: ParsedObject[];
  sparkleLoopVars?: string[];
  localConsts?: boolean;
  functionBindingsStack?: FunctionBinding[][];
  sparkleJoins?: SparkleJoins;
  stampExpressionSpans?: boolean;
  placesValues?: boolean;
  outsideStatements?: boolean;
  functionScopeStack?: ParsedObject[][];
  diagnostics?: InkDiagnostic[];
  loopStack?: {
    continueLabel: string;
    breakLabel: string;
    scopeDepth?: number;
    refusesExits?: boolean;
  }[];
  scopeDepth?: number;
  blockDepth?: number;
  globalCallableNames?: Pick<ReadonlySet<string>, "has">;
  bodyLocals?: Pick<BodyLocals, "answer" | "bindingPaths" | "declared" | "place" | "declaredPlace">;
  fileDeclarations?: Pick<FileDeclarations, "find">;
  defineTypeNames?: Pick<ReadonlySet<string>, "has">;
  builtinTypeNames?: Pick<ReadonlySet<string>, "has">;
  layoutElementNames?: Pick<ReadonlySet<string>, "has">;
  textFallback?: () => string;
  declaredLocalsStack?: Set<string>[];
  siblingSubFlowNamesStack?: Map<string, SiblingSubFlowInfo>[];
  statementStack?: StatementShape[];
  statementMemo?: StatementMemoSession;
  chooseDepth?: number;
  inChoosePreamble?: boolean;
  inInlineOption?: boolean;
  refusedReturnDepth?: number;
  refusedTargets?: ReadonlySet<number>;
}

export interface SiblingSubFlowInfo {
  rebound: true;
  closuresOnly?: true;
}

export function createLowerContextFromSource(
  source: string,
  config?: CompilationConfig,
): LowerContext {
  const luauCache = new LuauDocumentCache();
  let index: ReturnType<LuauDocumentCache["lineIndex"]> | undefined;
  const lines = () => (index ??= luauCache.lineIndex(source));
  return {
    read: (from, to) => source.slice(from, to),
    documentText: () => source,
    luauCache,
    lineNumber: (pos) => lines().lineAt(pos),
    characterNumber: (pos) => lines().position(pos).column,
    config,
  };
}
