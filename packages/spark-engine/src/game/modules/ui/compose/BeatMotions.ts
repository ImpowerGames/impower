import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { SUPERSEDED } from "../../../core/classes/Connection";
import { BEAT_LEAD_MS } from "../../../core/utils/sharedClock";
import type { Element } from "../classes/helpers/Element";
import { EndLeaveMessage } from "../classes/messages/EndLeaveMessage";
import { LayoutMotionMessage } from "../classes/messages/LayoutMotionMessage";
import { WriteImageMessage, type WriteImageParams } from "../classes/messages/WriteImageMessage";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";
import type { ElementTree } from "../tree/ElementTree";
import type { OwnedMotion, PageTurn } from "../types/OwnedMotion";
import { clockOf, entryClock, laterBy, latestStarts, placeAfterWords, placeText, startsLate, writesOnReached, type LineClock } from "../utils/lineClock";
import { arrivesInTurn, begin, dropsPage, endingAlone, sparing, startsWithLine } from "../utils/togetherMotions";
import type { BeatMotionComposer, BeatMotionPort } from "./BeatMotionPort";
import type { AnsweredStarts, BeatWait } from "./Composition";

interface BeatPicture {
  line: number;
  elements: Element[];
  write: RequestMessage<string, WriteImageParams>;
  length: number;
}

interface LeftPicture extends BeatPicture {
  end: number;
  lag: number;
}

const entersLast = ({ entersInTurn, entersAfterLeave }: BeatWait): boolean => Boolean(entersInTurn || entersAfterLeave);

const without = <P extends BeatPicture>(pictures: readonly P[], elements: readonly Element[]): P[] =>
  pictures
    .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => !elements.includes(el)) }))
    .filter((picture) => picture.elements.length > 0);

export class BeatMotions {
  protected _beat?: BeatWait;

  protected _lineClock?: { time: number; words: number; lag: number };

  protected readonly _behind = new Set<OwnedMotion>();

  protected readonly _accompanying = new Set<Element>();

  protected _settlingMotion = false;

  protected _line = 0;

  protected _beatPictures?: BeatPicture[];

  protected _leftPictures: LeftPicture[] = [];

  protected _collectingBeatPictures = false;

  constructor(
    protected readonly _composer: BeatMotionComposer,
    protected readonly _tree: Pick<ElementTree, "attached" | "textElements">,
    protected readonly _port: BeatMotionPort,
  ) {}

  get beat(): BeatWait | undefined {
    return this._beat;
  }

  get settling(): boolean {
    return this._settlingMotion;
  }

  get turning(): boolean {
    return Boolean(this._beat?.swapping && !this._beat.leavePlayed);
  }

  get collectingPictures(): boolean {
    return this._collectingBeatPictures;
  }

  beginBeat(
    time: number,
    number = this._composer.startBeat(),
    wordsAfter = 0,
    wordless = false,
    passes = false,
  ): Promise<number | null> | undefined {
    const unstarted = this._beat && !this._beat.started;
    this.abandonBeat();
    const { lines } = this._composer;
    const { passing } = lines;
    if (passing) {
      lines.startAt(time);
    } else {
      this.leavePictures(unstarted ? this.leadTime() : 0);
    }
    this._composer.holds.release();
    const hold = wordsAfter * 1000;
    this._lineClock = { time, words: time + hold, lag: this._port.settledStoryLag() };
    this._beatPictures = (passing && this._beatPictures) || [];
    this._line = number;
    this._collectingBeatPictures = true;
    if (!this._port.context()?.system?.composeBeats || !this._port.moving()) {
      return undefined;
    }
    return new Promise<number | null>((resolve) => {
      let settle = () => {};
      const settling = new Promise<void>((done) => {
        settle = done;
      });
      this._beat = {
        time,
        hold,
        lag: this._port.settledStoryLag(),
        number,
        wordless,
        ...(passes ? { passes } : {}),
        asks: [],
        held: [],
        motions: [],
        settling,
        settle,
        resolve,
      };
    });
  }

  linesSent(lines: readonly number[], time: number): void {
    const clock = this._lineClock;
    const lag = clock?.time === time ? clock.lag : this._port.settledStoryLag();
    const pictures = this._beatPictures ?? [];
    const left = pictures.filter(({ line }) => line !== this._line && lines.includes(line));
    this._leftPictures = [...this._leftPictures, ...left.map((picture) => ({ ...picture, end: time + picture.length, lag }))];
    this._beatPictures = this._beatPictures && pictures.filter((picture) => !left.includes(picture));
    if (clock && clock.time < time && lines.includes(this._line)) {
      this._lineClock = { time, words: clock.words + time - clock.time, lag };
    }
  }

  closeBeat(): void {
    this._collectingBeatPictures = false;
    const beat = this._beat;
    if (beat && !beat.composition) {
      this.startWithLine(beat);
    }
  }

  wordsTime<T extends number | undefined>(time: T): T | number {
    const clock = this._lineClock;
    return time != null && time === clock?.time ? clock.words : time;
  }

  resumeTime(presented: { time?: number; lag?: number }, fresh: boolean): number | undefined {
    return fresh ? presented.time : this.replayTime(presented);
  }

  replayTime(presented: { time?: number; lag?: number }): number | undefined {
    return presented.time == null
      ? undefined
      : presented.time + (this._port.storyLag() - (presented.lag ?? 0));
  }

  protected lineTime(beat: BeatWait): number {
    return beat.time + this._port.settledStoryLag() - beat.lag;
  }

  startMotions(beat: BeatWait): void {
    if (this._port.transitionsLayout()) {
      this.ownLayoutMotion(beat);
    }
  }

  beatSent(beat: BeatWait, waits: boolean): void {
    if (waits) {
      void this.playOut(beat);
    } else {
      this.startWithLine(beat);
    }
  }

  leaveHidden(beat: BeatWait): Element[] {
    return [...new Set(beat.motions.flatMap((m) => (!m.late || m.together ? (m.hides ?? []) : [])))];
  }

  onTurn(beat: BeatWait, words: boolean, turn: PageTurn): void {
    beat.turns ||= words;
    (beat.pages ??= []).push(turn);
  }

  stage(elements: Element[]): void {
    const beat = this._composer.composingBeat();
    for (const element of beat ? elements : []) {
      (beat!.staged ??= new WeakSet()).add(element);
    }
  }

  own(beat: BeatWait, motion: OwnedMotion): void {
    const { turning } = this._composer;
    const alone = motion.phase === "leave" && (motion.together || (beat.swapping && !turning));
    const owned = { ...(alone ? endingAlone(motion) : motion), ...(turning ? { turn: true } : {}) };
    beat.motions.push(owned);
    if (!this._composer.startWithLine(beat, owned) && (owned.together || owned.phase === "leave")) {
      begin(owned);
    }
  }

  moveLayout(): Promise<unknown> {
    this._composer.flush();
    return this._port.emitSettled(LayoutMotionMessage.type.request({}));
  }

  afterLeave(work: () => void): void {
    const beat = this._beat;
    if (beat?.swapping && !beat.leavePlayed) {
      (beat.afterLeave ??= []).push(work);
    } else {
      work();
    }
  }

  settleBeat(beat = this._beat): void {
    this._composer.holds.release(beat);
    this.settleBehind();
    if (beat && this._beat === beat) {
      this.whileSettling(() => {
        beat.settle();
        this.endBeat(beat);
        for (const motion of beat.motions) {
          motion.settle();
        }
        this.turnPages(beat, true);
        this.endLeave(beat);
        this.runAfterLeave(beat);
      });
    }
  }

  protected leaveBehind(motion: OwnedMotion, started: Promise<unknown>): void {
    this._behind.add(motion);
    const end = () => {
      if (this._behind.delete(motion)) {
        motion.finish();
      }
    };
    void started.then(end, end);
  }

  accompany(elements: readonly Element[]): void {
    elements.forEach((element) => this._accompanying.add(element));
  }

  protected settleBehind(): void {
    const behind = [...this._behind];
    const accompanying = [...this._accompanying].filter((element) => this._tree.attached(element));
    this._behind.clear();
    this._accompanying.clear();
    this.whileSettling(() => {
      behind.forEach((motion) => motion.settle());
      if (accompanying.length > 0) {
        this._port.endAnimations(accompanying);
      }
    });
  }

  whileSettling(work: () => void): void {
    const settling = this._settlingMotion;
    this._settlingMotion = true;
    try {
      work();
    } finally {
      this._settlingMotion = settling;
    }
  }

  notePicture(elements: Element[], write: () => BeatPicture["write"], { length = 0, replaces = true } = {}): void {
    if (!this._beatPictures) {
      return;
    }
    if (replaces) {
      const own = this._beatPictures.filter(({ line }) => line === this._line);
      const earlier = this._beatPictures.filter(({ line }) => line !== this._line);
      this._leftPictures = without(this._leftPictures, elements);
      this._beatPictures = [...without(earlier, elements), ...own];
    }
    this._beatPictures.push({ line: this._line, elements, write: write(), length });
  }

  protected leavePictures(startsAfter: number): void {
    const lag = this._port.settledStoryLag();
    const clock = this._lineClock;
    const start = Math.max(clock ? clock.words + lag - clock.lag : 0, startsAfter);
    const left = (this._beatPictures ?? []).map((picture) => ({ ...picture, end: start + picture.length, lag }));
    this._leftPictures = [...this._leftPictures, ...left];
    this._leftPictures = this.unfinishedPictures();
  }

  protected unfinishedPictures(): LeftPicture[] {
    if (this._leftPictures.length === 0) {
      return [];
    }
    const now = this._port.context()?.system?.now() ?? 0;
    const lag = this._port.settledStoryLag();
    const moving = new Set<Element>();
    return this._leftPictures.flatMap((picture) => {
      const unfinished = picture.end + lag - picture.lag > now;
      const elements = picture.elements.filter((el) => this._tree.attached(el) && (unfinished || moving.has(el)));
      elements.forEach((el) => moving.add(el));
      return elements.length > 0 ? [{ ...picture, elements }] : [];
    });
  }

  settleBeatPictures(): void {
    const own = (this._beatPictures ?? [])
      .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => this._tree.attached(el)) }))
      .filter((picture) => picture.elements.length > 0);
    const pictures: BeatPicture[] = [...this.unfinishedPictures(), ...own];
    this._beatPictures = undefined;
    this._leftPictures = [];
    if (pictures.length === 0) {
      return;
    }
    const settled = new Set(pictures.flatMap((picture) => picture.elements));
    this._port.dropExits((element) => settled.has(element));
    this._composer.flush();
    for (const { elements, write } of pictures) {
      void this._port.emitSettled({ ...write, params: { ...write.params, elements: elements.map((el) => el.id), settles: true } });
    }
  }

  supersedeBeatPictures(elements: Element[]): void {
    if (elements.length > 0) {
      this._leftPictures = without(this._leftPictures, elements);
      this._beatPictures = this._beatPictures && without(this._beatPictures, elements);
    }
  }

  protected startWithLine(beat: BeatWait): void {
    this.startWords(beat, { line: beat.time, words: beat.time + beat.hold }, beat.lag);
    this.closeWait(beat);
  }

  protected startWords(beat: BeatWait, clock: LineClock, lag = this._port.settledStoryLag()): void {
    beat.started = true;
    this._lineClock = { time: beat.time, words: clock.words, lag };
    if (clock.line !== beat.time || startsLate(clock)) {
      this._port.retimeWords(beat.time, clock);
    }
    beat.resolve(clock.words);
  }

  protected closeWait(beat: BeatWait): void {
    if (this._beat === beat) {
      this._beat = undefined;
    }
  }

  protected endBeat(beat: BeatWait): void {
    this.closeWait(beat);
    beat.resolve(null);
  }

  protected ownLayoutMotion(beat: BeatWait): void {
    this.own(beat, {
      phase: "leave",
      ahead: true,
      start: () => this.moveLayout(),
      finish: () => {},
      settle: () => {
        this._composer.flush();
        void this._port.emitSettled(LayoutMotionMessage.type.request({ settle: true }));
      },
    });
  }

  protected endLeave(beat: BeatWait): void {
    if (!beat.swapping || beat.leavePlayed || beat.cut) {
      return;
    }
    beat.cut = true;
    if (beat.swapSent) {
      this._port.wire.send(EndLeaveMessage.type.notification({}));
    } else {
      beat.cutPending = true;
    }
  }

  protected turnPages(beat: BeatWait, settled: boolean): void {
    for (const turn of beat.pages?.splice(0) ?? []) {
      turn(settled);
    }
  }

  protected runAfterLeave(beat: BeatWait): void {
    for (const work of beat.afterLeave?.splice(0) ?? []) {
      work();
    }
  }

  protected abandonBeat(beat = this._beat): void {
    if (beat && this._beat === beat) {
      this.endBeat(beat);
      this.leaveHeld(beat);
      const dropped = beat.swapping ? [] : beat.motions.filter(dropsPage);
      this.whileSettling(() => this._composer.whileRemoving(() => dropped.forEach((motion) => motion.settle())));
      for (const motion of beat.motions.filter((m) => !dropped.includes(m))) {
        if (motion.started) {
          this.leaveBehind(motion, motion.started);
        } else {
          motion.settle();
        }
      }
      this.endLeave(beat);
      this.whileSettling(() => this.turnPages(beat, true));
      if (beat.afterLeave?.length) {
        void Promise.allSettled(beat.motions.filter(dropsPage).map((m) => m.started)).then(() => this.runAfterLeave(beat));
      }
    }
  }

  protected leaveHeld(beat: BeatWait): void {
    const clock = this.clockFrom(beat, [], this.leadTime());
    this.releaseExits(beat);
    const writes = beat.held.splice(0).filter((message) => {
      const request = message as RequestMessage<string, any>;
      if (WriteImageMessage.type.isRequest(request)) {
        placeAfterWords(request.params, beat, clock);
        delete request.params.reportsExit;
        const elements = request.params.elements ?? this._tree.textElements(request.params.target, "all").map(({ id }) => id);
        if (elements.length > 0) {
          request.params.elements = elements;
        }
        return true;
      }
      return WriteTextMessage.type.isRequest(request);
    });
    this._composer.leave(sparing(writes, this._port.retiring()));
  }

  protected releaseExits(beat: BeatWait): void {
    for (const message of beat.held) {
      if ((message as { params?: WriteImageParams }).params?.reportsExit) {
        this._port.wire.cancel((message as RequestMessage).id, {
          code: SUPERSEDED,
          message: "the beat that held it was settled",
        });
      }
    }
  }

  protected async playOut(beat: BeatWait): Promise<void> {
    let enter = () => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const page = beat.motions.some(dropsPage) ? this.composeTurn(beat) : undefined;
    const words = this.openWords(beat, entered, beat.turns ? page : undefined);
    await Promise.all([this.playStep(beat, false, enter), page && this.playTurn(beat, page, enter)]);
    if (this._beat !== beat) {
      this.releaseExits(beat);
      return;
    }
    await words;
    this.closeWait(beat);
  }

  protected async playTurn(beat: BeatWait, page: Promise<void>, enter: () => void): Promise<void> {
    await page;
    if (!(await this.ended(beat, () => beat.motions.filter(dropsPage)))) {
      return;
    }
    beat.leavePlayed = true;
    this.runAfterLeave(beat);
    await this.playStep(beat, true, enter);
  }

  protected async playStep(beat: BeatWait, turn: boolean, enter: () => void): Promise<void> {
    const step = () => beat.motions.filter((m) => !m.drops && !m.late && Boolean(m.turn) === turn);
    if (!(await this.ended(beat, () => step().filter((m) => startsWithLine(m) && m.ahead))) || !(turn || (await this.joinsEnded(beat)))) {
      return;
    }
    this.startArrivals(beat, step().filter(({ phase }) => phase === "arrive"));
    beat.arriving ||= !turn;
    if (!beat.motions.some(arrivesInTurn)) {
      enter();
    }
    if (await this.ended(beat, step)) {
      step().forEach((motion) => motion.finish());
    }
  }

  protected startArrivals(beat: BeatWait, arrivals: readonly OwnedMotion[]): void {
    const inTurn = beat.motions.filter(arrivesInTurn);
    const start = () => arrivals.forEach((motion) => (motion.started ??= motion.start()));
    if (inTurn.length > 0 && !beat.started && inTurn.every((motion) => arrivals.includes(motion)) && this._composer.entersWithWords(beat)) {
      this._composer.enterWithWords(beat, start, this.lineTime(beat), this.leadTime());
    } else {
      start();
    }
  }

  protected async joinsEnded(beat: BeatWait): Promise<boolean> {
    for (let joins = beat.joins?.splice(0) ?? []; joins.length > 0; joins = beat.joins?.splice(0) ?? []) {
      await Promise.race([Promise.all(joins), beat.settling]);
      if (this._beat !== beat) {
        return false;
      }
    }
    return true;
  }

  protected async ended(beat: BeatWait, due: () => readonly OwnedMotion[]): Promise<boolean> {
    const waited = new Set<OwnedMotion>();
    const pending = () => due().filter((motion) => motion.started && !waited.has(motion));
    for (let motions = pending(); motions.length > 0; motions = pending()) {
      motions.forEach((motion) => waited.add(motion));
      await Promise.race([Promise.allSettled(motions.map(({ started }) => started)), beat.settling]);
      if (this._beat !== beat) {
        return false;
      }
    }
    return true;
  }

  protected async openWords(beat: BeatWait, entered: Promise<void>, turned?: Promise<unknown>): Promise<void> {
    if (!turned && !beat.entersInTurn && beat.asks.length === 0 && beat.held.length === 0) {
      this.startWords(beat, { line: beat.time, words: beat.time + beat.hold }, beat.lag);
      return;
    }
    await turned;
    if (beat.turns && !beat.asks.some(({ entry }) => entry)) {
      await new Promise<void>((shown) => this.afterLeave(shown));
      if (this._beat !== beat || beat.started) {
        this.releaseExits(beat);
        return;
      }
    }
    if (beat.entersInTurn) {
      await entered;
      if (this._beat !== beat || beat.started) {
        this.releaseExits(beat);
        return;
      }
      this._composer.askEntered(beat, this.lineTime(beat));
    }
    const { asks } = beat;
    let answers: (AnsweredStarts | undefined)[];
    do {
      answers = await Promise.all(asks.map(({ answer }) => answer));
    } while (answers.length < asks.length);
    if (this._beat !== beat || beat.started) {
      this.releaseExits(beat);
      return;
    }
    const typing = new Set(asks.flatMap(({ writes }, i) => (answers[i] ? writes : [])));
    this.releaseHeld(beat, this.clockFrom(beat, answers, this.leadTime()), typing);
  }

  protected clockFrom(beat: BeatWait, told: readonly (AnsweredStarts | undefined)[], late: number): LineClock {
    const lag = this._port.settledStoryLag();
    const answers = told.map((answer) => answer && laterBy(answer, lag - (answer.lag ?? lag)));
    const line = Math.max(this.lineTime(beat), ...answers.flatMap((answer) => answer?.line ?? []));
    const answered = (byEntry: boolean) => answers.filter((_, i) => Boolean(beat.asks[i]!.entry) === byEntry);
    const opens = answered(false);
    const starts = opens.length === 0 && entersLast(beat) ? {} : latestStarts(opens, late);
    const entry = entersLast(beat) ? latestStarts(answered(true), late) : undefined;
    return {
      ...starts,
      own: Object.assign({}, ...answers.map((answer) => answer?.own)),
      ...(entry ? { entry } : {}),
      line,
      words: Math.max(line + beat.hold, ...Object.values(starts), ...Object.values(entry ?? {})),
    };
  }

  protected entersLater(message: IMessage, beat: BeatWait): boolean {
    return entersLast(beat) && !beat.asks.some(({ entry, writes }) => !entry && writes.includes(message));
  }

  protected releaseHeld(beat: BeatWait, clock: LineClock, typing: ReadonlySet<IMessage> = new Set()): void {
    const released = beat.held.splice(0).filter((message) => this.placed(message, beat, clock, typing.has(message)));
    this.startWords(beat, clock);
    if (released.length > 0) {
      const time = Math.min(clock.words, ...released.map((message) => (message as { params?: { time?: number } }).params?.time ?? clock.words));
      this._composer.sendBatch({ messages: sparing(released, this._port.retiring()), time }, beat.number);
    }
  }

  protected placed(message: IMessage, beat: BeatWait, clock: LineClock, typing: boolean): boolean {
    const request = message as RequestMessage<string, any>;
    if (!WriteTextMessage.type.isRequest(request)) {
      placeAfterWords(request.params, beat, clock);
      return true;
    }
    const params: WriteTextParams = request.params;
    const { elements = [], waits } = this._composer.waitingText(message) ?? {};
    const resends = !typing || writesOnReached(params.instructions);
    const { time, instructions, together } = placeText(
      params.instructions,
      clockOf(this.entersLater(message, beat) ? entryClock(clock) : clock, elements),
      waits,
      clock.line,
      params.shown,
    );
    params.time = time;
    params.instructions = instructions;
    return resends || !together;
  }

  leadTime(): number {
    return this._port.context()!.system.now() + BEAT_LEAD_MS;
  }

  protected composeTurn(beat: BeatWait): Promise<void> {
    beat.swapping = true;
    const drops = beat.motions.filter(dropsPage);
    const after = [...new Set(drops.flatMap(({ hides = [] }) => hides.map(({ id }) => id)))];
    const composed = this._composer.beginTurn(beat);
    this._composer.whileRemoving(() => {
      drops.forEach((motion) => motion.finish());
      this.turnPages(beat, false);
    });
    this._composer.afterSent(() => {
      beat.swapSent = true;
      if (beat.cutPending) {
        beat.cutPending = false;
        this._port.wire.send(EndLeaveMessage.type.notification({}));
      }
    });
    return composed ? this._composer.end({ time: this.leadTime(), swap: true, after }) : Promise.resolve();
  }
}
