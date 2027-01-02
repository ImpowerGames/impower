import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import {
  isSwapValue,
  readsAsUnwritten,
  refusedSwap,
  SWAP_STATE_ATTRIBUTE,
  swapPropOf,
  UNREAD_SWAP,
  type SwapValue,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, PropValue } from "@impower/sparkdown/src/compiler/types";
import { SUPERSEDED } from "../../../core/classes/Connection";
import { hasFiniteHideMotion } from "../../../core/utils/presenceStyleBlocks";
import type { Element } from "../classes/helpers/Element";
import { AnimateElementsMessage } from "../classes/messages/AnimateElementsMessage";
import { LayoutMotionMessage } from "../classes/messages/LayoutMotionMessage";
import { PresenceElementsMessage } from "../classes/messages/PresenceElementsMessage";
import { StyleBendsMessage } from "../classes/messages/StyleBendsMessage";
import { WriteImageMessage } from "../classes/messages/WriteImageMessage";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";
import type { ReactiveEnv } from "../reactive/storyValues";
import { madeWithin } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import { namesAround, namesWithin } from "../utils/elementNames";
import type { RefusedProps } from "../utils/refusedProps";
import type { MessageWire } from "./ComposePort";
import type { BeatWait } from "./Composition";
import type { GroupTurn } from "./GroupTurn";
import { wholeWrite } from "./LeftWrites";
import type { WaitHolds } from "./WaitHolds";

export interface SwapTurn {
  ended(work: () => void): void;
  claimed(claimed: boolean): void;
  taken(): void;
}

interface Turn {
  element: Element;
  empties: boolean;
  gone?: true;
  claimed?: boolean;
  work?: () => void;
}

interface KeptWords {
  beat: BeatWait;
  writes: IMessage[];
  enter: (enters: boolean) => IMessage[];
}

interface KeptMessage {
  message: IMessage;
  lag: number;
}

interface SwapGroup {
  holder: Element;
  turns: Set<Turn>;
  waiting: Set<Element>;
  kept: KeptMessage[];
  words: KeptWords[];
  entries: Map<Element, () => void>;
  number?: number;
  leftWith?: number | "no line";
}

export interface SwapComposer {
  readonly composing: boolean;
  enterGroup(work: () => IMessage[], time: number, number?: number, entered?: () => void): void;
  settleGroup(work: () => IMessage[]): void;
  holdWords(beat: BeatWait, writes: readonly IMessage[]): (enters: boolean) => IMessage[];
  readonly holds: Pick<WaitHolds, "entered">;
  readonly group: Pick<GroupTurn, "after">;
  noteEntry(write: IMessage, elements: readonly Element[]): void;
  splitWrite(write: IMessage, elements: readonly string[], beat?: BeatWait): IMessage;
}

export interface SwapGroupsPort {
  readonly wire: MessageWire;
  read(prop: PropValue, env: ReactiveEnv): { value: unknown; failed: boolean };
  text(value: unknown): string;
  styles(): Record<string, unknown> | undefined;
  settledStoryLag(): number;
  shownNow(): number;
  attached(element: Element): boolean;
  find(id: string): Element | undefined;
  losesContent(element: Element): boolean;
  transitionsLayout(): boolean;
  update(element: Element, state: ElementState): void;
  settled(request: RequestMessage, answer: Promise<unknown>): void;
}

type ElementWrite = RequestMessage<string, { elements?: string[]; time?: number; instant?: boolean }>;

const isWrite = (message: IMessage): message is ElementWrite =>
  WriteTextMessage.type.isRequest(message as RequestMessage) || WriteImageMessage.type.isRequest(message as RequestMessage);

const motionIds = (message: IMessage): string[] => {
  const request = message as RequestMessage<string, any>;
  if (PresenceElementsMessage.type.isRequest(request)) {
    return request.params.effects.filter(({ presence }) => presence === "show").map(({ element }) => element);
  }
  if (AnimateElementsMessage.type.isRequest(request)) {
    return request.params.effects.filter(({ lifts }) => !lifts).map(({ element }) => element);
  }
  return StyleBendsMessage.type.isRequest(request) ? request.params.choices.map(({ element }) => element) : [];
};

const TIMES_MOTION = /style|class|transition|animation/;

export class SwapGroups {
  protected readonly _props = new WeakMap<Element, { prop: PropValue; env: ReactiveEnv }>();

  protected readonly _timed = new WeakSet<Element>();

  protected _known = false;

  protected readonly _groups = new Map<Element, SwapGroup>();

  protected readonly _waiting = new Map<Element, SwapGroup>();

  protected readonly _unsent = new Set<Element>();

  protected readonly _arrivals = new Set<Element>();

  protected _entered = 0;

  protected _layoutMotion?: symbol;

  protected _checking = false;

  protected _onIdle: (() => void)[] = [];

  constructor(
    protected readonly _composer: SwapComposer,
    protected readonly _refused: Pick<RefusedProps, "forget" | "report">,
    protected readonly _port: SwapGroupsPort,
  ) {}

  get known(): boolean {
    return this._known;
  }

  get entered(): number {
    return this._entered;
  }

  get waiting(): Element[] {
    return [...this._waiting.keys()];
  }

  earlierWait(lines: readonly (number | undefined)[]): boolean {
    return [...this._waiting.values()].some(({ leftWith }) => leftWith === undefined || leftWith === "no line" || !lines.includes(leftWith));
  }

  note(element: Element, node: ElementNode, env: ReactiveEnv): void {
    const prop = swapPropOf(node);
    if (prop) {
      this._known = true;
      this._props.set(element, { prop, env });
    }
    if (Object.keys(node.props ?? {}).some((name) => TIMES_MOTION.test(name))) {
      this._timed.add(element);
    }
  }

  forgetRefused(): void {
    this._refused.forget();
  }

  leave(element: Element, empties = false): SwapTurn | undefined {
    const holder = element.parent;
    if (!holder || this.valueOf(holder) !== "wait") {
      return undefined;
    }
    const group: SwapGroup = this._groups.get(holder) ?? { holder, turns: new Set(), waiting: new Set(), kept: [], words: [], entries: new Map() };
    this._groups.set(holder, group);
    const turn: Turn = { element, empties };
    group.turns.add(turn);
    return {
      ended: (work) => this.turnEnded(group, turn, work),
      claimed: (claimed) => {
        turn.claimed = claimed;
      },
      taken: () => {
        group.turns.delete(turn);
        if (this._groups.get(holder) === group && !this.leaving(group)) {
          this.checkSoon();
        }
      },
    };
  }

  pagesWait(stream: Element): boolean {
    return this.valueOf(stream) === "wait";
  }

  holdsBack(element: Element): boolean {
    return element.parent !== null && this.valueOf(element.parent) === "wait";
  }

  still(element: Element): boolean {
    return (
      this.holdsBack(element) &&
      !this.isTimed(element) &&
      !hasFiniteHideMotion(this._port.styles(), [...new Set(namesWithin(element))], namesAround(element.parent))
    );
  }

  arrive(elements: readonly Element[]): void {
    if (this._known) {
      elements.forEach((element) => this._arrivals.add(element));
    }
  }

  release(element: Element): boolean {
    this._arrivals.delete(element);
    const group = this._waiting.get(element);
    if (!group) {
      return false;
    }
    group.waiting.delete(element);
    this._waiting.delete(element);
    this._unsent.delete(element);
    const within = (id: string) => madeWithin(this._port.find(id), element);
    group.kept = group.kept.filter(({ message }) => {
      const ids = this.idsOf(message);
      return !(ids.length > 0 && ids.every(within)) || this.drop(message);
    });
    for (const { beat, writes } of group.words) {
      for (const write of writes.filter((each) => this.idsOf(each).every(within))) {
        writes.splice(writes.indexOf(write), 1);
        beat.held = beat.held.filter((held) => held !== write);
      }
    }
    if (this._port.attached(element)) {
      this.mark(element, null);
    }
    this.noteIdle();
    return true;
  }

  afterEntry(element: Element, work: () => void): boolean {
    this.groupOf(element)?.entries.set(element, work);
    return this.waits(element);
  }

  waits(element: Element): boolean {
    return this.groupOf(element) !== undefined;
  }

  waitsWith(element: Element): object | undefined {
    return this.groupOf(element);
  }

  leavers(): Element[] {
    return [...this._groups.values()].flatMap(({ holder, turns }) =>
      [...turns].flatMap((turn) => (this.live(turn) ? [turn.empties ? turn.element : holder] : [])),
    );
  }

  hold(): void {
    if (this._groups.size === 0) {
      return;
    }
    for (const { turns } of this._groups.values()) {
      for (const turn of [...turns].filter((each) => !this.live(each))) {
        turns.delete(turn);
        this.unmark(turn);
      }
    }
    for (const element of this._arrivals) {
      const group = element.parent ? this._groups.get(element.parent) : undefined;
      if (!group || !this.leaving(group) || this._waiting.has(element) || !this._port.attached(element)) {
        continue;
      }
      if ([...group.turns].some((turn) => turn.element === element)) {
        continue;
      }
      group.waiting.add(element);
      this._waiting.set(element, group);
      this._unsent.add(element);
      this.mark(element, "waiting");
    }
    if ([...this._groups.values()].some((group) => !this.leaving(group))) {
      this.checkSoon();
    }
  }

  sent(number?: number): void {
    this._arrivals.clear();
    for (const element of this._unsent) {
      const group = this._waiting.get(element)!;
      group.number = number ?? group.number;
    }
    for (const group of this._groups.values()) {
      group.leftWith ??= number ?? "no line";
    }
    this._unsent.clear();
  }

  keep(messages: readonly IMessage[], beat?: BeatWait): IMessage[] {
    return this._waiting.size === 0 ? [...messages] : messages.filter((message) => !this.keeps(message, beat));
  }

  keeps(message: IMessage, beat?: BeatWait): boolean {
    if (this._waiting.size === 0) {
      return false;
    }
    if (!isWrite(message)) {
      const ids = motionIds(message);
      const groups = new Set(ids.map((id) => this.groupAt(id)));
      const [group] = groups;
      if (groups.size !== 1 || !group) {
        return false;
      }
      this.take(group, message);
      return true;
    }
    const { elements } = message.params;
    if (!elements || (beat?.held.includes(message) && WriteImageMessage.type.isRequest(message as RequestMessage))) {
      return false;
    }
    const inside = new Map<SwapGroup, string[]>();
    const outside: string[] = [];
    for (const id of elements) {
      const group = this.groupAt(id);
      if (group) {
        inside.set(group, [...(inside.get(group) ?? []), id]);
      } else {
        outside.push(id);
      }
    }
    const parts = [...inside];
    const whole = outside.length === 0 ? parts.pop() : undefined;
    for (const [group, ids] of parts) {
      this.take(group, this._composer.splitWrite(message, ids, beat), beat);
    }
    if (whole) {
      this.take(whole[0], message, beat);
    }
    return whole !== undefined;
  }

  keptPictures(): IMessage[] {
    return [...this._groups.values()].flatMap(({ kept }) =>
      kept.flatMap(({ message }) => (WriteImageMessage.type.isRequest(message as RequestMessage) ? [message] : [])),
    );
  }

  holdsWords(beat: BeatWait): boolean {
    return [...this._groups.values()].some(({ words }) => words.some((each) => each.beat === beat));
  }

  idle(): Promise<void> | undefined {
    return this._waiting.size === 0 ? undefined : new Promise((resolve) => this._onIdle.push(resolve));
  }

  settle(): void {
    const groups = [...this._groups.values()];
    this._arrivals.clear();
    if (this._layoutMotion) {
      this._layoutMotion = undefined;
      this._composer.settleGroup(() => [LayoutMotionMessage.type.request({ settle: true })]);
    }
    for (const group of groups) {
      const waiting = this.close(group);
      this._composer.settleGroup(() => {
        this.runWorks(group);
        waiting.forEach((element) => this.mark(element, null));
        group.words.forEach(({ enter }) => enter(false));
        return group.kept.flatMap(({ message }) => this.settledWrite(message));
      });
      if (this._composer.composing) {
        waiting.forEach((element) => this.mark(element, null));
      }
    }
    this.noteIdle();
  }

  forget(): void {
    for (const group of [...this._groups.values()]) {
      this.close(group);
      group.kept.forEach(({ message }) => this.drop(message));
      group.words.forEach(({ enter }) => enter(false));
    }
    this._arrivals.clear();
    this._layoutMotion = undefined;
    this.noteIdle();
  }

  protected valueOf(holder: Element): SwapValue {
    const noted = this._props.get(holder);
    if (!noted) {
      return "together";
    }
    const { prop, env } = noted;
    if (prop.kind === "literal") {
      return isSwapValue(prop.value) ? prop.value : "together";
    }
    const { value, failed } = this._port.read(prop, env);
    const got = readsAsUnwritten(value) ? "" : this._port.text(value);
    if (isSwapValue(got)) {
      return got;
    }
    if (failed || got !== "") {
      this._refused.report(holder.id, failed ? UNREAD_SWAP : refusedSwap(got), prop);
    }
    return "together";
  }

  protected isTimed(element: Element): boolean {
    return this._timed.has(element) || element.children.some((child) => this.isTimed(child));
  }

  protected live({ element, empties }: Turn): boolean {
    return !empties || this._port.losesContent(element);
  }

  protected leaving({ turns }: SwapGroup): boolean {
    return [...turns].some((turn) => !turn.work && !turn.claimed && this.live(turn));
  }

  protected turnEnded(group: SwapGroup, turn: Turn, work: () => void): void {
    if (this._groups.get(group.holder) !== group || !group.turns.has(turn)) {
      work();
      return;
    }
    turn.work = work;
    if (this.leaving(group)) {
      this._composer.enterGroup(() => {
        turn.gone = true;
        this.mark(turn.element, "gone");
        return [];
      }, this._port.shownNow(), group.number);
    } else {
      this.enter(group);
    }
  }

  protected checkSoon(): void {
    if (this._checking) {
      return;
    }
    this._checking = true;
    queueMicrotask(() => {
      this._checking = false;
      for (const group of [...this._groups.values()]) {
        if (!this.leaving(group)) {
          this.enter(group);
        }
      }
    });
  }

  protected enter(group: SwapGroup): void {
    const unsent = [...group.waiting].filter((element) => this._unsent.has(element));
    const waiting = this.close(group).filter((element) => !unsent.includes(element));
    const outer = this.groupOf(group.holder);
    this._composer.enterGroup(() => {
      this.runWorks(group);
      waiting.forEach((element) => this.mark(element, null));
      if (outer) {
        outer.kept.push(...group.kept);
        outer.words.push(...group.words);
        group.entries.forEach((work, element) => outer.entries.set(element, work));
        group.entries.clear();
        return [];
      }
      const messages = group.kept.map((kept) => this.enteredMessage(kept));
      return [...messages, ...this.layoutMotion(), ...group.words.flatMap(({ enter }) => enter(true)), ...this._composer.holds.entered()];
    }, this._port.shownNow(), group.number, () => this.runEntries(group, unsent));
    this._composer.group.after(() => {
      this.runEntries(group);
      unsent.filter((element) => this._port.attached(element)).forEach((element) => this.mark(element, null));
      this._entered += 1;
      this.noteIdle();
    });
  }

  protected runEntries({ entries }: SwapGroup, later: readonly Element[] = []): void {
    for (const [element, work] of [...entries]) {
      if (!later.some((other) => madeWithin(element, other))) {
        entries.delete(element);
        work();
      }
    }
  }

  protected layoutMotion(): IMessage[] {
    if (!this._port.transitionsLayout()) {
      return [];
    }
    const request = LayoutMotionMessage.type.request({});
    const motion = (this._layoutMotion = Symbol());
    const answer = this._port.wire.expect(request).finally(() => {
      if (this._layoutMotion === motion) {
        this._layoutMotion = undefined;
      }
    });
    this._port.settled(request, answer);
    return [request];
  }

  protected close(group: SwapGroup): Element[] {
    this._groups.delete(group.holder);
    for (const element of group.waiting) {
      this._waiting.delete(element);
      this._unsent.delete(element);
    }
    return [...group.waiting];
  }

  protected runWorks({ turns }: SwapGroup): void {
    for (const turn of turns) {
      turn.work?.();
      this.unmark(turn);
    }
  }

  protected unmark({ element, empties, gone }: Turn): void {
    if (empties && gone) {
      this.mark(element, null);
    }
  }

  protected noteIdle(): void {
    if (this._waiting.size === 0) {
      this._onIdle.splice(0).forEach((resolve) => resolve());
    }
  }

  protected mark(element: Element, state: "waiting" | "gone" | null): void {
    this._port.update(element, { attributes: { [SWAP_STATE_ATTRIBUTE]: state } });
  }

  protected take(group: SwapGroup, message: IMessage, beat?: BeatWait): void {
    if (!beat?.held.includes(message)) {
      group.kept.push({ message, lag: this._port.settledStoryLag() });
      return;
    }
    this._composer.noteEntry(message, this.idsOf(message).flatMap((id) => this._port.find(id) ?? []));
    const known = group.words.find((words) => words.beat === beat);
    if (known) {
      known.writes.push(message);
    } else {
      const writes = [message];
      group.words.push({ beat, writes, enter: this._composer.holdWords(beat, writes) });
    }
  }

  protected enteredMessage({ message, lag }: KeptMessage): IMessage {
    if (!isWrite(message) || message.params.time === undefined) {
      return message;
    }
    const time = Math.max(message.params.time + this._port.settledStoryLag() - lag, this._port.shownNow());
    return { ...message, params: { ...message.params, time } } as IMessage;
  }

  protected settledWrite(message: IMessage): IMessage[] {
    if (!isWrite(message)) {
      this.drop(message);
      return [];
    }
    if (WriteTextMessage.type.isRequest(message as RequestMessage)) {
      return [wholeWrite(message as RequestMessage<string, WriteTextParams>)];
    }
    const { time: _time, ...params } = message.params;
    return [{ ...message, params: { ...params, instant: true } } as IMessage];
  }

  protected drop(message: IMessage): false {
    if (!isWrite(message)) {
      this._port.wire.cancel((message as RequestMessage).id, {
        code: SUPERSEDED,
        message: "what it would have moved did not come in",
      });
    }
    return false;
  }

  protected idsOf(message: IMessage): string[] {
    return isWrite(message) ? (message.params.elements ?? []) : motionIds(message);
  }

  protected groupAt(id: string): SwapGroup | undefined {
    const element = this._port.find(id);
    return element && this.groupOf(element);
  }

  protected groupOf(element: Element): SwapGroup | undefined {
    for (let at: Element | null = element; at; at = at.parent) {
      const group = this._waiting.get(at);
      if (group) {
        return group;
      }
    }
    return undefined;
  }
}
