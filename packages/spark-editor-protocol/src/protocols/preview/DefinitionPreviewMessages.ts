import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";
import { MessageProtocolRequestType } from "../MessageProtocolRequestType";
import type { TextDocumentContentChangeEvent, TextEdit } from "../../types";

export interface DefinitionPreviewPoint {
  uri: string;
  line: number;
  character?: number;
  sourceVersion?: number;
}

export interface TypedDefinitionPoint extends DefinitionPreviewPoint {
  type: string;
}

export function advanceUnboundDefinitionPoint<P extends DefinitionPreviewPoint>(
  point: P,
  version: number,
  changes: readonly TextDocumentContentChangeEvent[],
): P | undefined {
  if (point.sourceVersion != null && version <= point.sourceVersion) return point;
  if (!changes.length ||
      changes.some(change => !("range" in change) || change.range.start.line <= point.line)) return;
  return point.sourceVersion == null ? point : { ...point, sourceVersion: version };
}

export class DefinitionSourceGenerations {
  private readonly generations = new Map<string, number>();

  of(uri: string) {
    return this.generations.get(uri) ?? 0;
  }

  replace(...uris: readonly string[]) {
    for (const uri of uris) this.generations.set(uri, this.of(uri) + 1);
  }
}

export interface QueuedDefinitionPoint<P extends DefinitionPreviewPoint = DefinitionPreviewPoint> {
  readonly point: P;
  readonly generation: number;
}

export function queueDefinitionPoint<P extends DefinitionPreviewPoint>(
  queue: readonly QueuedDefinitionPoint<P>[],
  point: P,
  generations: DefinitionSourceGenerations,
): QueuedDefinitionPoint<P>[] {
  return [...queue, { point, generation: generations.of(point.uri) }];
}

export function advanceQueuedDefinitionPoints<P extends DefinitionPreviewPoint>(
  queue: readonly QueuedDefinitionPoint<P>[],
  textDocument: { uri: string; version: number },
  changes: readonly TextDocumentContentChangeEvent[],
): QueuedDefinitionPoint<P>[] {
  return queue.flatMap((queued) => {
    if (queued.point.uri !== textDocument.uri) return [queued];
    const next = advanceUnboundDefinitionPoint(queued.point, textDocument.version, changes);
    if (!next) return [];
    return next === queued.point ? [queued] : [{ point: next, generation: queued.generation }];
  });
}

export function currentQueuedDefinitionPoints<P extends DefinitionPreviewPoint>(
  queue: readonly QueuedDefinitionPoint<P>[],
  generations: DefinitionSourceGenerations,
): P[] {
  return queue.filter(({ point, generation }) => generation === generations.of(point.uri)).map(({ point }) => point);
}

export const ConfigureDefinitionPreview = new MessageProtocolNotificationType<
  "preview/configureInspector",
  { visible: boolean; followsCursor: boolean; playInspectorAudio: boolean; caret?: DefinitionPreviewPoint }
>("preview/configureInspector");

export const EditDefinitionInPreview = new MessageProtocolNotificationType<
  "preview/editDefinition",
  TypedDefinitionPoint
>("preview/editDefinition");

export interface DefinitionFieldPoint {
  type: string;
  uri: string;
  line: number;
  path: string;
}

export const DraftDefinitionField = new MessageProtocolNotificationType<
  "preview/draftDefinitionField",
  DefinitionFieldPoint & { value: number | null }
>("preview/draftDefinitionField");

export interface AuditionDefinitionParams {
  type: string;
  uri: string;
  line: number;
  version: number;
}

export type DefinitionAuditionOutcome = "played" | "superseded" | "rejected";

export const AuditionDefinition = new MessageProtocolRequestType<
  "preview/auditionDefinition",
  AuditionDefinitionParams,
  { outcome: DefinitionAuditionOutcome }
>("preview/auditionDefinition");

export interface ApplyDefinitionEditParams {
  label: string;
  textDocument: { uri: string; version: number };
  edits: TextEdit[];
}

export const ApplyDefinitionEdit = new MessageProtocolRequestType<
  "preview/applyDefinitionEdit",
  ApplyDefinitionEditParams,
  { applied: boolean; version?: number }
>("preview/applyDefinitionEdit");

export const ShowingDefinitionInspector = new MessageProtocolNotificationType<
  "preview/showingInspector",
  { type: string | null }
>("preview/showingInspector");

export const ChangePreviewAudioPreference = new MessageProtocolNotificationType<
  "preview/changeAudioPreference",
  { source: "beat" | "inspector"; enabled: boolean }
>("preview/changeAudioPreference");
