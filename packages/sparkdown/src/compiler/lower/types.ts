import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { DefinitionAmendment, DefinitionLayerByName, DefinitionTarget, WrittenValues } from "../types/definitionTypes";
import type { SourceMetadata } from "../types/Error";
import type { InkDiagnostic } from "../types/diagnosticTypes";
import type { SparkleTrees } from "../types/sparkleTypes";
import type { LoweringRead } from "./context";
import type { StatementMemoHost } from "./memo/memoTypes";
import type { StatementShape } from "./memo/statementShape";

export type { InkDiagnostic };

export interface RunOperand {
  path: string;
  written: string;
  quote: string;
  source: SourceMetadata;
  line: SourceMetadata;
}

export interface AmendmentBlock {
  record: DefinitionAmendment;
  layers?: DefinitionLayerByName;
  sparkle?: SparkleTrees;
}

export interface CompiledBlock {
  diagnostics?: InkDiagnostic[];
  content?: ParsedObject[];
  onlyDeclares?: boolean;
  run?: RunOperand;
  definition?: DefinitionTarget;
  context?: {
    [type: string]: { [name: string]: any };
  };
  definitionLayers?: DefinitionLayerByName;
  sparkle?: SparkleTrees;
  amendment?: AmendmentBlock;
  writtenValues?: WrittenValues;
  defaultDefinitions?: { [type: string]: any };
  uuid?: string;
  hoistedKnots?: ParsedObject[];
  globalCallableReads?: Map<string, boolean>;
  defineTypeReads?: Map<string, boolean>;
  layoutElementReads?: Map<string, boolean>;
  textFallbackRead?: string;
  node?: string;
  reads?: RecordedRead[];
  statement?: StatementShape;
  memoized?: ParsedObject[];
}

export interface RecordedRead {
  kind: LoweringRead["kind"];
  value: string;
  node: string;
  at: number;
}

export interface CompilationConfig {
  definitions?: {
    builtins?: {
      [type: string]: {
        [name: string]: any;
      };
    };
  };
  recordLoweringReads?: boolean;
  statementMemo?: StatementMemoHost;
  builtinTypeNames?: Pick<ReadonlySet<string>, "has">;
  layoutElementNames?: Pick<ReadonlySet<string>, "has">;
  layoutElementNamesFor?: (uri: string) => Pick<ReadonlySet<string>, "has"> | undefined;
  textFallback?: string;
  textFallbackFor?: (uri: string) => string | undefined;
  builtinDefault?: (type: string) => unknown;
}
