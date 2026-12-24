import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { PreviewHintItems } from "../../utils/previewHint";

export type PreviewHintMethod = typeof PreviewHintMessage.method;

export type PreviewHintParams = PreviewHintItems;

export class PreviewHintMessage {
  static readonly method = "player/previewHint";
  static readonly type = new MessageProtocolNotificationType<
    PreviewHintMethod,
    PreviewHintParams
  >(PreviewHintMessage.method);
}

export namespace PreviewHintMessage {
  export interface Notification extends NotificationMessage<
    PreviewHintMethod,
    PreviewHintParams
  > {}
}
