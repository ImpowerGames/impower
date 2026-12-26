import type { StyleImageConditions } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import type { StyleBendsParams } from "../classes/messages/StyleBendsMessage";
import type { WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import type { StyleImageRecord } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";
import type { OwnedMotion } from "../types/OwnedMotion";
import type { UIContext } from "./PictureResolver";
import type { PictureShown } from "./pictureChanges";

export type PresenceBlock = NonNullable<StyleImageConditions["presence"]>[number];

export interface LineBeat {
  readonly number: number;
}

export interface StyleBend<B extends LineBeat> {
  id: number;
  beat?: B;
  number?: number;
  elements: Set<Element>;
  awaiting: Set<Element>;
  held: Map<Element, ImageState[]>;
  queued: Map<Element, string>;
  pending: Map<Element, string>;
  moved: Set<string>;
  writes: Promise<unknown>[];
  sent?: true;
  asks?: Map<Element, object>;
  settled: boolean;
  presence?: true;
  leaving?: Map<Element, StyleImageRecord | undefined>;
}

export interface StylePictureChannel {
  styleInstructions(element: Element, picture: string, before: ImageState[], instant: boolean): WriteImageInstruction[];
  recorded(previous: ImageState[], sequence: ImageInstruction[]): ImageState[];
  shownIn(events: readonly ImageInstruction[]): PictureShown | undefined;
  restoreOn(target: string, element: Element, state: ImageState[] | null): Promise<void>;
  writeStyle(
    target: string,
    element: Element,
    picture: string | undefined,
    before: ImageState[],
    instant: boolean,
    bends: boolean,
    departing?: boolean,
    beat?: number,
  ): Promise<void>;
}

export interface StyleBendPort<B extends LineBeat> {
  image(): StylePictureChannel;
  beat(): B | undefined;
  moving(): boolean;
  attached(element: Element): boolean;
  leaving(element: Element): boolean;
  empty(element: Element): boolean;
  ownsPresence(bend: StyleBend<B>, element: Element): boolean;
  own(beat: B, motion: OwnedMotion): void;
  bend(params: StyleBendsParams, beat?: number): Promise<string[] | undefined>;
  sample(elements: string[]): Promise<Record<string, string> | undefined>;
}

export interface StyleImagePort<B extends LineBeat> extends StyleBendPort<B> {
  program(): SparkProgram | undefined;
  context(): UIContext | undefined;
  replaying(): boolean;
  keepsLook(element: Element): boolean;
  pictureEmptied(element: Element, emptied?: readonly string[]): boolean;
  showingClaims(settled: boolean): ReadonlyMap<string, number>;
  noteBending(elements: readonly Element[]): void;
  markHolder(element: Element, marks: boolean): void;
  notePictured(element: Element): void;
}
