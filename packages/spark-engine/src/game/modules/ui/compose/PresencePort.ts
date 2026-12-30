import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { PresenceScope } from "../../../core/utils/presenceStyleBlocks";
import type { Element } from "../classes/helpers/Element";
import type { UIContext } from "../media/PictureResolver";
import type { ElementState } from "../types/ElementState";
import type { BeatWait, CompositionKind } from "./Composition";
import type { ContentKind } from "./Presence";
import type { WaitHolds } from "./WaitHolds";

export interface PresenceComposer {
  readonly kind: CompositionKind | undefined;
  readonly composing: boolean;
  readonly grouping: boolean;
  readonly heldForBeat: boolean;
  composingBeat(): BeatWait | undefined;
  holdStarted(element: Element, beat: BeatWait): void;
  readonly holds: Pick<WaitHolds, "startsLater">;
  schedule(): void;
  withLine(work: () => void): void;
  flush(): void;
  ask<R>(request: RequestMessage<string, unknown, R>): Promise<R>;
  sendAlone(work: () => void): void;
  sendBend<R>(request: RequestMessage<string, unknown, R>, beat?: number): Promise<R>;
  sendRetired(names: boolean): void;
}

export interface PresencePort {
  program(): SparkProgram | undefined;
  context(): UIContext | undefined;
  replaying(): boolean;
  reactive(): boolean;
  beatPlaying(): boolean;
  epoch(): number;
  mountedScopes(): PresenceScope[];
  namesIn(element: Element): Set<string>;
  keepsRoom(element: Element): boolean;
  keptHidden(element: Element): boolean;
  updateElement(element: Element, state: ElementState): void;
  destroyElement(element: Element, retired: boolean): void;
  endRegionsWithin(element: Element): void;
  releaseRetiredLayout(pin: string): void;
  rewrite(kind: ContentKind, element: Element): void;
  rewriteRemounted(roots: Element[]): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
  settled<R>(method: string, answer: Promise<R>): Promise<R | undefined>;
}
