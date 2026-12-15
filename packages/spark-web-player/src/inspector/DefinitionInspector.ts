import type { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type {
  ApplyDefinitionEditParams,
  AuditionDefinitionParams,
  DefinitionAuditionOutcome,
  DefinitionFieldPoint,
  DefinitionPreviewPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { DefinitionEdit } from "@impower/sparkdown/src/compiler/classes/messages/EditDefinitionMessage";
import type { DefinitionLookupResult, DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import type { DefinitionEditResult } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { ComponentType } from "preact";
import type { DefinitionAdmit, DefinitionSelectionResult } from "./DefinitionPreviewController";
import type { DefinitionPreparation, DefinitionSettleEdit, DefinitionSettlement } from "./resolveDefinitionAt";

export interface DefinitionInspector {
  readonly showing: boolean;
  readonly selection: DefinitionPreviewPoint | undefined;
  readonly explicitSelections: DefinitionPreviewPoint[];
  select(
    point: DefinitionPreviewPoint | undefined,
    explicit?: boolean,
    admit?: DefinitionAdmit,
  ): Promise<DefinitionSelectionResult>;
  readonly commands: readonly unknown[];
  retireCommandsBefore(sequence: number): void;
  supersede(): void;
  release(): void;
  refocus(othersPending: boolean): void;
  compiled(scripts: Readonly<Record<string, number>>, sources?: Readonly<Record<string, number>>): Promise<void>;
  invalidate(uri?: string, changes?: readonly SparkdownDocumentContentChangeEvent[], version?: number): boolean;
  move(point: DefinitionPreviewPoint, edited?: boolean): void;
  remove(uri: string): void;
  clear(): void;
  blur(): void;
  focus(): void;
  setAudio(enabled: boolean): void;
  draftField(params: Omit<DefinitionFieldPoint, "type"> & { value: number | null }): void;
  auditionField(params: Omit<AuditionDefinitionParams, "type">): Promise<DefinitionAuditionOutcome>;
}

export interface DefinitionInspectorContext {
  readonly type: string;
  lookup<T extends DefinitionTarget>(point: DefinitionPreviewPoint): Promise<DefinitionLookupResult<T>>;
  sourceVersion(uri: string): number | undefined;
  sourceGeneration(uri: string): number | undefined;
  eligible(): boolean;
  resume(point: DefinitionPreviewPoint, explicit: boolean): void;
  change(state: unknown): void;
  edit(params: DefinitionEdit): Promise<DefinitionEditResult>;
  apply(params: ApplyDefinitionEditParams): Promise<{ applied: boolean; version?: number }>;
  settle<T extends DefinitionTarget, R>(
    edit: DefinitionSettleEdit,
    preparation: DefinitionPreparation<T, R>,
  ): Promise<DefinitionSettlement<T, R>>;
  request<M extends string, P, R>(type: MessageProtocolRequestType<M, P, R>, params: P): Promise<R | undefined>;
  audioContext(): Promise<AudioContext | undefined>;
  sampleRate(): number | undefined;
}

export interface DefinitionPanelProps<S, I extends DefinitionInspector> {
  state: S;
  inspector: I;
  onBack(): void;
}

export interface DefinitionInspectorRegistration<S = unknown, I extends DefinitionInspector = DefinitionInspector> {
  readonly type: string;
  create(context: DefinitionInspectorContext): I;
  readonly Panel: ComponentType<DefinitionPanelProps<S, I>>;
}
