import type { DocumentLocation } from "@impower/spark-engine/src/game/core/types/DocumentLocation";
import type { DefinitionLookupResult, DefinitionPoint, DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import type { DefinitionEdit } from "@impower/sparkdown/src/compiler/classes/messages/EditDefinitionMessage";
import type { DefinitionEditResult } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import type { DefinitionPreparation, DefinitionSettleEdit, DefinitionSettlement } from "../../inspector/resolveDefinitionAt";
import type { WorkerGameLink } from "./WorkerGameLink";

export interface PreviewPoint {
  file: string;
  line: number;
}

export interface WorkerHang {
  busyMs: number;
  location: DocumentLocation | null;
  previewWithheld: boolean;
}

export interface WorkerDisplayWorkspace {
  gameLink: WorkerGameLink;
  inspectDefinition(type: string, point: DefinitionPoint): Promise<DefinitionLookupResult>;
  editDefinition(type: string, edit: DefinitionEdit): Promise<DefinitionEditResult>;
  settleDefinition<T extends DefinitionTarget, R>(
    type: string,
    edit: DefinitionSettleEdit,
    preparation: DefinitionPreparation<T, R>,
  ): Promise<DefinitionSettlement<T, R>>;
  sourceVersion(uri: string): number | undefined;
  sourceGeneration(uri: string): number;
  programHeld(program: string): Promise<void>;
  addWorkerHangListener(listener: (hang: WorkerHang) => void): () => void;
  addSelectionListener(listener: (selecting: boolean) => void): () => void;
  isSetAside(point: PreviewPoint): boolean;
}
