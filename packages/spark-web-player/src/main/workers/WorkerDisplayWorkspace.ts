import type { DocumentLocation } from "@impower/spark-engine/src/game/core/types/DocumentLocation";
import type { InspectSynthParams, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { EditSynthParams } from "@impower/sparkdown/src/compiler/classes/messages/EditSynthMessage";
import type { SynthEditResult } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import type { SynthAuditionEdit, SynthAuditionResolution } from "../../synth/resolveSynthAudition";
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
  inspectSynth(params: InspectSynthParams): Promise<SynthLookupResult>;
  editSynth(params: EditSynthParams): Promise<SynthEditResult>;
  auditionSynth(edit: SynthAuditionEdit): Promise<SynthAuditionResolution>;
  synthSourceVersion(uri: string): number | undefined;
  sourceGeneration(uri: string): number;
  programHeld(program: string): Promise<void>;
  addWorkerHangListener(listener: (hang: WorkerHang) => void): () => void;
  isSetAside(point: PreviewPoint): boolean;
}
