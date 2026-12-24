import type { StyleImageConditions } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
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
  beat?: B;
  number?: number;
  elements: Set<Element>;
  queued: Map<Element, string>;
  pending: Map<Element, string>;
  settled: boolean;
  presence?: true;
  leaving?: Map<Element, StyleImageRecord>;
  showing?: { elements: Set<Element>; writes: Promise<unknown>[] };
}

export interface StylePictureChannel {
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

export interface StyleImagePort<B extends LineBeat> {
  program(): SparkProgram | undefined;
  context(): UIContext | undefined;
  replaying(): boolean;
  image(): StylePictureChannel;
  beat(): B | undefined;
  moving(): boolean;
  attached(element: Element): boolean;
  leaving(element: Element): boolean;
  keepsLook(element: Element): boolean;
  ownsPresence(bend: StyleBend<B>, element: Element): boolean;
  pictureEmptied(element: Element, emptied?: readonly string[]): boolean;
  showingClaims(settled: boolean): ReadonlyMap<string, number>;
  own(beat: B, motion: OwnedMotion): void;
  noteBending(elements: readonly Element[]): void;
  markHolder(element: Element, marks: boolean): void;
  sample(elements: string[]): Promise<Record<string, string> | undefined>;
}
