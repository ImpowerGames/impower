import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { StyleStanding } from "./StyleImageMessage";

export type StyleImagesMethod = typeof StyleImagesMessage.method;

export interface StyleImagesParams {
  elements: string[];
}

export class StyleImagesMessage {
  static readonly method = "ui/style-images";
  static readonly type = new MessageProtocolRequestType<
    StyleImagesMethod,
    StyleImagesParams,
    Record<string, StyleStanding>
  >(StyleImagesMessage.method);
}

export interface StyleImagesMessageMap extends Record<string, [any, any]> {
  [StyleImagesMessage.method]: [
    ReturnType<typeof StyleImagesMessage.type.request>,
    ReturnType<typeof StyleImagesMessage.type.response>,
  ];
}
