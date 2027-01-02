import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseError } from "@impower/jsonrpc/src/common/types/ResponseError";
import type { DocumentLocation } from "../../../core/types/DocumentLocation";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { Element } from "../classes/helpers/Element";
import type { StandingScreen } from "../types/StandingScreen";
import type { UIContext } from "../media/PictureResolver";
import type { BeatWait } from "./Composition";
import type { SwapGroups } from "./SwapGroups";

export interface MessageWire {
  send(message: IMessage): void;
  expect<R>(request: RequestMessage): Promise<R>;
  cancel(id: string | number, error: ResponseError): void;
}

export interface SettlingElements {
  gone: Element[];
  hidden: Element[];
}

export type SwapGate = Pick<SwapGroups, "earlierWait" | "hold" | "holdsWords" | "keep" | "keeps" | "keptPictures" | "sent" | "waiting" | "waits">;

export interface ComposePort {
  readonly wire: MessageWire;
  context(): UIContext | undefined;
  replaying(): boolean;
  beatPlaying(): boolean;
  endsTransitions(): boolean;
  breakpoints(): Record<string, number>;
  beat(): BeatWait | undefined;
  inside(element: Element, holders: WeakSet<Element>): boolean;
  showingClaims(settled?: boolean): Map<string, number>;
  settlingElements(beat: BeatWait): SettlingElements;
  startMotions(beat: BeatWait): void;
  settleBeat(beat: BeatWait): void;
  beatSent(beat: BeatWait, waits: boolean): void;
  retimePictures(requests: ReadonlySet<string | number>, time: number): void;
  linesSent(lines: readonly number[], time: number): void;
  stand(standing: StandingScreen): void;
  locate(source: ScriptLocation): DocumentLocation;
  mayResize(elements: readonly Element[]): boolean;
  resizesOnArrival(elements: readonly Element[]): boolean;
  settledStoryLag(): number;
  removedIds(): ReadonlySet<string>;
  swaps(): SwapGate;
}
