import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import { SweepReconcileMessage, type SweepReconcileParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SweepReconcileMessage";

export const closesStartingScreen = (op: IMessage): op is NotificationMessage<string, SweepReconcileParams> =>
  SweepReconcileMessage.type.isNotification(op as NotificationMessage) && (op as NotificationMessage<string, SweepReconcileParams>).params?.beforeBeat === true;
