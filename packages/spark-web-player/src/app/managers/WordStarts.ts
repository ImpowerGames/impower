import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import {
  StartWordsMessage,
  type StartWordsParams,
  type WaitingText,
  type WordStarts as Starts,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import { resizesBox } from "../../../../spark-engine/src/game/core/utils/boxSizeStyles";
import { LEAVING_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";
import { STYLE_IMAGE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import type { MorphLayer } from "../morph/MorphPlayback";
import { animationsOf, endAfter } from "../utils/remainingMs";
import { movesLetters } from "../utils/letterMotion";
import { nextFire } from "./PreparedStart";

const FRAME_MS = 1000 / 60;

const REPORT_MS = 10;

export interface WordStartsHost {
  element(id: string): HTMLElement | undefined;
  now(): number;
  preciseNow(now: number): number;
  outputLatency(): number;
  paused(): boolean;
  lag(): number;
  displayTime(time: number): number | undefined;
  clockTime(shown: number): number;
  waits(animation: globalThis.Animation): boolean;
  restartsAt(animation: globalThis.Animation): number | undefined;
  firesAt(): number | undefined;
  bendsFrom(): number | undefined;
  layersIn(root: Element): MorphLayer[];
  reveal(element: HTMLElement, startTime: number): void;
  keepsSize(texts: readonly WaitingText[], ops: readonly IMessage[], plan: ReadonlyMap<IMessage, string>): boolean;
  answer(request: RequestMessage, starts: Starts): void;
}

type AskRequest = RequestMessage<string, StartWordsParams>;

const askOf = (op: IMessage): AskRequest | undefined => (StartWordsMessage.type.isRequest(op as RequestMessage) ? (op as AskRequest) : undefined);

interface Asked {
  params: StartWordsParams;
  lag: number;
  answer: (starts: Starts) => void;
}

interface Foreseen {
  texts: readonly WaitingText[];
  after: number;
  behind: number;
}

const resizes = (animation: globalThis.Animation): boolean =>
  ((animation.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((frame) => Object.keys(frame).some(resizesBox));

export class WordStarts {
  protected _asked: Asked[] = [];

  protected _read = new WeakSet<object>();

  protected _foreseen = new WeakMap<object, Foreseen>();

  constructor(protected readonly _host: WordStartsHost) {}

  ask(params: StartWordsParams): Promise<Starts> {
    return new Promise((answer) => {
      this._asked.push({ params, lag: this._host.lag(), answer });
    });
  }

  foresee(batch: { time?: number; sweep?: boolean }, ops: readonly IMessage[], plan: Map<IMessage, string>, lag: number): void {
    const op = this._read.has(batch) ? undefined : ops.find(askOf);
    this._read.add(batch);
    const { texts, line: asked } = (op && askOf(op)?.params) ?? { texts: [] };
    const line = batch.time === undefined ? undefined : batch.time + lag;
    if (!op || line === undefined || batch.sweep || !texts.every((text) => text.waits === "resize" && this.standsStill(text))) {
      return;
    }
    if (this._host.keepsSize(texts, ops, plan)) {
      const after = Math.max(0, this.soonest() - this._host.displayTime(line)!);
      const shown = asked === undefined ? line : asked + lag;
      this._foreseen.set(batch, { texts, after, behind: line - shown });
      plan.set(op, "skip");
      this._host.answer(op as RequestMessage, { line: shown, resize: line + after });
    }
  }

  foresaw(batch: object): boolean {
    return this._foreseen.has(batch);
  }

  start(batch: { time?: number }, fired: boolean): number | undefined {
    const foreseen = this._foreseen.get(batch);
    if (foreseen) {
      this._foreseen.delete(batch);
      const line = this._host.displayTime(batch.time!)!;
      for (const text of foreseen.texts) {
        if (!text.told) {
          this.reveal(text, line + Math.max(foreseen.after, (text.hold ?? 0) - foreseen.behind));
        }
      }
    }
    return this.answerAsked(fired);
  }

  resume(): number | undefined {
    return this.answerAsked(false, this._host.firesAt());
  }

  protected answerAsked(fired: boolean, firesAt?: number): number | undefined {
    if (this._asked.length === 0 || this._host.paused()) {
      return undefined;
    }
    const now = this._host.now();
    const precise = this._host.preciseNow(now);
    const fires = fired ? now + FRAME_MS * Math.floor((precise - now) / FRAME_MS) : (firesAt ?? nextFire(now, precise));
    const bends = fired ? fires : fires - FRAME_MS;
    for (const { params, lag, answer } of this._asked.splice(0)) {
      const { texts, line } = params;
      answer(this.startAll({ texts, ...(line === undefined ? {} : { line: line + this._host.lag() - lag }) }, now, fires, bends));
    }
    return fires;
  }

  protected standsStill({ until }: WaitingText): boolean {
    return until.every((id) => {
      const end = this._host.element(id);
      return !end || (!animationsOf(end, true).some(resizes) && !this._host.layersIn(end).some((layer) => layer.changeLeft() > 0));
    });
  }

  protected startAll({ texts, line }: StartWordsParams, now: number, fires: number, bends: number): Starts {
    const shown = (line === undefined ? undefined : this._host.displayTime(line)) ?? fires;
    const starts: Starts = { line: line ?? this._host.clockTime(fires) };
    const soonest = this.soonest();
    const own: Record<string, number> = {};
    for (const text of texts) {
      const start = Math.max(fires, soonest, this.endOf(text, now, fires, bends));
      if (!text.told) {
        this.reveal(text, Math.max(start, shown + (text.hold ?? 0)));
      }
      const told = this._host.clockTime(start);
      starts[text.waits] = Math.max(starts[text.waits] ?? -Infinity, told);
      for (const id of text.elements) {
        own[id] = told;
      }
    }
    return { ...starts, own };
  }

  protected soonest(): number {
    return this._host.preciseNow(this._host.now()) + this._host.outputLatency() + REPORT_MS;
  }

  protected reveal({ elements, hold = 0 }: WaitingText, start: number): void {
    for (const id of elements) {
      const element = this._host.element(id);
      if (element) {
        this._host.reveal(element, start - hold);
      }
    }
  }

  protected held(elements: readonly string[], until: readonly string[]): { el: HTMLElement; end: HTMLElement }[] {
    const ends = until.flatMap((id) => this._host.element(id) ?? []);
    if (elements.length === 0) {
      return ends.map((end) => ({ el: end, end }));
    }
    return elements.flatMap((id) => {
      const el = this._host.element(id);
      const end = el && ends.find((each) => each.contains(el));
      return el && end ? [{ el, end }] : [];
    });
  }

  protected endOf({ elements, waits, until }: WaitingText, now: number, fires: number, bends: number): number {
    return Math.max(
      0,
      ...this.held(elements, until).flatMap(({ el, end }) => [
        waits === "motion" ? this.motionEnd(end, now, fires) : this.boxEnd(el, end, now, fires),
        ...this._host
          .layersIn(end)
          .filter(({ span }) => waits === "motion" || (span.closest(`[${STYLE_IMAGE_ATTRIBUTE}]`) !== null && span.closest(`[${LEAVING_ATTRIBUTE}]`) === null))
          .map((layer) => ({ from: layer.holdsChange() ? bends : Math.max(now, this._host.bendsFrom() ?? now), left: layer.changeLeft() }))
          .map(({ from, left }) => (left > 0 ? from + left : 0)),
      ]),
    );
  }

  protected boxEnd(el: HTMLElement, end: HTMLElement, now: number, fires: number): number {
    let last = 0;
    for (let at: HTMLElement | null = el; at; at = at === end ? null : at.parentElement) {
      for (const animation of animationsOf(at)) {
        if (resizes(animation)) {
          last = Math.max(last, this.end(animation, now, fires));
        }
      }
    }
    return last;
  }

  protected motionEnd(end: HTMLElement, now: number, fires: number): number {
    return Math.max(
      0,
      ...animationsOf(end, true)
        .filter((animation) => !movesLetters(animation))
        .map((animation) => this.end(animation, now, fires)),
    );
  }

  protected end(animation: globalThis.Animation, now: number, fires: number): number {
    const waits = this._host.waits(animation);
    const restarts = this._host.restartsAt(animation);
    if (restarts !== undefined) {
      return endAfter(animation, now, restarts, true);
    }
    return endAfter(animation, now, waits ? fires : now + FRAME_MS, waits);
  }
}
