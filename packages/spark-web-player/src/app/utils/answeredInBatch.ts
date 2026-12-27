import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { AnimateElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { LayoutMotionMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/LayoutMotionMessage";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { StartWordsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import { StyleBendsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import { StyleImagesMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImagesMessage";
import { WriteImageMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

export const answeredInBatch = (op: unknown): boolean => {
  const request = op as RequestMessage;
  return (
    AnimateElementsMessage.type.isRequest(request) ||
    PresenceElementsMessage.type.isRequest(request) ||
    LayoutMotionMessage.type.isRequest(request) ||
    StartWordsMessage.type.isRequest(request) ||
    StyleBendsMessage.type.isRequest(request) ||
    StyleImagesMessage.type.isRequest(request) ||
    (WriteImageMessage.type.isRequest(request) && Boolean(request.params.reportsExit || request.params.bends))
  );
};
