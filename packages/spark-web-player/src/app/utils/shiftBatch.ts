import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { BatchElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";

const STAMPS = ["time", "line"] as const;

export const shiftBatch = (params: BatchElementsParams, ops: readonly IMessage[], shift: number): void => {
  if (shift === 0 || !Number.isFinite(shift)) {
    return;
  }
  if (params.time != null) {
    params.time += shift;
  }
  for (const op of ops) {
    const stamped = (op as { params?: Partial<Record<(typeof STAMPS)[number], unknown>> }).params;
    for (const stamp of STAMPS) {
      const at = stamped?.[stamp];
      if (typeof at === "number") {
        stamped![stamp] = at + shift;
      }
    }
  }
};
