import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";

export type MotionEndedMethod = typeof MotionEndedMessage.method;

export interface MotionEndedParams {}

export class MotionEndedMessage {
  static readonly method = "ui/motion-ended";
  static readonly type = new MessageProtocolRequestType<
    MotionEndedMethod,
    MotionEndedParams,
    null
  >(MotionEndedMessage.method);
}

export interface MotionEndedMessageMap extends Record<string, [any, any]> {
  [MotionEndedMessage.method]: [
    ReturnType<typeof MotionEndedMessage.type.request>,
    ReturnType<typeof MotionEndedMessage.type.response>,
  ];
}
