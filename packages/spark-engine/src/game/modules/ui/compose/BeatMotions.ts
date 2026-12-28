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
  elements: Element[];
  write: RequestMessage<string, WriteImageParams>;
}

const moved = (result: unknown): boolean =>
  result instanceof Set
    ? result.size > 0
    : Array.isArray(result)
      ? result.length > 0
      : false;

const entersLast = ({ entersInTurn, entersAfterLeave }: BeatWait): boolean => Boolean(entersInTurn || entersAfterLeave);

export class BeatMotions {
  protected _beat?: BeatWait;

  protected _lineClock?: { time: number; words: number };

  protected _settlingMotion = false;

  protected _beatPictures?: BeatPicture[];

  protected _collectingBeatPictures = false;

  protected _leftTurning = new Map<BeatWait, Promise<void>>();

  constructor(
    protected readonly _composer: BeatMotionComposer,
    protected readonly _tree: Pick<ElementTree, "attached">,
    protected readonly _port: BeatMotionPort,
  ) {}

  get beat(): BeatWait | undefined {
    return this._beat;
  }

  get settling(): boolean {
    return this._settlingMotion;
  }

  get pageLeft(): boolean {
    return this._leftTurning.size > 0;
  }

  get collectingPictures(): boolean {
    return this._collectingBeatPictures;
  }

  beginBeat(
    time: number,
    number = this._composer.startBeat(),
    wordsAfter = 0,
    waitsForMotion = false,
  ): Promise<number | null> | undefined {
    this.abandonBeat();
    const hold = wordsAfter * 1000;
    this._lineClock = { time, words: time + hold };
    this._beatPictures = [];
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
        waitsForMotion,
        asks: [],
        held: [],
        motions: [],
        settling,
        settle,
        resolve,
      };
    });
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
    this.endLeft();
  }

  finishTurn(): boolean {
    const { pageLeft } = this;
    if (this._beat?.swapping && !this._beat.leavePlayed) {
      this.settleBeat();
    } else {
      this.endLeft();
    }
    return pageLeft;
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

  notePicture(elements: Element[], write: () => BeatPicture["write"]): void {
    this._beatPictures?.push({ elements, write: write() });
  }

  settleBeatPictures(): void {
    const pictures = (this._beatPictures ?? [])
      .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => this._tree.attached(el)) }))
      .filter((picture) => picture.elements.length > 0);
    this._beatPictures = undefined;
    if (pictures.length === 0) {
      return;
    }
    const settled = new Set(pictures.flatMap((picture) => picture.elements));
    this._port.dropExits((element) => settled.has(element));
    this._composer.flush();
    for (const { elements, write } of pictures) {
      void this._port.emitSettled({ ...write, params: { ...write.params, elements: elements.map((el) => el.id) } });
    }
  }

  supersedeBeatPictures(elements: Element[]): void {
    if (this._beatPictures && elements.length > 0) {
      this._beatPictures = this._beatPictures
        .map((picture) => ({ ...picture, elements: picture.elements.filter((el) => !elements.includes(el)) }))
        .filter((picture) => picture.elements.length > 0);
    }
  }

  protected startWithLine(beat: BeatWait): void {
    this.startWords(beat, { line: beat.time, words: beat.time + beat.hold });
    this.closeWait(beat);
  }

  protected startWords(beat: BeatWait, clock: LineClock): void {
    beat.started = true;
    this._lineClock = { time: beat.time, words: clock.words };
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

  protected endLeft(): void {
    for (const beat of this._leftTurning.keys()) {
      this.endLeave(beat);
    }
    this._leftTurning.clear();
  }

  protected turnPages(beat: BeatWait, settled: boolean): void {
    for (const turn of beat.pages?.splice(0) ?? []) {
      turn(settled);
    }
  }

  protected closingHeldFor(beat: BeatWait): Promise<unknown>[] {
    return beat.waitsForMotion
      ? beat.motions.flatMap(({ closes, started }) => (closes && started ? [started] : []))
      : [];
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
      for (const motion of beat.motions) {
        if (motion.started) {
          void motion.started.then(() => motion.finish());
        } else {
          motion.settle();
        }
      }
      const turning = Boolean(beat.swapping && !beat.leavePlayed);
      if (turning || beat.pages?.length || beat.afterLeave?.length) {
        const left = Promise.allSettled(beat.motions.filter(dropsPage).map((m) => m.started)).then(() => {
          this._leftTurning.delete(beat);
          this.turnPages(beat, false);
          this.runAfterLeave(beat);
        });
        if (turning) {
          this._leftTurning.set(beat, left);
        }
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
    const words = beat.waitsForMotion ? undefined : this.openWords(beat, entered, beat.turns ? page : undefined);
    const played = await Promise.all([this.playStep(beat, false, enter), page && this.playTurn(beat, page, enter)]);
    if (this._beat !== beat) {
      this.releaseExits(beat);
      return;
    }
    let anyMoved = played.some(Boolean);
    const closing = this.closingHeldFor(beat);
    if (closing.length > 0) {
      const results = await Promise.race([Promise.all(closing), beat.settling]);
      if (this._beat !== beat) {
        this.releaseExits(beat);
        return;
      }
      anyMoved = anyMoved || (results ?? []).some(moved);
    }
    if (beat.waitsForMotion && !(await this.releaseAfterGroups(beat, anyMoved))) {
      return;
    }
    await words;
    this.closeWait(beat);
  }

  protected async playTurn(beat: BeatWait, page: Promise<void>, enter: () => void): Promise<boolean | undefined> {
    await page;
    if ((await this.ended(beat, () => beat.motions.filter(dropsPage))) === undefined) {
      return undefined;
    }
    beat.leavePlayed = true;
    this.runAfterLeave(beat);
    return this.playStep(beat, true, enter);
  }

  protected async playStep(beat: BeatWait, turn: boolean, enter: () => void): Promise<boolean | undefined> {
    const step = () => beat.motions.filter((m) => !m.drops && !m.late && Boolean(m.turn) === turn);
    const joined = await this.ended(beat, () => step().filter((m) => startsWithLine(m) && m.ahead));
    if (joined === undefined || !(turn || (await this.joinsEnded(beat)))) {
      return undefined;
    }
    for (const motion of step().filter(({ phase }) => phase === "arrive")) {
      motion.started ??= motion.start();
    }
    beat.arriving ||= !turn;
    if (!beat.motions.some(arrivesInTurn)) {
      enter();
    }
    const arrived = await this.ended(beat, step);
    if (arrived === undefined) {
      return undefined;
    }
    step().forEach((motion) => motion.finish());
    return joined || arrived;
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

  protected async ended(beat: BeatWait, due: () => readonly OwnedMotion[]): Promise<boolean | undefined> {
    const waited = new Set<OwnedMotion>();
    const pending = () => due().filter((motion) => motion.started && !waited.has(motion));
    let anyMoved = false;
    for (let motions = pending(); motions.length > 0; motions = pending()) {
      motions.forEach((motion) => waited.add(motion));
      const results = await Promise.race([Promise.allSettled(motions.map(({ started }) => started)), beat.settling]);
      if (this._beat !== beat) {
        return undefined;
      }
      anyMoved = anyMoved || (results ?? []).some((result) => result.status === "fulfilled" && moved(result.value));
    }
    return anyMoved;
  }

  protected async releaseAfterGroups(beat: BeatWait, anyMoved: boolean): Promise<boolean> {
    const entering = this._port.groupsEntered();
    if (entering) {
      await Promise.race([entering, beat.settling]);
      if (this._beat !== beat) {
        this.releaseExits(beat);
        return false;
      }
    }
    this.releaseHeld(beat, this.clockFrom(beat, [], anyMoved || entering ? this.leadTime() : beat.time));
    return true;
  }

  protected async openWords(beat: BeatWait, entered: Promise<void>, turned?: Promise<unknown>): Promise<void> {
    const left = [...this._leftTurning.values()];
    if (!turned && !beat.entersInTurn && beat.asks.length === 0 && beat.held.length === 0 && left.length === 0) {
      this.startWords(beat, { line: beat.time, words: beat.time + beat.hold });
      return;
    }
    await turned;
    if (left.length > 0) {
      await Promise.race([Promise.all(left), beat.settling]);
      if (this._beat !== beat || beat.started) {
        this.releaseExits(beat);
        return;
      }
    }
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
