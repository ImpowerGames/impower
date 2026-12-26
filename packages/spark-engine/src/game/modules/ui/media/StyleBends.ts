import type { Element } from "../classes/helpers/Element";
import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { StyleBendsParams } from "../classes/messages/StyleBendsMessage";
import type { StyleImageParams } from "../classes/messages/StyleImageMessage";
import type { StyleImageRecord } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";
import type { MotionPhase } from "../types/OwnedMotion";
import { StyleChoices, type StyleChoiceImages } from "./StyleChoices";
import type { LineBeat, PresenceBlock, StyleBend, StyleBendPort } from "./StyleImagePort";

export interface StyleBendImages extends StyleChoiceImages {
  applyStyleImage(element: Element, picture: string, settled?: boolean, transient?: boolean, beat?: number): Promise<void> | undefined;
  departStyleImage(element: Element, picture: string, before: ImageState[], beat?: number): Promise<void> | undefined;
  departsFrom(element: Element, record: StyleImageRecord | undefined): ImageState[];
  notePlayed(element: Element, picture: string, transient: boolean, held: ImageState[] | undefined): void;
  noteReported(element: Element, picture: string): void;
  noteStart(element: Element, picture: string): void;
  recordOf(element: Element): StyleImageRecord | undefined;
  styleImageElementsIn(roots: readonly Element[]): Element[];
  writeStyleImageNow(element: Element, picture: string): void;
}

export class StyleBends<B extends LineBeat> {
  protected _open = new Map<number, StyleBend<B>>();

  protected _serial = 0;

  protected _latest = new WeakMap<Element, { bend: number; reported: boolean }>();

  protected readonly _choices: StyleChoices;

  constructor(
    protected readonly _images: StyleBendImages,
    protected readonly _port: StyleBendPort<B>,
  ) {
    this._choices = new StyleChoices(_images, _port);
  }

  forget(): void {
    for (const bend of this._open.values()) {
      bend.settled = true;
      bend.awaiting.clear();
      bend.pending.clear();
    }
    this._open.clear();
    this._latest = new WeakMap();
  }

  awaits(element: Element, beat?: B): boolean {
    return [...this._open.values()].some((bend) => (!beat || this.number(bend) === beat.number) && this.waits(bend, element));
  }

  queue(element: Element, picture: string): boolean {
    for (const bend of this._open.values()) {
      if (this.waits(bend, element)) {
        bend.queued.set(element, picture);
        return true;
      }
    }
    return false;
  }

  own(beat: B, elements: readonly Element[], phase: MotionPhase): void {
    const bend = this.open({ beat, elements: new Set(elements) });
    this._port.own(beat, {
      phase,
      start: () => this.play(bend),
      finish: () => this.close(bend),
      settle: () => this.settle(bend),
    });
  }

  presence(elements: readonly Element[], presence: PresenceMotion, returns: (element: Element) => boolean): StyleBend<B> | undefined {
    const holders = new Set(
      elements.flatMap((root) => {
        const blocks: PresenceBlock[] = presence === "hide" ? ["hide"] : returns(root) ? ["initial", "show", "hide"] : ["initial", "show"];
        return this._images.styleImageElementsIn([root]).filter((element) => {
          const images = this._images.presenceImages(element);
          return blocks.some((block) => images.has(block));
        });
      }),
    );
    return holders.size === 0
      ? undefined
      : this.open({
          elements: holders,
          presence: true,
          ...(presence === "hide" ? { leaving: new Map([...holders].map((holder) => [holder, this._images.recordOf(holder)])) } : {}),
        });
  }

  owned(bend: StyleBend<B>): StyleBend<B> | undefined {
    if (bend.sent || bend.asks) {
      return bend;
    }
    for (const element of bend.elements) {
      if (!this._port.ownsPresence(bend, element)) {
        bend.elements.delete(element);
        bend.awaiting.delete(element);
      }
    }
    if (bend.elements.size > 0) {
      return bend;
    }
    this.close(bend);
    return undefined;
  }

  carried(bend: StyleBend<B>, returns: (element: Element) => boolean): StyleBendsParams {
    const { leaving } = bend;
    return this.sending(
      bend,
      [...bend.elements].map((element) =>
        leaving
          ? this._choices.departure(element, this._images.departsFrom(element, leaving.get(element)))
          : this._choices.arrival(element, returns(element)),
      ),
    );
  }

  async ended(bend: StyleBend<B>): Promise<void> {
    await Promise.all(bend.writes);
    bend.pending.clear();
    if (bend.settled && !bend.leaving) {
      return;
    }
    const passing = bend.leaving ? [] : [...bend.elements].filter((element) => this.shows(bend, element));
    if (passing.length > 0) {
      await this.ask(bend, passing);
      if (bend.settled) {
        return;
      }
    }
    await this.finishQueued(bend);
    this.close(bend);
  }

  asked({ bend: id, element: name }: StyleImageParams): { bend: StyleBend<B>; element: Element } | undefined {
    const bend = id === undefined ? undefined : this._open.get(id);
    const element = bend && [...bend.elements].find((each) => each.id === name);
    return bend && element ? { bend, element } : undefined;
  }

  depart(bend: StyleBend<B>, element: Element, params: StyleImageParams): void {
    bend.awaiting.delete(element);
    if (params.played || !this.reaches(bend, element)) {
      return;
    }
    const before = this._images.departsFrom(element, bend.leaving?.get(element));
    this.follow(bend, element, this._images.departStyleImage(element, params.image, before, this.number(bend)));
  }

  choose(bend: StyleBend<B>, element: Element, { image, played, from }: StyleImageParams): void {
    const latest = this._latest.get(element);
    if (latest?.bend === bend.id) {
      latest.reported = true;
    }
    const asksAgain = Boolean(bend.presence && bend.settled);
    const passes = this.passes(element);
    if (!asksAgain && !(bend.presence && passes)) {
      bend.awaiting.delete(element);
    }
    bend.queued.delete(element);
    if ((latest && latest.bend !== bend.id) || (asksAgain ? !this._port.attached(element) : !this.reaches(bend, element))) {
      return;
    }
    if (!asksAgain && !passes) {
      this._images.noteReported(element, image);
    }
    const held = this._images.heldRecord(element);
    if (played || (held && held.shows !== bend.held.get(element))) {
      this._images.notePlayed(element, image, passes || asksAgain, bend.held.get(element));
      if (this.over(bend) && !asksAgain) {
        this._images.writeStyleImageNow(element, image);
      } else if (!passes || asksAgain) {
        bend.pending.set(element, image);
      }
      return;
    }
    if (from !== undefined) {
      this._images.noteStart(element, from);
    }
    if (!asksAgain) {
      this.apply(bend, element, image, passes);
    }
  }

  settlePresence(bend: StyleBend<B>): void {
    if (bend.settled) {
      return;
    }
    this.settle(bend);
    if (bend.leaving) {
      return;
    }
    if (bend.elements.size === 0) {
      this.close(bend);
      return;
    }
    this._open.set(bend.id, bend);
    void this.ask(bend, [...bend.elements]).then(() => this.close(bend));
  }

  protected open(opened: Pick<StyleBend<B>, "beat" | "elements" | "leaving" | "presence">): StyleBend<B> {
    this._serial += 1;
    const bend: StyleBend<B> = {
      ...opened,
      id: this._serial,
      awaiting: new Set(opened.elements),
      held: new Map(),
      queued: new Map(),
      pending: new Map(),
      moved: new Set(),
      writes: [],
      settled: false,
    };
    this._open.set(bend.id, bend);
    return bend;
  }

  protected close(bend: StyleBend<B>): void {
    this._open.delete(bend.id);
  }

  protected settle(bend: StyleBend<B>): void {
    bend.settled = true;
    bend.elements.forEach((element) => bend.awaiting.delete(element));
    for (const [element, picture] of bend.pending) {
      this._images.writeStyleImageNow(element, picture);
    }
    bend.pending.clear();
    if (!bend.sent) {
      this.close(bend);
    }
  }

  protected sending(bend: StyleBend<B>, choices: StyleBendsParams["choices"]): StyleBendsParams {
    bend.sent = true;
    for (const element of bend.elements) {
      this.supersede(bend, element);
      if (!bend.leaving) {
        this._latest.set(element, { bend: bend.id, reported: false });
      }
      const record = this._images.recordOf(element);
      if (record?.held && record.shows) {
        bend.held.set(element, record.shows);
      }
    }
    return { bend: bend.id, choices };
  }

  protected async play(bend: StyleBend<B>): Promise<string[]> {
    const elements = [...bend.elements].filter((element) => this._port.attached(element));
    const moved = await this._port.bend(this.sending(bend, elements.map((element) => this._choices.line(element, this._latest.get(element)?.reported === false))), bend.beat?.number);
    await this.finishQueued(bend);
    await Promise.all(bend.writes);
    bend.pending.clear();
    this.close(bend);
    return [...new Set([...(moved ?? []), ...bend.moved])];
  }

  protected async finishQueued(bend: StyleBend<B>): Promise<void> {
    for (const element of [...bend.awaiting]) {
      const picture = bend.queued.get(element);
      bend.awaiting.delete(element);
      if (picture !== undefined && !bend.leaving && this.reaches(bend, element)) {
        this._images.noteReported(element, picture);
        this.apply(bend, element, picture);
      }
    }
    await Promise.all(bend.writes);
  }

  protected async ask(bend: StyleBend<B>, elements: readonly Element[]): Promise<void> {
    const { settled } = bend;
    const question = {};
    const asks = (bend.asks ??= new Map<Element, object>());
    for (const element of elements) {
      bend.awaiting.add(element);
      asks.set(element, question);
    }
    const values = (await this._port.sample(elements.map((element) => element.id))) ?? {};
    for (const element of elements.filter((each) => bend.awaiting.has(each) && asks.get(each) === question)) {
      const owned = bend.elements.has(element);
      const picture = Object.hasOwn(values, element.id) ? values[element.id] : bend.queued.get(element);
      bend.awaiting.delete(element);
      bend.queued.delete(element);
      if (picture !== undefined && (owned && !settled ? this.reaches(bend, element) : this._port.attached(element) && !this._port.leaving(element))) {
        this.answer(bend, element, picture, owned);
      }
    }
    await Promise.all(bend.writes);
  }

  protected answer(bend: StyleBend<B>, element: Element, picture: string, owned: boolean): void {
    if (!owned) {
      if (this._latest.get(element)?.reported && !this.passes(element) && !this.departs(element)) {
        this._images.noteReported(element, picture);
        void this._images.applyStyleImage(element, picture, false, false, this._port.beat()?.number);
      }
      return;
    }
    const played = bend.pending.get(element) === picture;
    this.supersede(bend, element);
    this._images.noteReported(element, picture);
    this.apply(bend, element, picture);
    if (bend.settled && played) {
      this._images.writeStyleImageNow(element, picture);
    }
    bend.elements.delete(element);
    const latest = this._latest.get(element);
    if (latest) {
      latest.reported = true;
    }
  }

  protected apply(bend: StyleBend<B>, element: Element, picture: string, passes = false): void {
    const over = this.over(bend);
    const instant = over || (passes && Boolean(bend.presence) && !this._images.presenceImages(element).has("initial"));
    const written = this._images.applyStyleImage(element, picture, instant, passes, this.number(bend));
    if (written && !over && !passes) {
      bend.pending.set(element, picture);
    }
    this.follow(bend, element, written);
  }

  protected follow(bend: StyleBend<B>, element: Element, written: Promise<void> | undefined): void {
    if (written) {
      bend.moved.add(element.id);
      bend.writes.push(written);
    }
  }

  protected supersede(newer: StyleBend<B>, element: Element): void {
    for (const bend of this._open.values()) {
      if (bend === newer || bend.leaving || !(bend.sent || bend.asks) || (!newer.presence && this.shows(bend, element))) {
        continue;
      }
      bend.elements.delete(element);
      bend.pending.delete(element);
      if (!bend.asks) {
        bend.awaiting.delete(element);
        bend.queued.delete(element);
      }
    }
  }

  protected waits(bend: StyleBend<B>, element: Element): boolean {
    return bend.awaiting.has(element) && (!bend.leaving || this._port.ownsPresence(bend, element));
  }

  protected departs(element: Element): boolean {
    return [...this._open.values()].some((bend) => bend.leaving?.has(element) && this._port.ownsPresence(bend, element));
  }

  protected passes(element: Element): boolean {
    return [...this._open.values()].some((bend) => this.shows(bend, element) || (bend.asks && bend.elements.has(element)));
  }

  protected shows(bend: StyleBend<B>, element: Element): boolean {
    return (
      Boolean(bend.presence) &&
      !bend.leaving &&
      !bend.settled &&
      !bend.asks &&
      bend.elements.has(element) &&
      this._images.presenceImages(element).has("show")
    );
  }

  protected number(bend: StyleBend<B>): number | undefined {
    return bend.number ?? bend.beat?.number;
  }

  protected over(bend: StyleBend<B>): boolean {
    return bend.settled || (bend.beat !== undefined && this._port.beat() !== bend.beat);
  }

  protected reaches(bend: StyleBend<B>, element: Element): boolean {
    return (Boolean(bend.leaving) || this._port.attached(element)) && (!bend.presence || (!bend.settled && this._port.ownsPresence(bend, element)));
  }
}
