import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";

export type MotionBeginMethod = typeof MotionBeginMessage.method;

export interface MotionBeginParams {}

export class MotionBeginMessage {
  static readonly method = "ui/motion-begin";
  static readonly type = new MessageProtocolNotificationType<
    MotionBeginMethod,
    MotionBeginParams
  >(MotionBeginMessage.method);
}

export interface MotionBeginMessageMap extends Record<string, [any, any]> {
  [MotionBeginMessage.method]: [
    ReturnType<typeof MotionBeginMessage.type.notification>,
    undefined,
  ];
}
