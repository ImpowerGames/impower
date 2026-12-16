import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import { type GiveUpAssetsParams } from "../../types/GiveUpAssetsParams";

export type GiveUpAssetsMethod = typeof GiveUpAssetsMessage.method;

export class GiveUpAssetsMessage {
  static readonly method = "assets/giveUp";
  static readonly type = new MessageProtocolNotificationType<
    GiveUpAssetsMethod,
    GiveUpAssetsParams
  >(GiveUpAssetsMessage.method);
}

export interface GiveUpAssetsMessageMap extends Record<string, [any]> {
  [GiveUpAssetsMessage.method]: [
    ReturnType<typeof GiveUpAssetsMessage.type.notification>,
  ];
}
