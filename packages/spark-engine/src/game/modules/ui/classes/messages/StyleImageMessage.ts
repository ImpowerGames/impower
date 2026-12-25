import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";

export type StyleImageMethod = typeof StyleImageMessage.method;

export interface StyleImageParams {
  element: string;
  image: string;
  presence?: "show";
  bend?: number;
  played?: true;
  from?: string;
}

export class StyleImageMessage {
  static readonly method = "ui/style-image";
  static readonly type = new MessageProtocolNotificationType<
    StyleImageMethod,
    StyleImageParams
  >(StyleImageMessage.method);
}

export interface StyleImageMessageMap extends Record<string, [any, any]> {
  [StyleImageMessage.method]: [
    ReturnType<typeof StyleImageMessage.type.notification>,
    undefined,
  ];
}
