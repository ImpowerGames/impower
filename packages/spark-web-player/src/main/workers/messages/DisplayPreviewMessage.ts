import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { GameEnding } from "@impower/spark-engine/src/game/core/types/GameEnding";
import type { ShownBeatDescription } from "@impower/spark-engine/src/game/core/types/ShownBeatDescription";
import type { SimulationError } from "@impower/sparkdown/src/route";

export type DisplayPreviewMethod = typeof DisplayPreviewMessage.method;

export interface DisplayPreviewParams {
  program: string;
  file: string;
  line: number;
  speculative: boolean;
  keep?: string;
  real?: string;
  fresh?: boolean;
  playId?: number;
}

export interface DisplayPreviewResult {
  displayed: boolean;
  missing?: boolean;
  errors?: SimulationError[];
  path?: "beat" | "full" | "repeat";
  refused?: string;
  ending?: GameEnding;
  playing?: boolean;
  playsCutscene?: boolean;
  beatRefusal?: string;
  shownBeatDescription?: ShownBeatDescription | null;
  shownAddress?: number;
}

export class DisplayPreviewMessage {
  static readonly method = "player/displayPreview";
  static readonly type = new MessageProtocolRequestType<
    DisplayPreviewMethod,
    DisplayPreviewParams,
    DisplayPreviewResult
  >(DisplayPreviewMessage.method);
}

export namespace DisplayPreviewMessage {
  export interface Request extends RequestMessage<
    DisplayPreviewMethod,
    DisplayPreviewParams,
    DisplayPreviewResult
  > {}
}
