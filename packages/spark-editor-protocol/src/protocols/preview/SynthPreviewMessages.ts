import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";
import type { TextDocumentContentChangeEvent } from "../../types";

export interface SynthPreviewPoint {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export function advanceUnboundSynthPoint(
  point: SynthPreviewPoint,
  version: number,
  changes: readonly TextDocumentContentChangeEvent[],
): SynthPreviewPoint | undefined {
  if (point.sourceVersion === version) return point;
  if ((point.sourceVersion != null && version !== point.sourceVersion + 1) ||
      !changes.length ||
      changes.some(change => !("range" in change) || change.range.start.line <= point.line)) return;
  return point.sourceVersion == null ? point : { ...point, sourceVersion: version };
}

export function advanceQueuedSynthPoints(
  points: readonly SynthPreviewPoint[],
  textDocument: { uri: string; version: number },
  changes: readonly TextDocumentContentChangeEvent[],
): SynthPreviewPoint[] {
  return points.flatMap((point) => {
    if (point.uri !== textDocument.uri) return [point];
    const next = advanceUnboundSynthPoint(point, textDocument.version, changes);
    return next ? [next] : [];
  });
}

export function dropQueuedSynthPoints(points: readonly SynthPreviewPoint[], uris: readonly string[]): SynthPreviewPoint[] {
  return points.filter((point) => !uris.includes(point.uri));
}

export const ConfigureSynthPreview = new MessageProtocolNotificationType<
  "preview/configureSynth",
  { visible: boolean; followsCursor: boolean; playInspectorAudio: boolean; caret?: SynthPreviewPoint }
>("preview/configureSynth");

export const EditSynthInPreview = new MessageProtocolNotificationType<
  "preview/editSynth",
  SynthPreviewPoint
>("preview/editSynth");

export const ChangePreviewAudioPreference = new MessageProtocolNotificationType<
  "preview/changeAudioPreference",
  { source: "beat" | "inspector"; enabled: boolean }
>("preview/changeAudioPreference");
