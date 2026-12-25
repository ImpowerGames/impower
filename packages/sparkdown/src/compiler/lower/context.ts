import { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { BodyLocals } from "../typecheck/bridge/readLuauAst";
import type { InkDiagnostic } from "../types/diagnosticTypes";
import type { UnreadLines } from "../syntax/unreadLines";
import type { DeclarationKind, FileDeclarations } from "./luau/fileDeclarations";
import type { FunctionBinding } from "./luau/functionBindings";
import type { StatementMemoSession } from "./memo/StatementMemoSession";
import type { StatementShape } from "./memo/statementShape";
import type { SparkleJoins } from "./sparkle/sparkleContinuations";
import type { CompilationConfig } from "./types";

export interface LoweringRead {
  kind: "routing" | "unreachable" | "bodyLocal" | "bodyDeclaration" | "bindingPaths" | "declarationPosition" | DeclarationKind;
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
  sparkleInScreen?: boolean;
  sparkleTemplateOwner?: string;
  config?: CompilationConfig;
  hoistedKnots?: ParsedObject[];
  sparkleLoopVars?: string[];
  localConsts?: boolean;
  functionBindingsStack?: FunctionBinding[][];
  sparkleJoins?: SparkleJoins;
  stampExpressionSpans?: boolean;
  placesValues?: boolean;
  functionScopeStack?: ParsedObject[][];
  diagnostics?: InkDiagnostic[];
  loopStack?: {
    continueLabel: string;
    breakLabel: string;
    scopeDepth?: number;
  }[];
  scopeDepth?: number;
  blockDepth?: number;
  globalCallableNames?: Pick<ReadonlySet<string>, "has">;
  bodyLocals?: Pick<BodyLocals, "answer" | "bindingPaths" | "declared">;
  fileDeclarations?: Pick<FileDeclarations, "find">;
  defineTypeNames?: Pick<ReadonlySet<string>, "has">;
  builtinTypeNames?: Pick<ReadonlySet<string>, "has">;
  layoutElementNames?: Pick<ReadonlySet<string>, "has">;
  textFallback?: () => string;
  declaredLocalsStack?: Set<string>[];
  siblingSubFlowNamesStack?: Map<string, SiblingSubFlowInfo>[];
  statementStack?: StatementShape[];
  statementMemo?: StatementMemoSession;
}

export interface SiblingSubFlowInfo {
  rebound: true;
  closuresOnly?: true;
}

export function createLowerContextFromSource(
  source: string,
  config?: CompilationConfig,
): LowerContext {
  let starts: number[] | undefined;
  const lineStarts = (): number[] => {
    if (!starts) {
      starts = [0];
      for (let i = 0; i < source.length; i++) {
        if (source.charCodeAt(i) === 10) {
          starts.push(i + 1);
        }
      }
    }
    return starts;
  };
  const lineFor = (pos: number): number => {
    const lines = lineStarts();
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (lines[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    read: (from, to) => source.slice(from, to),
    documentText: () => source,
    luauCache: new LuauDocumentCache(),
    lineNumber: (pos) => lineFor(pos),
    characterNumber: (pos) => pos - lineStarts()[lineFor(pos)]!,
    config,
  };
}
