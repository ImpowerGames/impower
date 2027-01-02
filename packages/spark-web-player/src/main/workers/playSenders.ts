import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import { isNotification } from "@impower/jsonrpc/src/common/utils/isNotification";
import { isRequest } from "@impower/jsonrpc/src/common/utils/isRequest";
import type {
  SendMessage,
  Together,
} from "@impower/spark-engine/src/game/core/classes/Connection";
import { SentTogetherMessage } from "./messages/SentTogetherMessage";

export const playSenders = (
  channel: Pick<BroadcastChannel, "postMessage">,
  plays: () => boolean,
): { send: SendMessage; together: Together } => {
  let gathered: Message[] | undefined;
  const post = (message: Message) => {
    if (plays()) {
      channel.postMessage(message);
    }
  };
  const sendGathered = () => {
    const messages = gathered ?? [];
    gathered = undefined;
    if (messages.length > 0) {
      post(SentTogetherMessage.type.notification({ messages }));
    }
  };
  return {
    send: (message) => {
      if (!isRequest(message) && !isNotification(message)) {
        return;
      }
      if (gathered) {
        gathered.push(message);
      } else {
        post(message);
      }
    },
    together: (work) => {
      if (!gathered) {
        gathered = [];
        setTimeout(sendGathered, 0);
      }
      work();
    },
  };
};
