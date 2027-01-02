import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";

export type SentTogetherMethod = typeof SentTogetherMessage.method;

export interface SentTogetherParams {
  messages: Message[];
}

export class SentTogetherMessage {
  static readonly method = "player/sentTogether";
  static readonly type = new MessageProtocolNotificationType<
    SentTogetherMethod,
    SentTogetherParams
  >(SentTogetherMessage.method);
}

export namespace SentTogetherMessage {
  export interface Notification extends NotificationMessage<
    SentTogetherMethod,
    SentTogetherParams
  > {}
}
