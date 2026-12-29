import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { MorphMotion } from "@impower/sparkdown/src/morph/motion";
import type { MorphRef, MorphTiming } from "@impower/sparkdown/src/morph/types";
import { cssList } from "@impower/sparkdown/src/morph/cssList";
import type { Animation } from "../../types/Animation";

export const HIDDEN_MASK_IMAGE = "linear-gradient(transparent, transparent)";

export const pictureStyleValue = (property: string, background: string): string =>
  property === "mask_image" && cssList(background).every((layer) => layer === "" || layer === "none")
    ? HIDDEN_MASK_IMAGE
    : background;

export interface PictureFraming {
  x: number;
  y: number;
  zoom: number;
}

export interface PictureTravel {
  framing?: PictureFraming;
  timing: { delay: string; duration: string; easing: string };
}

export type LineAnimation = Animation & { arm?: string; releases?: "opacity"; hides?: true };

export interface WriteImageInstruction {
  control: "show" | "hide" | "animate";
  place?: "hold" | "take";
  framing?: PictureFraming;
  travel?: PictureTravel;
  targetAnimations?: LineAnimation[];
  arrivals?: { element: string; id: number }[];
  content?: {
    background: string;
    imageNames: string;
    src?: string;
    srcs: string[];
    sources?: string[];
    video?: {
      src: string;
      loop: boolean;
      muted: boolean;
      mixer: string;
      mixerGain: number;
      preview?: boolean;
    };
    enterAnimations?: Animation[];
    exitAnimations?: Animation[];
    previousHideAnimations?: Animation[];
    morph?: MorphImageContent;
    pictures?: LayeredPicture[];
  };
}

export interface MorphPictureFile {
  src: string;
  name: string;
  plays?: MorphPlay[];
  layer?: number;
}

export type MorphPlay = Omit<MorphLayerPlay, "layer" | "picture">;

export interface MorphPicture {
  span: number;
  files: MorphPictureFile[];
}

export interface StartPictureFile extends MorphPictureFile {
  layer?: number;
}

export interface LayeredPicture extends MorphPicture {
  layer: number;
  name?: string;
  vector?: true;
  sliced?: true;
  start?: StartPictureFile[];
}

export interface MorphLayerPlay {
  layer: number;
  picture?: MorphPicture;
  ref: MorphRef;
  morph: string;
  timing: MorphTiming;
  motion?: MorphMotion;
  owner?: string;
  definition: string;
}

export interface MorphImageContent {
  plays: MorphLayerPlay[];
  epoch: number;
}

export type WriteImageMethod = typeof WriteImageMessage.method;

export interface WriteImageParams {
  target: string;
  instructions: WriteImageInstruction[];
  instant: boolean;
  time?: number;
  elements?: string[];
  reportsExit?: boolean;
  bends?: boolean;
  startsWithLine?: true;
}

export class WriteImageMessage {
  static readonly method = "ui/write-image";
  static readonly type = new MessageProtocolRequestType<
    WriteImageMethod,
    WriteImageParams,
    string
  >(WriteImageMessage.method);
}

export interface WriteImageMessageMap extends Record<string, [any, any]> {
  [WriteImageMessage.method]: [
    ReturnType<typeof WriteImageMessage.type.request>,
    ReturnType<typeof WriteImageMessage.type.response>,
  ];
}
