import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";

export type StyleImageMethod = typeof StyleImageMessage.method;

export interface StyleStanding {
  image: string;
  stands: string;
}

export interface StyleImageParams {
  element: string;
  image: string;
  presence?: "show";
}

export interface StyleBendReport extends StyleStanding {
  element: string;
  bend: number;
  drew?: true;
}

export class StyleImageMessage {
  static readonly method = "ui/style-image";
  static readonly type = new MessageProtocolNotificationType<
    StyleImageMethod,
    StyleImageParams | StyleBendReport
  >(StyleImageMessage.method);
}

export interface StyleImageMessageMap extends Record<string, [any, any]> {
  [StyleImageMessage.method]: [
    ReturnType<typeof StyleImageMessage.type.notification>,
    undefined,
  ];
}
