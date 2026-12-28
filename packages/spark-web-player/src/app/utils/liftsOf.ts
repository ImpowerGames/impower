import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { AnimateElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";

export interface Lift {
  element: string;
  removed: boolean;
  still: boolean;
  stays: boolean;
}

interface Lifting {
  element: string;
  lifts?: boolean;
  removed?: boolean;
  stays?: boolean;
  animations?: readonly unknown[];
}

export const liftsOf = (op: IMessage): Lift[] => {
  const msg = op as RequestMessage<string, { effects: Lifting[] }>;
  if (!PresenceElementsMessage.type.isRequest(msg as RequestMessage) && !AnimateElementsMessage.type.isRequest(msg as RequestMessage)) {
    return [];
  }
  return msg.params.effects.flatMap(({ element, lifts, removed, stays, animations }) =>
    lifts ? [{ element, removed: removed === true, still: animations?.length === 0, stays: stays === true }] : [],
  );
};
