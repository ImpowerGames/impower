import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { AnalysisLoad } from "../analysis-backend/worker-loader";
import type { AnalysisStats } from "../compiler/typecheck/bridge/SparkdownAnalysis";
import type { SparkDiagnostic } from "../compiler/types/diagnosticTypes";
import type { TypeAtParams, TypeAtResult } from "./typeQueries";

export interface ReadAnalysisArtifactParams {
  name: string;
}

export interface ReadAnalysisArtifactResult {
  bytes: Uint8Array<ArrayBuffer>;
}

export const ReadAnalysisArtifactMessage = new MessageProtocolRequestType<
  "compiler/readAnalysisArtifact",
  ReadAnalysisArtifactParams,
  ReadAnalysisArtifactResult
>("compiler/readAnalysisArtifact");

export interface CheckedTypesParams {
  program: string;
  typeCheck: number;
  status: "checked" | "unavailable";
  message?: string;
  diagnostics: Record<string, SparkDiagnostic[]>;
  stats?: AnalysisStats;
  load?: AnalysisLoad;
}

export const CheckedTypesMessage = new MessageProtocolNotificationType<
  "compiler/didCheckTypes",
  CheckedTypesParams
>("compiler/didCheckTypes");

export const TypeAtMessage = new MessageProtocolRequestType<
  "compiler/typeAt",
  TypeAtParams,
  TypeAtResult
>("compiler/typeAt");
