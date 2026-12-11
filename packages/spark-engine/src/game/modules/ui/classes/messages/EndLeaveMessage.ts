import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";

export type EndLeaveMethod = typeof EndLeaveMessage.method;

export interface EndLeaveParams {}

export class EndLeaveMessage {
  static readonly method = "ui/end-leave";
  static readonly type = new MessageProtocolNotificationType<
    EndLeaveMethod,
    EndLeaveParams
  >(EndLeaveMessage.method);
}

export interface EndLeaveMessageMap extends Record<string, [any, any]> {
  [EndLeaveMessage.method]: [
    ReturnType<typeof EndLeaveMessage.type.notification>,
    undefined,
  ];
}
