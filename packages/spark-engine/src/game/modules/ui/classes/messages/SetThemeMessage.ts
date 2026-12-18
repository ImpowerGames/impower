import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { ColorSchemeSetting } from "../../../../core/classes/messages/SetSimulatedColorSchemeMessage";

export const SCREEN_MATCH_MODES = ["match", "expand", "shrink"] as const;

export type ScreenMatchMode = (typeof SCREEN_MATCH_MODES)[number];

export interface UIReferenceResolution {
  width: number;
  height: number;
}

export type SetThemeMethod = typeof SetThemeMessage.method;

export interface SetThemeParams {
  breakpoints: Record<string, number>;
  scale_with_screen_size?: boolean;
  reference_resolution?: UIReferenceResolution;
  screen_match_mode?: ScreenMatchMode;
  match?: number;
  color_scheme?: ColorSchemeSetting;
  variables: string[];
}

export class SetThemeMessage {
  static readonly method = "ui/theme";
  static readonly type = new MessageProtocolRequestType<
    SetThemeMethod,
    SetThemeParams,
    string
  >(SetThemeMessage.method);
}

export interface SetThemeMessageMap extends Record<string, [any, any]> {
  [SetThemeMessage.method]: [
    ReturnType<typeof SetThemeMessage.type.request>,
    ReturnType<typeof SetThemeMessage.type.response>,
  ];
}
