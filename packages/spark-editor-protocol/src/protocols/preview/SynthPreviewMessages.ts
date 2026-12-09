import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";
import { MessageProtocolRequestType } from "../MessageProtocolRequestType";
import type { TextDocumentContentChangeEvent, TextEdit } from "../../types";

export interface SynthPreviewPoint {
  uri: string;
  line: number;
  character?: number;
  sourceVersion?: number;
}

export function advanceUnboundSynthPoint(
  point: SynthPreviewPoint,
  version: number,
  changes: readonly TextDocumentContentChangeEvent[],
): SynthPreviewPoint | undefined {
  if (point.sourceVersion != null && version <= point.sourceVersion) return point;
  if (!changes.length ||
      changes.some(change => !("range" in change) || change.range.start.line <= point.line)) return;
  return point.sourceVersion == null ? point : { ...point, sourceVersion: version };
}

export class SynthSourceGenerations {
  private readonly generations = new Map<string, number>();

  of(uri: string) {
    return this.generations.get(uri) ?? 0;
  }

  replace(...uris: readonly string[]) {
    for (const uri of uris) this.generations.set(uri, this.of(uri) + 1);
  }
}

export interface QueuedSynthPoint {
  readonly point: SynthPreviewPoint;
  readonly generation: number;
}

export function queueSynthPoint(
  queue: readonly QueuedSynthPoint[],
  point: SynthPreviewPoint,
  generations: SynthSourceGenerations,
): QueuedSynthPoint[] {
  return [...queue, { point, generation: generations.of(point.uri) }];
}

export function advanceQueuedSynthPoints(
  queue: readonly QueuedSynthPoint[],
  textDocument: { uri: string; version: number },
  changes: readonly TextDocumentContentChangeEvent[],
): QueuedSynthPoint[] {
  return queue.flatMap((queued) => {
    if (queued.point.uri !== textDocument.uri) return [queued];
    const next = advanceUnboundSynthPoint(queued.point, textDocument.version, changes);
    if (!next) return [];
    return next === queued.point ? [queued] : [{ point: next, generation: queued.generation }];
  });
}

export function currentQueuedSynthPoints(
  queue: readonly QueuedSynthPoint[],
  generations: SynthSourceGenerations,
): SynthPreviewPoint[] {
  return queue.filter(({ point, generation }) => generation === generations.of(point.uri)).map(({ point }) => point);
}

export const ConfigureSynthPreview = new MessageProtocolNotificationType<
  "preview/configureSynth",
  { visible: boolean; followsCursor: boolean; playInspectorAudio: boolean; caret?: SynthPreviewPoint }
>("preview/configureSynth");

export const EditSynthInPreview = new MessageProtocolNotificationType<
  "preview/editSynth",
  SynthPreviewPoint
>("preview/editSynth");

export interface SynthFieldPoint {
  uri: string;
  line: number;
  path: string;
}

export const DraftSynthField = new MessageProtocolNotificationType<
  "preview/draftSynthField",
  SynthFieldPoint & { value: number | null }
>("preview/draftSynthField");

export interface AuditionSynthParams {
  uri: string;
  line: number;
  version: number;
}

export type SynthAuditionOutcome = "played" | "superseded" | "rejected";

export const AuditionSynth = new MessageProtocolRequestType<
  "preview/auditionSynth",
  AuditionSynthParams,
  { outcome: SynthAuditionOutcome }
>("preview/auditionSynth");

export interface ApplySynthEditParams {
  label: string;
  textDocument: { uri: string; version: number };
  edits: TextEdit[];
}

export const ApplySynthEdit = new MessageProtocolRequestType<
  "preview/applySynthEdit",
  ApplySynthEditParams,
  { applied: boolean; version?: number }
>("preview/applySynthEdit");

export const ChangePreviewAudioPreference = new MessageProtocolNotificationType<
  "preview/changeAudioPreference",
  { source: "beat" | "inspector"; enabled: boolean }
>("preview/changeAudioPreference");
