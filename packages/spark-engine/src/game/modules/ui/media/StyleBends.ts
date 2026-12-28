import type { Element } from "../classes/helpers/Element";
import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { StyleBendsParams } from "../classes/messages/StyleBendsMessage";
import type { StyleBendReport, StyleStanding } from "../classes/messages/StyleImageMessage";
import type { StyleImageRecord } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";
import type { MotionPhase } from "../types/OwnedMotion";
import { StyleChoices, type StyleChoiceImages } from "./StyleChoices";
import type { LineBeat, PresenceBlock, StyleBend, StyleBendPort } from "./StyleImagePort";

export interface StyleBendImages extends StyleChoiceImages {
  applyStyleImage(element: Element, picture: string, settled?: boolean, transient?: boolean, beat?: number): Promise<void> | undefined;
  departStyleImage(element: Element, picture: string, stands: string, beat?: number): Promise<void> | undefined;
  departsFrom(element: Element): ImageState[];
  keepScript(element: Element, picture: string, stands?: string): void;
  notePlayed(element: Element, picture: string, transient: boolean): void;
  noteReported(element: Element, picture: string): void;
  noteStands(element: Element, picture: string, leaves?: boolean): void;
  scriptKeeps(element: Element, picture: string): boolean;
  recordOf(element: Element): StyleImageRecord | undefined;
  styleImageElementsIn(roots: readonly Element[]): Element[];
  writeStyleImageNow(element: Element, picture: string): void;
}

export class StyleBends<B extends LineBeat> {
  protected _open = new Map<number, StyleBend<B>>();

  protected _serial = 0;

  protected _latest = new WeakMap<Element, StyleBend<B>>();

  protected _doubted = new Set<Element>();

  protected _asked = new WeakMap<Element, { shows?: ImageState[] }>();

  protected _named = new WeakMap<Element, string>();

  protected _askScheduled = false;

  protected readonly _choices: StyleChoices;

  constructor(
    protected readonly _images: StyleBendImages,
    protected readonly _port: StyleBendPort<B>,
  ) {
    this._choices = new StyleChoices(_images, _port);
  }

  get moving(): boolean {
    return this._open.size > 0;
  }

  forget(): void {
    for (const bend of this._open.values()) {
      bend.settled = true;
      bend.pending.clear();
    }
    this._open.clear();
    this._latest = new WeakMap();
    this._doubted.clear();
    this._asked = new WeakMap();
    this._named = new WeakMap();
  }

  awaits(element: Element, beat?: B): boolean {
    return this.on(element).some(
      (bend) =>
        (!beat || this.number(bend) === beat.number) &&
        (!bend.sent || bend.awaiting.has(element)) &&
        (!bend.presence || this._port.ownsPresence(bend, element)),
    );
  }

  waits(element: Element): boolean {
    if (this.moves(element, "hide") || (this.moves(element, "show") && !this.passes(element))) {
      this.doubt(element);
      return true;
    }
    if (this._doubted.has(element)) {
      this.askSoon();
      return true;
    }
    return this.awaited(element) || this.on(element).some((bend) => this.arrives(bend) || this.shows(bend, element));
  }

  protected passes(element: Element): boolean {
    return (
      (this._doubted.has(element) && this._images.presenceImages(element).has("show")) ||
      this.on(element).some((bend) => this.arrives(bend) || this.shows(bend, element))
    );
  }

  wrote(element: Element, picture: string): void {
    for (const bend of this.on(element)) {
      if (bend.awaiting.has(element)) {
        bend.wrote.set(element, picture);
      }
    }
  }

  own(beat: B, elements: readonly Element[], phase: MotionPhase, together = false): void {
    const bend = this.open({ beat, elements: new Set(elements) });
    this._port.own(beat, {
      phase,
      ...(together ? { together } : {}),
      start: () => this.play(bend),
      finish: () => void this.end(bend),
      settle: () => {
        this.settle(bend);
        if (!bend.sent) {
          void this.end(bend);
        }
      },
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
          ...(presence === "hide" ? { leaving: new Map([...holders].map((holder) => [holder, this.leavingFrom(holder, elements)])) } : {}),
        });
  }

  owned(bend: StyleBend<B>): StyleBend<B> | undefined {
    const lost = [...bend.elements].filter((element) => !this._port.ownsPresence(bend, element));
    for (const element of lost) {
      bend.elements.delete(element);
      this.doubt(element);
    }
    if (bend.elements.size === 0) {
      this._open.delete(bend.id);
    }
    return bend.elements.size > 0 ? bend : undefined;
  }

  carried(bend: StyleBend<B>, returns: (element: Element) => boolean): StyleBendsParams {
    const { leaving } = bend;
    return this.sending(
      bend,
      [...bend.elements].map((element) =>
        leaving
          ? this._choices.departure(element, leaving.get(element))
          : this._choices.arrival(element, returns(element)),
      ),
    );
  }

  async ended(bend: StyleBend<B>): Promise<void> {
    await Promise.all(bend.writes);
    bend.pending.clear();
    if (this._open.has(bend.id)) {
      this.doubtPresence(bend, false);
      await this.end(bend);
    }
  }

  receive({ bend: id, element: name, ...reported }: StyleBendReport): void {
    const bend = this._open.get(id);
    const element = bend && [...bend.elements].find((each) => each.id === name);
    if (!bend || !element) {
      return;
    }
    bend.awaiting.delete(element);
    if (bend.settles.has(element)) {
      this.noteNamed(element, reported.image);
    }
    const standing = { ...reported, stands: bend.wrote.get(element) ?? reported.stands };
    const lost = bend.presence ? !this._port.ownsPresence(bend, element) : this._port.moves(element, "hide");
    if (lost || this._latest.get(element) !== bend) {
      this.doubt(element);
    } else if (bend.leaving) {
      this.depart(bend, element, standing);
    } else if (this._port.attached(element) && !this._port.leaving(element)) {
      this.choose(bend, element, standing);
    }
  }

  settlePresence(bends: Iterable<StyleBend<B>>): () => void {
    const settled = [...new Set(bends)].filter((bend) => this._open.has(bend.id));
    settled.forEach((bend) => this.doubtPresence(bend, true));
    return () => {
      for (const bend of settled) {
        this.settle(bend);
        this._open.delete(bend.id);
      }
      void this.ask();
    };
  }

  protected leavingFrom(element: Element, roots: readonly Element[]): ImageState[] | undefined {
    const hidden = !roots.includes(element) && this._port.empty(element) && this._images.heldRecord(element);
    return hidden ? undefined : this._images.departsFrom(element);
  }

  unsure(element: Element): boolean {
    return this._doubted.has(element) || this.awaited(element);
  }

  named(element: Element): string | undefined {
    return this._named.get(element);
  }

  noteNamed(element: Element, picture: string): void {
    this._named.set(element, picture);
    const held = this._images.heldRecord(element);
    if (held) {
      held.wrote ??= picture;
    }
  }

  forgetNamed(element: Element): void {
    this._named.delete(element);
    this._open.forEach((bend) => bend.settles.delete(element));
  }

  askSoon(): void {
    if (this._doubted.size === 0 || this._askScheduled) {
      return;
    }
    this._askScheduled = true;
    queueMicrotask(() =>
      this._port.afterSent(() => {
        this._askScheduled = false;
        void this.ask();
      }),
    );
  }

  protected doubt(element: Element): void {
    this._doubted.add(element);
    this._asked.delete(element);
    this.askSoon();
  }

  protected doubtPresence(bend: StyleBend<B>, settles: boolean): void {
    for (const element of bend.elements) {
      const passed = bend.leaving ? !this._port.ownsPresence(bend, element) : (settles && !bend.sent) || this.shows(bend, element);
      if (passed || bend.awaiting.has(element)) {
        this.doubt(element);
      }
    }
  }

  protected depart(bend: StyleBend<B>, element: Element, { image, stands }: StyleStanding): void {
    if (!bend.leaving?.get(element)) {
      return;
    }
    const written = this._images.departStyleImage(element, image, stands, this.number(bend));
    if (this._images.heldRecord(element)) {
      this.doubt(element);
    } else if (!this._port.leaving(element)) {
      this._images.noteStands(element, written ? image : stands, true);
    }
    this.follow(bend, element, written);
  }

  protected choose(bend: StyleBend<B>, element: Element, { image, stands, drew }: Omit<StyleBendReport, "bend" | "element">): void {
    const passes = this.passes(element);
    if (!passes) {
      this._images.noteReported(element, image);
    }
    const held = this._images.heldRecord(element);
    const later = held !== undefined && (held.shows !== bend.held.get(element) || this._port.scriptWaits(element));
    if (later) {
      this.doubt(element);
    }
    if (later || (held && !drew && this._images.scriptKeeps(element, image))) {
      if (!passes) {
        this._images.keepScript(element, image, later ? undefined : stands);
      }
      return;
    }
    this.take(bend, element, { image, stands, drew }, this.over(bend), passes);
  }

  protected open(opened: Pick<StyleBend<B>, "beat" | "elements" | "leaving" | "presence">): StyleBend<B> {
    this._serial += 1;
    const bend: StyleBend<B> = {
      ...opened,
      id: this._serial,
      awaiting: new Set(),
      held: new Map(),
      wrote: new Map(),
      pending: new Map(),
      moved: new Set(),
      settles: new Set(),
      writes: [],
      settled: false,
    };
    this._open.set(bend.id, bend);
    bend.elements.forEach((element) => this._asked.delete(element));
    return bend;
  }

  protected settle(bend: StyleBend<B>): void {
    bend.settled = true;
    for (const [element, picture] of bend.pending) {
      if (this._latest.get(element) === bend) {
        this._images.writeStyleImageNow(element, picture);
      }
    }
    bend.pending.clear();
  }

  protected sending(bend: StyleBend<B>, choices: StyleBendsParams["choices"]): StyleBendsParams {
    bend.sent = true;
    for (const element of bend.elements) {
      bend.awaiting.add(element);
      this._latest.set(element, bend);
      if (!bend.presence && !this.moves(element, "hide", "show", "initial")) {
        bend.settles.add(element);
      }
      const record = this._images.recordOf(element);
      if (record?.held && record.shows) {
        bend.held.set(element, record.shows);
      }
    }
    return { bend: bend.id, choices };
  }

  protected async play(bend: StyleBend<B>): Promise<string[]> {
    for (const element of bend.elements) {
      if (!this._port.attached(element)) {
        bend.elements.delete(element);
      }
    }
    const choices = [...bend.elements].map((element) => this._choices.line(element, this._doubted.has(element) || this.awaited(element)));
    const moved = await this._port.bend(this.sending(bend, choices), bend.beat?.number);
    await Promise.all(bend.writes);
    bend.pending.clear();
    void this.end(bend);
    return [...new Set([...(moved ?? []), ...bend.moved])];
  }

  protected async end(bend: StyleBend<B>): Promise<void> {
    if (bend.asks || !this._open.has(bend.id)) {
      return;
    }
    bend.asks = true;
    (bend.sent ? bend.awaiting : bend.elements).forEach((element) => this.doubt(element));
    await this.ask(bend);
    await Promise.all(bend.writes);
    this._open.delete(bend.id);
  }

  async ask(bend?: StyleBend<B>): Promise<void> {
    if (this._port.composing()) {
      this.askSoon();
      return;
    }
    for (const element of this._doubted) {
      if (!this._port.attached(element) || this._port.leaving(element)) {
        this._doubted.delete(element);
      }
    }
    const questions = [...this._doubted]
      .filter((element) => !this._asked.has(element) && this.settles(element))
      .map((element) => ({ element, question: this._port.scriptWaits(element) ? {} : { shows: this._images.recordOf(element)?.shows } }));
    if (questions.length === 0) {
      return;
    }
    questions.forEach(({ element, question }) => this._asked.set(element, question));
    const answers = await this._port.sample(questions.map(({ element }) => element.id));
    for (const { element, question } of questions) {
      if (this._asked.get(element) !== question) {
        continue;
      }
      this._asked.delete(element);
      if (!answers || !this.settles(element)) {
        continue;
      }
      this._doubted.delete(element);
      const answer = answers[element.id];
      if (answer) {
        this.answer(element, answer, question.shows, bend);
      }
    }
  }

  protected answer(element: Element, standing: StyleStanding, shows: ImageState[] | undefined, bend: StyleBend<B> | undefined): void {
    const held = this._images.heldRecord(element);
    const later = held !== undefined && held.shows !== shows;
    this._images.noteReported(element, standing.image);
    if (this._images.scriptKeeps(element, standing.image)) {
      this._images.keepScript(element, standing.image, later ? undefined : standing.stands);
    } else if (later) {
      this.doubt(element);
    } else {
      this.take(bend, element, standing, !bend || bend.settled || standing.stands === standing.image);
    }
  }

  protected take(
    bend: StyleBend<B> | undefined,
    element: Element,
    { image, stands, drew }: StyleStanding & Pick<StyleBendReport, "drew">,
    over: boolean,
    passes = false,
  ): void {
    const hidden = image !== "" && !drew && this._port.empty(element);
    if (stands === image && !hidden) {
      this._images.notePlayed(element, image, passes);
      if (over) {
        this._images.writeStyleImageNow(element, image);
      } else if (!passes) {
        bend?.pending.set(element, image);
      }
      return;
    }
    this._images.noteStands(element, hidden ? "" : stands, !image);
    const instant = over || (passes && Boolean(bend?.presence) && !this._images.presenceImages(element).has("initial"));
    const written = this._images.applyStyleImage(element, image, instant, passes, bend && this.number(bend));
    if (written && !over && !passes) {
      bend?.pending.set(element, image);
    }
    this.follow(bend, element, written);
  }

  protected follow(bend: StyleBend<B> | undefined, element: Element, written: Promise<void> | undefined): void {
    if (bend && written) {
      bend.moved.add(element.id);
      bend.writes.push(written);
    }
  }

  protected on(element: Element): StyleBend<B>[] {
    return [...this._open.values()].filter((bend) => !bend.asks && bend.elements.has(element));
  }

  protected awaited(element: Element): boolean {
    return this.on(element).some((bend) => bend.awaiting.has(element));
  }

  protected settles(element: Element): boolean {
    const moves = this._port.moves(element, "hide") || this.moves(element, "show", "initial");
    return !moves && this.on(element).length === 0 && this._port.attached(element) && !this._port.leaving(element);
  }

  protected moves(element: Element, ...blocks: PresenceBlock[]): boolean {
    const images = this._images.presenceImages(element);
    return blocks.some((block) => images.has(block) && this._port.moves(element, block === "hide" ? "hide" : "show"));
  }

  protected arrives(bend: StyleBend<B>): boolean {
    return Boolean(bend.presence) && !bend.leaving && !bend.sent;
  }

  protected shows(bend: StyleBend<B>, element: Element): boolean {
    return Boolean(bend.presence) && !bend.leaving && this._images.presenceImages(element).has("show");
  }

  protected number(bend: StyleBend<B>): number | undefined {
    return bend.number ?? bend.beat?.number;
  }

  protected over(bend: StyleBend<B>): boolean {
    return bend.settled || (bend.beat !== undefined && this._port.beat() !== bend.beat);
  }
}
