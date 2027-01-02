import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { resizesBox } from "../../../core/utils/boxSizeStyles";
import type { Element } from "../classes/helpers/Element";
import { AnimateElementsMessage } from "../classes/messages/AnimateElementsMessage";
import { StartWordsMessage, type StartWordsParams, type WaitingText, type WordStarts } from "../classes/messages/StartWordsMessage";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";
import { opensLater, writesOnReached } from "../utils/lineClock";
import { arrivesInTurn, dropsPage } from "../utils/togetherMotions";
import type { AnsweredStarts, BeatWait, Composition } from "./Composition";
import type { HoldQuestion } from "./WaitHolds";

export interface WordWaitsPort {
  mayResize(elements: readonly Element[]): boolean;
  resizesOnArrival(elements: readonly Element[]): boolean;
  settledStoryLag(): number;
  removedIds(): ReadonlySet<string>;
  inside(element: Element, roots: WeakSet<Element>): boolean;
  expect<R>(request: RequestMessage): Promise<R>;
}

interface HeldText {
  text: WaitingText;
  elements: readonly Element[];
}

const writeOf = (message: IMessage): WriteTextParams | undefined =>
  WriteTextMessage.type.isRequest(message as RequestMessage) ? (message as RequestMessage<string, WriteTextParams>).params : undefined;

const startsNow = (write: WriteTextParams | undefined): boolean => write?.instant === false && write.time !== undefined;

export class WordWaits {
  protected _texts = new WeakMap<IMessage, HeldText>();

  protected _animatesSize = false;

  constructor(protected readonly _port: WordWaitsPort) {}

  note(write: IMessage, elements: readonly Element[], text: Omit<WaitingText, "elements">): void {
    this._texts.set(write, { text: { ...text, elements: elements.map(({ id }) => id) }, elements });
  }

  captured(sent: IMessage, message: IMessage): void {
    const held = this._texts.get(sent);
    if (held) {
      this._texts.set(message, held);
    }
  }

  split(write: IMessage, part: IMessage, ids: readonly string[]): void {
    const held = this._texts.get(write);
    if (held) {
      const only = (inside: boolean): HeldText => {
        const takes = (id: string) => ids.includes(id) === inside;
        return { text: { ...held.text, elements: held.text.elements.filter(takes) }, elements: held.elements.filter(({ id }) => takes(id)) };
      };
      this._texts.set(write, only(false));
      this._texts.set(part, only(true));
    }
  }

  awaitEntry(beat: BeatWait, writes: readonly IMessage[]): (entered: readonly IMessage[], line: number, writtenAt?: number) => RequestMessage | undefined {
    let answer: (starts?: AnsweredStarts) => void = () => {};
    beat.asks.push({
      writes,
      answer: new Promise((resolve) => {
        answer = resolve;
      }),
      entry: true,
    });
    beat.entersAfterLeave = true;
    return (entered, line, writtenAt) => {
      if (entered.length === 0) {
        answer(writtenAt === undefined ? undefined : { line: writtenAt, lag: this._port.settledStoryLag() });
        return undefined;
      }
      const { request, answered } = this.question(entered, line);
      void answered.then(answer);
      return request;
    };
  }

  entersLater(elements: readonly Element[], staged: WeakSet<Element> | undefined): boolean {
    return staged !== undefined && elements.some((element) => staged.has(element) || this._port.inside(element, staged));
  }

  textOf(write: IMessage): WaitingText | undefined {
    return this._texts.get(write)?.text;
  }

  forget(): void {
    this._animatesSize = false;
  }

  noteSent(message: IMessage): void {
    const request = message as RequestMessage<string, any>;
    this._animatesSize ||=
      AnimateElementsMessage.type.isRequest(request) &&
      request.params.effects.some(({ animations }) =>
        animations.some(({ keyframes }) => (keyframes ?? []).some((frame) => Object.keys(frame).some(resizesBox))),
      );
  }

  askWith(c: Composition, beat: BeatWait, holdsWords: boolean): RequestMessage | undefined {
    beat.entersInTurn ||= beat.motions.some(arrivesInTurn);
    const held = c.messages.filter((message) => beat.held.includes(message) && this._texts.has(message));
    const later = beat.entersInTurn ? held.filter((message) => this.enters(message, beat)) : [];
    const texts = held.filter((message) => !later.includes(message));
    if (c.beat !== beat) {
      beat.entersAfterLeave ||= c.messages.some((message) => startsNow(writeOf(message)));
      return texts.length > 0 ? this.request(beat, texts, { line: beat.time + this._port.settledStoryLag() - beat.lag, entry: true }) : undefined;
    }
    beat.turns &&= beat.motions.some(dropsPage);
    if (texts.some((text) => this.waitsForPage(text))) {
      return this.request(beat, texts);
    }
    texts.forEach((message) => this._texts.delete(message));
    const asked = new Set(beat.asks.flatMap(({ writes }) => writes));
    beat.held = beat.held.filter(
      (message) =>
        asked.has(message) ||
        ((beat.turns || beat.entersInTurn || holdsWords) && (!texts.includes(message) || writesOnReached(writeOf(message)!.instructions))),
    );
    return undefined;
  }

  askEnd(until: readonly string[]): HoldQuestion {
    return this.send({ texts: [{ elements: [], waits: "motion", until: [...until] }] });
  }

  entersWithWords(beat: BeatWait): boolean {
    const waitsForEntry = (write: IMessage) => {
      const { text, elements } = this._texts.get(write)!;
      return text.waits === "motion" || this._port.resizesOnArrival(elements);
    };
    const texts = this.unasked(beat);
    return texts.length > 0 && !texts.some(waitsForEntry);
  }

  askWithEntry(beat: BeatWait, line: number): RequestMessage {
    return this.request(beat, this.unasked(beat), { line, entry: true });
  }

  askEntered(beat: BeatWait, line: number): RequestMessage | undefined {
    const texts = this.unasked(beat);
    return texts.some((text) => this.waitsForPage(text)) ? this.request(beat, texts, { line, entry: true }) : undefined;
  }

  protected unasked(beat: BeatWait): IMessage[] {
    const asked = new Set(beat.asks.flatMap(({ writes }) => writes));
    return beat.held.filter((message) => this._texts.has(message) && !asked.has(message));
  }

  protected request(beat: BeatWait, texts: readonly IMessage[], { line, entry = false }: { line?: number; entry?: boolean } = {}): RequestMessage {
    const { request, answered } = this.question(texts, line);
    beat.asks.push({ writes: texts, answer: answered, entry });
    return request;
  }

  protected question(texts: readonly IMessage[], line?: number): HoldQuestion {
    const removed = this._port.removedIds();
    return this.send({
      texts: texts.map((message) => {
        const { text, elements } = this._texts.get(message)!;
        const { instructions = [], shown = 0 } = writeOf(message) ?? {};
        return {
          ...text,
          elements: text.elements.filter((id) => !removed.has(id)),
          ...(this._port.resizesOnArrival(elements) ? { arrives: true as const } : {}),
          ...(opensLater(instructions.slice(shown)) ? { told: true as const } : {}),
        };
      }),
      ...(line !== undefined ? { line } : {}),
    });
  }

  protected send(params: StartWordsParams): HoldQuestion {
    const request = StartWordsMessage.type.request(params);
    const answered = this._port.expect<WordStarts | undefined>(request).then(
      (starts) => starts && { ...starts, lag: this._port.settledStoryLag() },
      () => undefined,
    );
    return { request, answered };
  }

  protected enters(write: IMessage, { staged }: BeatWait): boolean {
    return this.entersLater(this._texts.get(write)!.elements, staged);
  }

  protected waitsForPage(write: IMessage): boolean {
    const { text, elements } = this._texts.get(write)!;
    return text.waits === "motion" || this._animatesSize || this._port.mayResize(elements);
  }
}
