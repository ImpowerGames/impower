import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { Element } from "../classes/helpers/Element";
import type { AnsweredStarts, BeatWait } from "./Composition";

export interface HoldQuestion {
  request: RequestMessage;
  answered: Promise<AnsweredStarts | undefined>;
}

export interface WaitHoldsPort {
  waits(element: Element): boolean;
  settledStoryLag(): number;
  now(): number;
  ask(until: readonly string[]): HoldQuestion;
}

interface LineHold {
  beat: BeatWait;
  words: boolean;
  clears: ReadonlySet<string>;
  elements: Set<Element>;
  later: Set<Element>;
  state: "gathering" | "pending" | "asked";
  tell: (starts?: AnsweredStarts) => void;
  told: Promise<AnsweredStarts | undefined>;
  end?: { at: number; lag: number };
}

export class WaitHolds {
  protected _hold?: LineHold;

  constructor(protected readonly _port: WaitHoldsPort) {}

  get holding(): boolean {
    const hold = this._hold;
    const end = hold?.end;
    return hold !== undefined && (!end || this._port.now() < end.at + this._port.settledStoryLag() - end.lag);
  }

  holdsWords(beat: BeatWait): boolean {
    return this._hold?.beat === beat && this._hold.words;
  }

  begin(beat: BeatWait | undefined, words: boolean, clears: readonly string[] = []): void {
    if (!beat) {
      return;
    }
    const gathering = this._hold;
    if (gathering?.beat === beat && gathering.state === "gathering") {
      this._hold = { ...gathering, words: gathering.words || words, clears: new Set([...gathering.clears, ...clears]) };
      return;
    }
    let tell: LineHold["tell"] = () => {};
    const told = new Promise<AnsweredStarts | undefined>((resolve) => {
      tell = resolve;
    });
    this._hold = { beat, words, clears: new Set(clears), elements: new Set(), later: new Set(), state: "gathering", tell, told };
  }

  add(beat: BeatWait | undefined, element: Element): void {
    if (beat && this._hold?.beat === beat) {
      this._hold.elements.add(element);
    }
  }

  addCleared(beat: BeatWait | undefined, layout: string, elements: readonly Element[]): void {
    if (this._hold?.clears.has(layout)) {
      elements.forEach((element) => this.add(beat, element));
    }
  }

  startsLater(element: Element): void {
    if (this._hold?.elements.has(element)) {
      this._hold.later.add(element);
    }
  }

  started(element: Element): RequestMessage[] {
    this._hold?.later.delete(element);
    return this.entered();
  }

  sent(beat: BeatWait): RequestMessage[] {
    const hold = this._hold;
    if (!hold || hold.beat !== beat || hold.state !== "gathering") {
      return [];
    }
    if (hold.elements.size === 0) {
      this._hold = undefined;
      return [];
    }
    hold.state = "pending";
    if (hold.words) {
      beat.asks.push({ writes: [], answer: hold.told });
    }
    void hold.told.then((starts) => this.ends(hold, starts));
    return this.entered();
  }

  entered(): RequestMessage[] {
    const hold = this._hold;
    if (hold?.state !== "pending" || [...hold.elements].some((element) => hold.later.has(element) || this._port.waits(element))) {
      return [];
    }
    hold.state = "asked";
    const { request, answered } = this._port.ask([...hold.elements].map(({ id }) => id));
    void answered.then(hold.tell);
    return [request];
  }

  release(beat?: BeatWait): void {
    const hold = this._hold;
    if (hold && (!beat || hold.beat === beat)) {
      this._hold = undefined;
      hold.tell();
    }
  }

  protected ends(hold: LineHold, starts: AnsweredStarts | undefined): void {
    hold.end = { at: starts?.motion ?? -Infinity, lag: starts?.lag ?? this._port.settledStoryLag() };
  }
}
