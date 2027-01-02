import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { SUPERSEDED } from "../../../core/classes/Connection";
import { SWAP_STATE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { Element } from "../classes/helpers/Element";
import { AnimateElementsMessage } from "../classes/messages/AnimateElementsMessage";
import { BatchElementsMessage, type BatchElementsParams } from "../classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../classes/messages/BeginReconcileMessage";
import { DestroyElementMessage } from "../classes/messages/DestroyElementMessage";
import { LayoutMotionMessage } from "../classes/messages/LayoutMotionMessage";
import { ObserveElementMessage } from "../classes/messages/ObserveElementMessage";
import { PresenceElementsMessage } from "../classes/messages/PresenceElementsMessage";
import { ShowingMessage } from "../classes/messages/ShowingMessage";
import { SpeechMessage } from "../classes/messages/SpeechMessage";
import type { WaitingText } from "../classes/messages/StartWordsMessage";
import { StyleBendsMessage } from "../classes/messages/StyleBendsMessage";
import { StyleImagesMessage } from "../classes/messages/StyleImagesMessage";
import { UnobserveElementMessage } from "../classes/messages/UnobserveElementMessage";
import { UpdateElementMessage } from "../classes/messages/UpdateElementMessage";
import { WriteImageMessage, type WriteImageParams } from "../classes/messages/WriteImageMessage";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { StyleImageController } from "../media/StyleImageController";
import type { UIStateStore } from "../state/UIStateStore";
import type { OwnedMotion } from "../types/OwnedMotion";
import type { StandingScreen } from "../types/StandingScreen";
import { openingOnly } from "../utils/lineClock";
import { dropsPage, leavingIds, LineStart } from "../utils/togetherMotions";
import type { ComposePort } from "./ComposePort";
import type { BeatWait, Composition, CompositionKind, TakenMessage } from "./Composition";
import { carriedBends, type SettledPictures } from "./SettledPictures";
import { GroupTurn } from "./GroupTurn";
import { LeftWrites } from "./LeftWrites";
import { ShowingMarks } from "./ShowingMarks";
import { WaitHolds } from "./WaitHolds";
import { WordWaits } from "./WordWaits";

export interface EndComposeOptions {
  time?: number;
  sweep?: boolean;
  swap?: boolean;
  after?: string[];
}

export class BeatComposer {
  protected _uiBatch: IMessage[] = [];

  protected _uiBatchScheduled = false;

  protected _alone?: IMessage[];

  protected _compose?: Composition;

  protected _mountOwners = new Map<Promise<void>, Composition>();

  protected _realizationChange?: { promise: Promise<void>; resolve: () => void };

  protected _uiOps = 0;

  protected _exitReports = new WeakMap<IMessage, Promise<unknown>>();

  protected _beatSerial = 0;

  protected _beatTimed = new WeakSet<IMessage>();

  protected readonly _unasked = new WeakSet<IMessage>();

  protected readonly _named = new WeakSet<IMessage>();

  protected _beatRemovals = false;

  readonly group = new GroupTurn();

  protected readonly _marks: ShowingMarks;

  protected readonly _words: WordWaits;

  readonly holds: WaitHolds;

  protected readonly _left = new LeftWrites();

  constructor(
    protected readonly _store: UIStateStore,
    catalog: Pick<LayoutCatalog, "showingWatched" | "lineWatched">,
    protected readonly _styleImages: Pick<
      StyleImageController<BeatWait>,
      "registerStyleBends" | "styleImageElements" | "unreportedStyleElements"
    >,
    protected readonly _pictures: Pick<SettledPictures, "afterBeat" | "now">,
    protected readonly _port: ComposePort,
  ) {
    this._marks = new ShowingMarks(_store, catalog, _port);
    this._words = new WordWaits({
      mayResize: _port.mayResize,
      resizesOnArrival: _port.resizesOnArrival,
      settledStoryLag: _port.settledStoryLag,
      removedIds: _port.removedIds,
      inside: _port.inside,
      expect: (request) => _port.wire.expect(request),
    });
    this.holds = new WaitHolds({
      waits: (element) => _port.swaps().waits(element),
      settledStoryLag: _port.settledStoryLag,
      now: () => _port.context()?.system.now() ?? 0,
      ask: (until) => this._words.askEnd(until),
    });
  }

  get ops(): number {
    return this._uiOps;
  }

  get composing(): boolean {
    return this._compose !== undefined;
  }

  get kind(): CompositionKind | undefined {
    return this._compose?.kind;
  }

  get turning(): boolean {
    return this._compose?.turning === true;
  }

  get heldForBeat(): boolean {
    return this._compose?.heldForBeat === true;
  }

  get mounting(): boolean {
    return this._mountOwners.size > 0;
  }

  get grouping(): boolean {
    return this.group.open;
  }

  holdStarted(element: Element, beat: BeatWait): void {
    const messages = this.holds.started(element);
    if (messages.length > 0) {
      this.sendBatch({ messages }, beat.number);
    }
  }

  noteOp(): void {
    this._uiOps += 1;
  }

  startBeat(): number {
    this._beatSerial += 1;
    return this._beatSerial;
  }

  enqueue(msg: IMessage): void {
    if (this._port.replaying()) {
      return;
    }
    this._uiBatch.push(msg);
    this.schedule();
  }

  addToBatch(msg: IMessage): void {
    this._uiBatch.push(msg);
  }

  schedule(): void {
    if (!this._uiBatchScheduled) {
      this._uiBatchScheduled = true;
      queueMicrotask(() => this.flush());
    }
  }

  ask<R>(request: RequestMessage<string, unknown, R>): Promise<R> {
    this.noteMarks();
    const answered = this._port.wire.expect<R>(request);
    this.enqueue(request);
    return answered;
  }

  flush(lineMarks = true, composing = false): void {
    this._uiBatchScheduled = false;
    if (this._alone) {
      this._alone.push(...this._uiBatch.splice(0));
      return;
    }
    this.noteMarks(lineMarks, composing);
    if (this._uiBatch.length === 0) {
      return;
    }
    if (this._compose) {
      this.emit(this.directBatch(this.takeBatch()));
      return;
    }
    const swaps = this._port.swaps();
    const messages = swaps.keep(this.takeBatch());
    swaps.sent();
    if (messages.length > 0) {
      this.emit(this.directBatch(messages));
    }
  }

  sendAlone(work: () => void): void {
    const sent = this.collect(work);
    if (sent.length > 0) {
      this._port.wire.send(
        this.directBatch(
          sent.map((m) => ({ ...m, params: { ...(m as { params?: object }).params, retired: true } }) as IMessage),
        ),
      );
    }
  }

  enterGroup(work: () => IMessage[], time: number, number = this.startBeat(), entered: () => void = () => {}): void {
    const enter = () => {
      const messages = work();
      this._uiBatch.push(...messages);
      this.flush();
      entered();
      this.flush();
    };
    if (this.group.open) {
      enter();
      return;
    }
    const sent = this.collect(() => this.group.run(enter));
    this.noteShowing();
    sent.push(...this.takeBatch());
    if (sent.length > 0) {
      this._uiOps += 1;
      this.sendBatch({ messages: sent, time, ...this.openingPictures(sent) }, number);
    }
    this.group.runFollowers();
  }

  settleGroup(work: () => IMessage[]): void {
    this.flush();
    const messages = work();
    this._uiBatch.push(...messages);
    this.sendRetired(true, this.openingPictures(messages));
  }

  sendRetired(names: boolean, pictures: Pick<BatchElementsParams, "openingPictures"> = {}): void {
    if (this._alone) {
      this._alone.push(...this.takeBatch());
      return;
    }
    if (names) {
      this.noteShowing(true);
    }
    const messages = this.takeBatch();
    if (messages.length > 0) {
      const batch = this.directBatch(messages, pictures);
      if (this._beatRemovals) {
        this.emit(batch);
      } else {
        this._uiOps += 1;
        this._port.wire.send(batch);
      }
    }
  }

  sendBend<R>(request: RequestMessage<string, unknown, R>, beat = this.startBeat()): Promise<R> {
    this._uiOps += 1;
    const answered = this._port.wire.expect<R>(request);
    this.sendBatch({ messages: [request] }, beat);
    return answered;
  }

  sendBatch(params: Omit<BatchElementsParams, "beat">, beat: number): void {
    const swaps = this._port.swaps();
    const messages = swaps.keep(params.messages);
    const pictures = swaps.keptPictures().filter((message) => !this._named.has(message));
    pictures.forEach((message) => this._named.add(message));
    const waitsForPictures = [...(params.waitsForPictures ?? []), ...structuredClone(pictures)];
    if (messages.length > 0 || params.messages.length === 0 || pictures.length > 0) {
      this._port.wire.send(
        BatchElementsMessage.type.notification({ ...params, messages, beat, ...(waitsForPictures.length > 0 ? { waitsForPictures } : {}) }),
      );
    }
  }

  take(msg: IMessage): TakenMessage | undefined {
    this._uiOps += 1;
    this._words.noteSent(msg);
    if (this._alone) {
      this._alone.push(msg);
      return { by: "alone" };
    }
    const c = this._compose;
    return c ? this.capture(c, msg) : this.keepDirect(msg);
  }

  onBeat<T extends IMessage>(msg: T, timed: boolean): T {
    if (timed) {
      this._beatTimed.add(msg);
    }
    return msg;
  }

  noteWaiting(write: IMessage, elements: readonly Element[], text: Omit<WaitingText, "elements">): void {
    this._words.note(write, elements, text);
  }

  noteUnasked(write: IMessage): void {
    this._unasked.add(write);
  }

  holdUnasked(write: IMessage, beat: BeatWait): void {
    if (this._unasked.has(write) && !beat.started) {
      beat.held.push(write);
    }
  }

  entersLater(elements: readonly Element[]): boolean {
    return this.turning || this._words.entersLater(elements, this.composingBeat()?.staged);
  }

  waitingText(write: IMessage): WaitingText | undefined {
    return this._words.textOf(write);
  }

  noteEntry(write: IMessage, elements: readonly Element[]): void {
    if (!this._words.textOf(write) && !this._unasked.has(write)) {
      this._words.note(write, elements, { waits: "resize", until: [] });
    }
  }

  splitWrite(write: IMessage, ids: readonly string[], beat?: BeatWait): IMessage {
    const written = write as RequestMessage<string, WriteTextParams & WriteImageParams>;
    const { reportsExit: _reportsExit, ...params } = written.params;
    const inside = { ...params, elements: [...ids] };
    const part = WriteTextMessage.type.isRequest(written) ? WriteTextMessage.type.request(inside) : WriteImageMessage.type.request(inside);
    if (this._named.has(write)) {
      this._named.add(part);
    }
    if (this._unasked.has(write)) {
      this._unasked.add(part);
    }
    written.params = { ...written.params, elements: written.params.elements!.filter((id) => !ids.includes(id)) };
    this._words.split(write, part, ids);
    if (beat?.held.includes(write)) {
      beat.held.push(part);
    }
    return part;
  }

  holdWords(beat: BeatWait, writes: readonly IMessage[]): (enteredAt?: number) => IMessage[] {
    const ask = this._words.awaitEntry(beat, writes);
    return (enteredAt) => {
      const current = enteredAt !== undefined && this._port.beat() === beat && !beat.started;
      const entered = current ? writes.filter((write) => beat.held.includes(write)) : [];
      const unasked = entered.filter((write) => this._unasked.has(write));
      const asked = entered.filter((write) => !unasked.includes(write));
      const line = beat.time + this._port.settledStoryLag() - beat.lag;
      const time = Math.max(line, enteredAt ?? line);
      beat.held = beat.held.filter((write) => !unasked.includes(write));
      const question = ask(asked, line, unasked.length > 0 ? time : undefined);
      const written = unasked.map((write) => {
        const request = write as RequestMessage<string, WriteTextParams>;
        return { ...request, params: { ...request.params, time } };
      });
      const held = asked.map((write) => this.heldWrite(write as RequestMessage<string, WriteTextParams>));
      return [...written, ...held, ...(question ? [question] : [])];
    };
  }

  entersWithWords(beat: BeatWait): boolean {
    return this._words.entersWithWords(beat);
  }

  enterWithWords(beat: BeatWait, start: () => void, line: number, time: number): void {
    this.enterGroup(() => {
      start();
      return [this._words.askWithEntry(beat, line)];
    }, time, beat.number);
  }

  askEntered(beat: BeatWait, line: number): void {
    const ask = this._words.askEntered(beat, line);
    if (ask) {
      this.flush();
      this.afterSent(() => this.sendBatch({ messages: [ask] }, beat.number));
    }
  }

  leave(messages: readonly IMessage[]): void {
    this._left.add(messages);
  }

  dropLeftPictures(target: string, from: number): (string | number)[] {
    return this._left.dropPictures(target, from);
  }

  exitReport(request: IMessage): Promise<unknown> | undefined {
    return this._exitReports.get(request);
  }

  whileRemoving(work: () => void): void {
    this._beatRemovals = true;
    try {
      work();
    } finally {
      this._beatRemovals = false;
    }
  }

  begin(kind: CompositionKind = "beat", number?: number): boolean {
    if (!this._port.context()?.system?.composeBeats || this.silent()) {
      return false;
    }
    const open = this._compose;
    if (open?.heldForBeat) {
      if (kind === "beat") {
        return this.adoptHeld(open, number);
      }
      this.showHeld();
    }
    if (open && this.keepsOpen(open, number)) {
      return false;
    }
    this.flush(false);
    const next: Composition = {
      kind,
      number: 0,
      messages: [],
      realizing: [],
      afterSent: [],
      starts: new LineStart(),
      created: new WeakSet(),
      expected: [],
    };
    if (kind === "beat") {
      this.takeBeat(next);
    }
    next.number = number ?? next.beat?.number ?? this.startBeat();
    if (open) {
      next.realizing.push(...open.realizing.filter((e) => !e.done));
      for (const [mount, owner] of this._mountOwners) {
        if (owner === open) {
          this._mountOwners.set(mount, next);
        }
      }
      this.sendCompose(open, false);
    }
    this._compose = next;
    return true;
  }

  beginTurn(beat: BeatWait): boolean {
    const begun = this.begin("beat", beat.number);
    if (begun) {
      Object.assign(this._compose!, { adopted: beat, turning: true });
    }
    return begun;
  }

  hold(standing: StandingScreen | undefined): void {
    const c = this._compose;
    if (c) {
      c.standing = standing;
      c.sweep = true;
      c.heldForBeat = true;
      this.keepStanding(c);
    }
  }

  showHeld(): void {
    const c = this._compose;
    if (c?.heldForBeat) {
      c.heldForBeat = false;
      void this.end({ sweep: true });
    }
  }

  noteStanding(standing: StandingScreen | undefined): void {
    if (this._compose) {
      this._compose.standing = standing;
    }
  }

  wait(work: Promise<void>): void {
    const c = this._compose;
    if (!c) {
      return;
    }
    const entry = { done: false };
    c.realizing.push(entry);
    void work.finally(() => {
      entry.done = true;
      this.notifyRealization();
    });
  }

  afterSent(work: (number?: number) => void): void {
    const c = this._compose;
    if (c) {
      c.afterSent.push(work);
    } else {
      work();
    }
  }

  follow(number: number | undefined, work: () => void): void {
    if (this.group.open && number !== undefined) {
      this.group.after(() => this.follow(number, work));
      return;
    }
    if (number === undefined || this._compose || this._alone) {
      work();
      return;
    }
    const waiting = this.takeBatch();
    let messages: IMessage[];
    try {
      work();
    } finally {
      messages = this.takeBatch();
      this._uiBatch = waiting;
    }
    if (messages.length > 0) {
      this.emit(this.directBatch(messages, { follows: number }));
    }
  }

  withLine(work: () => void): void {
    if (this._compose) {
      this._compose.starts.run(work);
    } else {
      work();
    }
  }

  noteSource(source: ScriptLocation | undefined): void {
    if (this._compose && source) {
      this._compose.source = source;
    }
  }

  async end(options: EndComposeOptions = {}): Promise<void> {
    const c = this._compose;
    if (!c || c.ending) {
      return;
    }
    c.ending = true;
    c.heldForBeat = false;
    c.settled = this._port.endsTransitions();
    c.time = options.time;
    c.sweep = options.sweep || c.sweep;
    c.swap = options.swap;
    c.after = options.after;
    await this.realized(c);
    if (this._compose !== c) {
      return;
    }
    const beat = this.beatOf(c) ?? (c.turning ? this.adoptedBeat(c) : undefined);
    this.startTogether(c);
    this._styleImages.registerStyleBends(beat, c);
    if (beat) {
      this._port.startMotions(beat);
    }
    this.sendCompose(c);
  }

  composeDisplay(work: () => void): void {
    const c = this.begin("display") ? this._compose : undefined;
    work();
    if (c) {
      this.sendCompose(c);
    }
  }

  discard(): void {
    const c = this._compose;
    if (c) {
      if (c.beat) {
        this._port.settleBeat(c.beat);
      }
      this._compose = undefined;
      this._uiBatch = [];
      this.forgetSent();
      for (const id of c.expected.splice(0)) {
        this._port.wire.cancel(id, {
          code: SUPERSEDED,
          message: "the batch that carried it was dropped",
        });
      }
      for (const [mount, owner] of this._mountOwners) {
        if (owner === c) {
          this._mountOwners.delete(mount);
        }
      }
      this.runAfterSent(c);
    }
  }

  forgetSent(): void {
    this._marks.forget();
    this._left.forget();
    this._words.forget();
  }

  joinBeat(): void {
    const c = this._compose;
    const beat = this._port.beat();
    if (!c || c.beat || c.adopted || !beat || beat.arriving || beat.motions.length === 0) {
      return;
    }
    c.adopted = beat;
    c.number = beat.number;
    (beat.joins ??= []).push(
      new Promise<void>((resolve) => {
        c.afterSent.push(() => resolve());
      }),
    );
  }

  composingBeat(): BeatWait | undefined {
    const c = this._compose;
    return c ? (this.beatOf(c) ?? this.adoptedBeat(c)) : undefined;
  }

  startWithLine(beat: BeatWait, motion: OwnedMotion): boolean {
    if (!motion.together || !this._compose || this.composingBeat() !== beat) {
      return false;
    }
    this._compose.starts.add(motion);
    return true;
  }

  noteBending(elements: readonly Element[]): void {
    if (this._compose) {
      (this._compose.bending ??= []).push(...elements);
    }
  }

  noteSettledStyle(element: Element): void {
    if (this._compose) {
      (this._compose.settledStyleElements ??= []).push(element);
    }
  }

  noteEmpty(text: Set<Element>, image: Set<Element>): void {
    if (this._compose) {
      this._compose.empty = { text, image };
    }
  }

  knownEmpty(kind: "text" | "image", elements: Element[]): boolean {
    const empty = this._compose?.empty?.[kind];
    return empty !== undefined && elements.length > 0 && elements.every((el) => empty.has(el));
  }

  noteContent(kind: "text" | "image", elements: Element[], empty: boolean): void {
    const set = this._compose?.empty?.[kind];
    if (set) {
      for (const el of elements) {
        if (empty) {
          set.add(el);
        } else {
          set.delete(el);
        }
      }
    }
  }

  get newElements(): WeakSet<Element> | undefined {
    return this._compose?.created;
  }

  noteUpdated(element: Element): void {
    const empty = this._compose?.empty;
    if (empty) {
      empty.text.delete(element);
      empty.image.delete(element);
    }
  }

  ownMount(mount: Promise<void>): void {
    if (this._compose) {
      this._mountOwners.set(mount, this._compose);
    }
    this.notifyRealization();
  }

  releaseMount(mount: Promise<void>): void {
    this._mountOwners.delete(mount);
    this.notifyRealization();
  }

  protected silent(): boolean {
    return this._port.replaying() || Boolean(this._port.context()?.system?.simulating);
  }

  protected emit(msg: IMessage): void {
    if (!this.take(msg)) {
      this._port.wire.send(msg);
    }
  }

  protected collect(work: () => void): IMessage[] {
    this.flush();
    const sent: IMessage[] = (this._alone = []);
    try {
      work();
      this.flush();
    } finally {
      this._alone = undefined;
    }
    return sent;
  }

  protected takeBatch(): IMessage[] {
    const messages = this._uiBatch;
    this._uiBatch = [];
    return messages;
  }

  protected directBatch(messages: IMessage[], more: Pick<BatchElementsParams, "follows" | "openingPictures"> = {}): IMessage {
    return BatchElementsMessage.type.notification({
      messages,
      ...more,
      ...(this._port.endsTransitions() ? { settled: true } : {}),
    });
  }

  protected noteMarks(lineMarks = true, composing = false): void {
    this._port.swaps().hold();
    this.noteShowing();
    if (lineMarks && (composing || !this._compose)) {
      this.noteLine();
    }
  }

  protected noteLine(): void {
    this.addMark(this.silent() ? undefined : this._marks.line());
  }

  protected noteShowing(retired = false): void {
    this.addMark(this.silent() ? undefined : this._marks.showing(retired));
  }

  protected addMark(mark: IMessage | undefined): void {
    if (mark) {
      this._uiBatch.push(mark);
    }
  }

  protected keepsOpen(open: Composition, number?: number): boolean {
    if ((open.kind === "display" && !(open.ending && this._port.beatPlaying())) || !open.ending) {
      return true;
    }
    const beat = this._port.beat();
    return beat ? open.beat === beat : open.number === number;
  }

  protected adoptHeld(held: Composition, number?: number): boolean {
    this.flush(false);
    held.heldForBeat = false;
    held.kind = "beat";
    this.takeBeat(held);
    held.number = number ?? held.beat?.number ?? this.startBeat();
    this.keepStanding(held);
    held.standing = undefined;
    return true;
  }

  protected takeBeat(c: Composition): void {
    const beat = this._port.beat();
    if (beat && !beat.composition) {
      beat.composition = c;
      c.beat = beat;
    }
  }

  protected keepStanding(c: Composition): void {
    if (c.standing) {
      this._port.stand(c.standing);
    }
  }

  protected beatOf(c: Composition): BeatWait | undefined {
    return c.beat && c.beat === this._port.beat() ? c.beat : undefined;
  }

  protected adoptedBeat(c: Composition): BeatWait | undefined {
    return c.adopted && c.adopted === this._port.beat() ? c.adopted : undefined;
  }

  protected startTogether(c: Composition, lineMarks = true): void {
    if (this._compose !== c || c.starts.empty) {
      return;
    }
    const staged = this.composingBeat()?.staged;
    this.flush(lineMarks, true);
    c.starts.start(({ shows }) =>
      Boolean(shows?.some((el) => staged && (staged.has(el) || this._port.inside(el, staged)))),
    );
  }

  protected sendCompose(c: Composition, lineMarks = true): void {
    this.startTogether(c, lineMarks);
    if (this._compose === c) {
      this.flush(lineMarks, true);
      this._compose = undefined;
    }
    c.messages.unshift(...this._left.take(c.messages, this._port.removedIds(), leavingIds(c.beat?.motions ?? [])));
    const beat = this.beatOf(c);
    const holder = beat ?? this.adoptedBeat(c);
    const swaps = this._port.swaps();
    c.messages = swaps.keep(c.messages, holder);
    swaps.sent(c.number);
    const holds = holder ? this.holds.sent(holder) : [];
    const ask = holder && this._words.askWith(c, holder, this.holds.holdsWords(holder));
    const waits = holder != null && (holder.motions.length > 0 || ask !== undefined || holder.asks.length > 0 || swaps.holdsWords(holder));
    const batch = this.batchOf(c, beat, waits ? holder : undefined);
    this.sendBatch({ ...batch, messages: [...batch.messages, ...(ask ? [ask] : []), ...holds] }, c.number);
    this.keepStanding(c);
    this.runAfterSent(c);
    if (beat) {
      this._port.beatSent(beat, waits);
    }
  }

  protected batchOf(
    c: Composition,
    beat: BeatWait | undefined,
    holder: BeatWait | undefined,
  ): Omit<BatchElementsParams, "beat"> {
    const waiting = holder && beat;
    const swaps = waiting != null && waiting.motions.some(dropsPage);
    const waitsForPictures = holder
      ? c.messages.filter((m) => holder.held.includes(m) && WriteImageMessage.type.isRequest(m as RequestMessage))
      : [];
    waitsForPictures.forEach((message) => this._named.add(message));
    const settling = waiting && !swaps && !waiting.settledBySent ? waiting : undefined;
    const settled = c.settled ?? this._port.endsTransitions();
    const styled = !settling && settled ? this.settledStyleElements(c) : [];
    const settledPictures = this.settledPictures(c, settling, styled);
    const settledBy = settling && settledPictures.length > 0 ? this.settledBy(settling) : undefined;
    if (waiting) {
      waiting.settledBySent = true;
    }
    const messages = this.withoutPicturesOf(styled, c.messages);
    return {
      messages: holder ? this.releasedFrom(holder, messages) : messages,
      ...(c.time != null ? { time: c.time } : {}),
      ...(c.sweep ? { sweep: true } : {}),
      ...(c.swap ? { swap: true } : {}),
      ...(settled ? { settled: true } : {}),
      ...(c.after ? { after: c.after } : {}),
      ...(swaps ? { waitsForSwap: true } : {}),
      ...(waitsForPictures.length > 0 ? { waitsForPictures: structuredClone(waitsForPictures) } : {}),
      ...this.openingPictures(c.messages, settled && !settling),
      ...(settledBy ? { settledBy } : {}),
      ...(settledPictures.length > 0 ? { settledPictures } : {}),
      ...(c.source ? { source: this._port.locate(c.source) } : {}),
    };
  }

  protected settledPictures(c: Composition, settling: BeatWait | undefined, styled: readonly Element[]): IMessage[] {
    if (settling) {
      const waiting = this._styleImages.unreportedStyleElements().filter((element) => this._port.swaps().waits(element));
      return this._pictures.afterBeat(settling, [...(c.bending ?? []), ...waiting], c.messages);
    }
    return styled.length > 0 ? this._pictures.now(styled) : [];
  }

  protected openingPictures(messages: readonly IMessage[], settled = false): Pick<BatchElementsParams, "openingPictures"> {
    const unreported = settled ? [] : this._styleImages.unreportedStyleElements().filter((element) => !this._port.swaps().waits(element));
    const carried = carriedBends(unreported.length > 0 ? messages : []);
    const openingPictures = this._pictures.now(unreported.filter((element) => !carried.has(element.id)));
    return openingPictures.length > 0 ? { openingPictures } : {};
  }

  protected settledStyleElements(c: Composition): Element[] {
    const uninitialized = this._styleImages.styleImageElements().filter((element) => {
      const record = this._store.state.styleImage?.[element.id];
      return record?.wrote === undefined && !record?.held;
    });
    return [...new Set([...(c.settledStyleElements ?? []), ...(c.bending ?? []), ...uninitialized])];
  }

  protected withoutPicturesOf(elements: readonly Element[], messages: IMessage[]): IMessage[] {
    if (elements.length === 0) {
      return messages;
    }
    const ids = new Set(elements.map((element) => element.id));
    return messages.filter((m) => {
      if (!WriteImageMessage.type.isRequest(m as RequestMessage)) {
        return true;
      }
      const written = (m as RequestMessage<string, WriteImageParams>).params.elements;
      return !(written?.length === 1 && ids.has(written[0]!));
    });
  }

  protected releasedFrom(holder: BeatWait, messages: IMessage[]): IMessage[] {
    return messages.flatMap((m) =>
      !holder.held.includes(m)
        ? [m]
        : WriteTextMessage.type.isRequest(m as RequestMessage)
          ? [this.heldWrite(m as RequestMessage<string, WriteTextParams>)]
          : [],
    );
  }

  protected heldWrite(write: RequestMessage<string, WriteTextParams>): RequestMessage<string, WriteTextParams> {
    const { params } = write;
    const instructions = openingOnly(params.instructions);
    const held = !instructions || this._words.textOf(write) !== undefined;
    return { ...write, params: { ...params, ...(instructions ? { instructions } : {}), ...(held ? { held } : {}) } };
  }

  protected settledBy(beat: BeatWait): IMessage[] | undefined {
    const { gone, hidden } = this._port.settlingElements(beat);
    const claims = this._port.showingClaims(true);
    const { waiting } = this._port.swaps();
    if (gone.length === 0 && hidden.length === 0 && waiting.length === 0 && this._marks.matches(claims)) {
      return undefined;
    }
    const breakpoints = this._port.breakpoints();
    return [
      ...gone.map((element) => DestroyElementMessage.type.request({ element: element.id, retired: true })),
      ...hidden.map((element) =>
        UpdateElementMessage.type.request({ element: element.id, style: { display: "none" }, breakpoints }),
      ),
      ...waiting.map((element) =>
        UpdateElementMessage.type.request({ element: element.id, attributes: { [SWAP_STATE_ATTRIBUTE]: null }, breakpoints }),
      ),
      ShowingMessage.type.notification({ changes: Object.fromEntries(claims), reset: true }),
    ];
  }

  protected runAfterSent(c: Composition): void {
    const work = c.afterSent.splice(0);
    for (const w of work) {
      w(c.number);
    }
  }

  protected mountsWaiting(c: Composition): boolean {
    for (const owner of this._mountOwners.values()) {
      if (owner === c) {
        return true;
      }
    }
    return false;
  }

  protected async realized(c: Composition): Promise<void> {
    for (;;) {
      if (this._compose !== c) {
        return;
      }
      if (!c.realizing.some((e) => !e.done) && !this.mountsWaiting(c)) {
        await Promise.resolve();
        if (!c.realizing.some((e) => !e.done) && !this.mountsWaiting(c)) {
          return;
        }
        continue;
      }
      await this.realizationChanged();
    }
  }

  protected realizationChanged(): Promise<void> {
    if (!this._realizationChange) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      this._realizationChange = { promise, resolve };
    }
    return this._realizationChange.promise;
  }

  protected notifyRealization(): void {
    const change = this._realizationChange;
    this._realizationChange = undefined;
    change?.resolve();
  }

  protected keepDirect(msg: IMessage): TakenMessage | undefined {
    const swaps = this._port.swaps();
    swaps.hold();
    if (!swaps.keeps(msg)) {
      return undefined;
    }
    const request = msg as RequestMessage<string, any>;
    return { by: "composition", result: request.params.target ?? this._port.wire.expect(request) };
  }

  protected capture(c: Composition, msg: IMessage): TakenMessage | undefined {
    if (
      BatchElementsMessage.type.isNotification(msg as any) ||
      BeginReconcileMessage.type.isNotification(msg as any) ||
      ObserveElementMessage.type.isNotification(msg as any) ||
      UnobserveElementMessage.type.isNotification(msg as any) ||
      SpeechMessage.type.isNotification(msg as any)
    ) {
      this.captureInto(c, msg);
      return { by: "composition", result: undefined };
    }
    const request = msg as RequestMessage<string, any>;
    if (WriteTextMessage.type.isRequest(request as any) || WriteImageMessage.type.isRequest(request as any)) {
      this.captureInto(c, msg);
      if (request.params.reportsExit) {
        c.expected.push(request.id);
        this._exitReports.set(msg, this._port.wire.expect(request));
      }
      return { by: "composition", result: request.params.target };
    }
    if (
      AnimateElementsMessage.type.isRequest(request as any) ||
      PresenceElementsMessage.type.isRequest(request as any) ||
      LayoutMotionMessage.type.isRequest(request as any) ||
      StyleBendsMessage.type.isRequest(request as any) ||
      StyleImagesMessage.type.isRequest(request as any)
    ) {
      c.messages.push(structuredClone(msg));
      c.expected.push(request.id);
      return { by: "composition", result: this._port.wire.expect(request) };
    }
    return undefined;
  }

  protected captureInto(c: Composition, msg: IMessage): void {
    const captured = structuredClone(msg);
    c.messages.push(captured);
    if (this._unasked.has(msg)) {
      this._unasked.add(captured);
    }
    const beat = c.beat ?? c.adopted;
    if (beat && !beat.started && this._beatTimed.has(msg)) {
      this._words.captured(msg, captured);
      beat.held.push(captured);
    }
  }
}
