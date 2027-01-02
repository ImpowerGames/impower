import { HELD_ROOM_ATTRIBUTE, PRESENCE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import { finalBeatWritePhase, splitBeatWritePhases } from "../../../core/classes/presenters/beatWrites";
import type { TextInstruction } from "../../../core/types/Instruction";
import { ownEntry, ownList, setOwnEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import { WriteTextMessage } from "../classes/messages/WriteTextMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import { lineAt, sameLabels, type LineText, type UIState, type UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { PresentedText } from "../types/Presented";
import { TEXT_REASONS, type TextClearReason, type TextReason, type TextWriteReason } from "../types/TextReason";
import type { TextState } from "../types/TextState";
import { sameValue } from "../utils/changedRecords";
import { clockOf, openingHold, placeText, typesOverTime, wordsWait, writesOnReached, type LineClock } from "../utils/lineClock";
import type { LiveClears } from "../utils/liveClears";
import { sameClasses } from "../utils/parseRichText";
import { holdsWords } from "../utils/streamTemplate";
import type { TextPort } from "./TextPort";

type WriteTiming = [time?: number, shown?: number, subset?: boolean, held?: boolean, clock?: LineClock];

interface WritePlan {
  finalEvents: TextInstruction[] | null;
  timedClear: boolean;
  showsDuringBeat: boolean;
  emittedSequence: TextInstruction[];
}

interface WrittenText {
  target: string;
  instant: boolean;
  time?: number;
  shown: number;
  subset: boolean;
  held: boolean;
  clock?: LineClock;
}

const writePlan = (sequence: TextInstruction[] | null, instant: boolean): WritePlan => {
  const finalPhase = sequence ? finalBeatWritePhase(sequence) : undefined;
  const finalEvents =
    finalPhase?.kind === "erase"
      ? null
      : finalPhase?.kind === "write"
        ? finalPhase.events
        : sequence;
  const timedClear = Boolean(sequence && !instant && !finalEvents);
  const writePhases =
    timedClear && sequence ? splitBeatWritePhases(sequence) : undefined;
  const hasWritePhase = Boolean(
    writePhases?.some(
      (phase, i) =>
        phase.kind === "write" &&
        !(writePhases[i + 1] && writePhases[i + 1]!.after <= phase.after),
    ),
  );
  const showsDuringBeat = Boolean(finalEvents || hasWritePhase);
  const emittedSequence = instant ? (finalEvents ?? []) : (sequence ?? []);
  return { finalEvents, timedClear, showsDuringBeat, emittedSequence };
};

export class TextChannel {
  readonly overwritten = new WeakSet<Element>();

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: Pick<
      ElementTree,
      "admits" | "clearReach" | "forgetSlots" | "limited" | "lineTargets" | "noteSlots" | "passedBy" | "textElements"
    >,
    protected readonly _clears: Pick<LiveClears, "empty" | "fully" | "livePaths" | "marks" | "paths">,
    protected readonly _timeline: Pick<
      PresenceTimeline,
      | "arrives"
      | "boxEnd"
      | "contentsOf"
      | "insideLeavingRoot"
      | "leaves"
      | "moving"
      | "presenceMark"
      | "present"
      | "settleMark"
    >,
    protected readonly _motions: Pick<BeatMotions, "replayTime">,
    protected readonly _composer: Pick<BeatComposer, "entersLater" | "flush" | "knownEmpty" | "noteContent" | "noteUnasked" | "noteWaiting" | "onBeat">,
    protected readonly _port: TextPort,
  ) {}

  protected get _state(): UIState {
    return this._store.state;
  }

  change(
    reason: TextWriteReason,
    target: string,
    sequence: TextInstruction[],
    instant?: boolean,
    time?: number,
    shown?: number,
  ): Promise<void>;
  change(reason: TextClearReason, targets: readonly string[]): Promise<void>;
  async change(
    reason: TextReason,
    targets: string | readonly string[],
    sequence?: TextInstruction[],
    instant = false,
    time?: number,
    shown = 0,
  ): Promise<void> {
    const rule = TEXT_REASONS[reason];
    if (rule.opensLine) {
      this.#openLine();
    }
    const rendering = !this._port.simulating() && rule.reach !== "saved" && rule.reach !== "path";
    if (typeof targets === "string") {
      const finalPhase =
        reason === "text write" ? finalBeatWritePhase(sequence!) : undefined;
      const clearsPrior =
        rule.deletesSavedText ||
        (reason === "text write" &&
          sequence!.some((e) => e.control === "erase" || e.replace));
      if (clearsPrior) {
        this.#forget(targets);
      }
      if (finalPhase?.kind === "erase") {
        if (rendering) {
          await this.applyChanges(targets, sequence!, instant, time, shown);
        }
        return;
      }
      const savedSequence =
        finalPhase?.kind === "write" ? finalPhase.events : sequence!;
      const presentedShown =
        reason === "text write" && clearsPrior ? 0 : shown;
      this.#present(targets, savedSequence, instant, time, presentedShown);
      this.#save(targets, savedSequence);
      if (reason === "text write") {
        this._state.writtenTexts ??= {};
        setOwnEntry(this._state.writtenTexts, targets, true);
      }
      if (rule.recordsStamp) {
        this.#mark("textWritten", [targets]);
        if (!holdsWords(ownEntry(this._state.text, targets))) {
          this.#mark("textCleared", this._clears.livePaths("text", targets), 0.5);
          this._clears.empty(ownEntry(this._state.lineText, targets)?.slice(-1), targets);
        }
      }
      if (rendering) {
        await this.applyChanges(targets, sequence!, instant, time, shown);
      }
      return;
    }
    await Promise.all(
      targets.map(async (target) => {
        const elements = rendering ? this._tree.clearReach(target, rule.reach, this._state.line) : [];
        if (
          rule.deletesSavedText &&
          (rule.reach === "name" || rule.reach === "line" || rule.reach === "saved" || this._clears.fully(target))
        ) {
          delete this._state.text?.[target];
          delete this._state.writtenTexts?.[target];
          if (rule.reach === "line") {
            this._port.replaceLineText(target);
          } else if (rule.reach === "marked") {
            this._port.keepLineText(target, (line) => this._port.lineHeld(target, line, true));
          } else {
            delete this._state.lineText?.[target];
          }
          delete this._state.textPassed?.[target];
          if (!ownEntry(this._state.lineText, target)) {
            delete this._state.textWritten?.[target];
          }
          this.#presented.delete(target);
        }
        if (rule.reach === "line" || rule.reach === "marked") {
          this._clears.empty(ownEntry(this._state.lineText, target), target);
        }
        if (rule.recordsStamp) {
          this.#mark("textCleared", rule.reach === "path" ? [target] : this._clears.paths("text", target));
        }
        if (rendering) {
          await this.writeElements(target, elements, null, true);
        }
      }),
    );
  }

  #forget(target: string): void {
    delete this._state.text?.[target];
    delete this._state.writtenTexts?.[target];
    delete this._state.lineText?.[target];
    delete this._state.textPassed?.[target];
    delete this._state.textWritten?.[target];
    this.#presented.delete(target);
  }

  #notePassed(target: string): void {
    const passed = lineAt(this._state.line, target)?.passed;
    if (passed) {
      setOwnEntry((this._state.textPassed ??= {}), target, [...passed]);
    } else {
      delete this._state.textPassed?.[target];
    }
  }

  #append(state: TextState[], sequence: TextInstruction[]) {
    for (const e of sequence) {
      const prev = state.at(-1);
      if (
        prev &&
        !prev.effects?.length &&
        !e.effects?.length &&
        sameClasses(prev.classes, e.classes) &&
        JSON.stringify(prev.style || {}) === JSON.stringify(e.style || {})
      ) {
        prev.text = (prev.text ?? "") + e.text;
      } else {
        const s: TextState = { text: e.text };
        if (e.classes?.length) {
          s.classes = [...e.classes];
        }
        if (e.style) {
          s.style = e.style;
        }
        if (e.effects?.length) {
          s.effects = e.effects.map((entry) => ({ ...entry }));
        }
        state.push(s);
      }
    }
  }

  #presented = new Map<string, PresentedText>();

  settle(): void {
    this.#presented.clear();
  }

  #present(
    target: string,
    sequence: TextInstruction[],
    instant: boolean,
    time: number | undefined,
    shown: number,
  ) {
    const saved = ownEntry(this._state.text, target);
    const prior = saved
      ? (this.#presented.get(target)?.sequence ?? saved.map((s) => ({ ...s })))
      : [];
    this.#presented.set(target, {
      sequence: [...prior, ...sequence],
      time,
      lag: this._port.storyLag(),
      shown: prior.length + shown,
      complete: instant,
      current: sequence,
      currentShown: shown,
      line: lineAt(this._state.line, target),
    });
  }

  retime(from: number, clock: LineClock) {
    for (const presented of this.#presented.values()) {
      if (presented.time === from) {
        presented.time = clock.line;
        presented.clock = clock;
        presented.lag = this._port.storyLag();
      }
    }
  }

  #typedFor(target: string, el: Element, presented: PresentedText): TextInstruction[] | undefined {
    if (!this._tree.admits(el, presented.line, target)) {
      return undefined;
    }
    const states = (this._port.textFor(target, el) ?? []).map((s) => ({ ...s }));
    let strip = presented.current.reduce((n, e) => n + (e.text?.length ?? 0), 0);
    while (strip > 0 && states.length > 0) {
      const last = states.at(-1)!;
      const length = last.text?.length ?? 0;
      if (length <= strip) {
        states.pop();
        strip -= length;
      } else {
        last.text = last.text!.slice(0, length - strip);
        strip = 0;
      }
    }
    return [...states, ...presented.current];
  }

  #save(target: string, sequence: TextInstruction[]) {
    this._state.text ??= {};
    this.#append(ownList(this._state.text, target), sequence);
    this.#notePassed(target);
    const line = lineAt(this._state.line, target);
    if (line) {
      this._state.lineText ??= {};
      const written = ownList(this._state.lineText, target);
      const last = written.at(-1);
      if (last && sameLabels(last, line) && sameValue(last.passed, line.passed)) {
        this.#append(last.text, sequence);
        if (holdsWords(sequence)) {
          delete last.emptied;
        }
      } else {
        const entry: LineText = { ...line, text: [] };
        this.#append(entry.text, sequence);
        written.push(entry);
      }
    }
  }

  #stamps(): number[] {
    return [
      ...Object.values(this._state.textWritten ?? {}),
      ...Object.values(this._state.textCleared ?? {}),
    ];
  }

  #openLine() {
    this._state.textLine = Math.max(0, ...this.#stamps()) + 1;
  }

  #mark(kind: "textWritten" | "textCleared", targets: readonly string[], later = 0) {
    if (targets.length === 0) {
      return;
    }
    const line = (this._state.textLine ?? 0) + later;
    const stamped = (this._state[kind] ??= {});
    for (const target of targets) {
      Object.defineProperty(stamped, target, {
        value: line,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    const rank = new Map(
      [...new Set(this.#stamps())]
        .filter((v) => v > 0)
        .sort((a, b) => a - b)
        .map((v, i) => [v, i + 1]),
    );
    for (const stamps of [this._state.textWritten, this._state.textCleared]) {
      for (const key of Object.keys(stamps ?? {})) {
        stamps![key] = rank.get(stamps![key]!) ?? stamps![key]!;
      }
    }
    this._state.textLine = rank.get(line - later) ?? line - later;
  }

  async restore(target: string) {
    const state = ownEntry(this._state.text, target);
    if (!state) {
      return;
    }
    await this.restoreOnto(target, this._tree.textElements(target));
  }

  async restoreOnto(target: string, within: Element[]) {
    const passed = ownEntry(this._state.textPassed, target);
    const written = within.filter((el) => this._tree.limited(el) || !this._tree.passedBy(el, target, passed));
    const silent = written.filter((el) => this._port.emptyClear(target, el));
    if (silent.length > 0) {
      await this.writeElements(target, silent, null, true);
    }
    const elements = written.filter((el) => !silent.includes(el));
    if (silent.length > 0 && elements.length === 0) {
      return;
    }
    const state = ownEntry(this._state.text, target);
    const open = state ? elements.filter((el) => !this._tree.limited(el)) : [];
    const limited = elements.filter((el) => this._tree.limited(el));
    if (!state && limited.length === 0) {
      return;
    }
    const presented = this.#presented.get(target);
    const writeOpen = (subset: boolean) =>
      presented && !presented.complete
        ? this.writeElements(
            target,
            open,
            presented.sequence,
            false,
            this._motions.replayTime(presented),
            presented.shown,
            subset,
            false,
            presented.clock,
          )
        : this.writeElements(target, open, presented?.sequence ?? state ?? null, true, undefined, 0, subset);
    if (limited.length === 0) {
      await writeOpen(false);
      return;
    }
    await Promise.all([
      ...(open.length > 0 ? [writeOpen(true)] : []),
      ...limited.map((el) => {
        const typed =
          presented && !presented.complete
            ? this.#typedFor(target, el, presented)
            : undefined;
        return typed
          ? this.writeElements(
              target,
              [el],
              typed,
              false,
              this._motions.replayTime(presented!),
              typed.length - presented!.current.length + presented!.currentShown,
              true,
              false,
              presented!.clock,
            )
          : this.writeElements(target, [el], this._port.textFor(target, el) ?? null, true, undefined, 0, true);
      }),
    ]);
  }

  protected async applyChanges(
    target: string,
    sequence: TextInstruction[] | null,
    instant: boolean,
    time?: number,
    shown = 0,
  ) {
    const staying = (el: Element) => !sequence || !this._timeline.insideLeavingRoot(el);
    const elements = this._tree.textElements(target).filter(staying);
    const admitted = sequence
      ? this._tree.lineTargets(target, lineAt(this._state.line, target)).filter(
          (el) =>
            staying(el) &&
            (holdsWords(sequence) ||
              sequence.some((e) => e.control === "erase") ||
              !this._clears.marks(el)),
        )
      : elements;
    if (admitted.length === 0 && elements.length > 0) {
      return;
    }
    await this.writeElements(
      target,
      admitted,
      sequence,
      instant,
      time,
      shown,
      elements.some((el) => !admitted.includes(el)),
    );
  }

  async writeElements(
    target: string,
    targetEls: Element[],
    sequence: TextInstruction[] | null,
    instant: boolean,
    ...[time, shown = 0, subset = false, held = false, clock]: WriteTiming
  ) {
    const plan = writePlan(sequence, instant);
    if (!sequence) {
      targetEls = targetEls.filter((el) => !this._port.holdsRoom(el));
    }
    if (!sequence && this._composer.knownEmpty("text", targetEls)) {
      return;
    }
    if (plan.showsDuringBeat) {
      for (const el of targetEls) {
        this.overwritten.add(el);
      }
    }
    const moving = !instant && this._timeline.moving();
    const leaving = this.#leave(target, targetEls, plan);
    const writing = targetEls.filter((el) => !leaving.includes(el));
    const arriving = this.#show(writing, plan, moving);
    this.#noteWritten(writing, plan);
    if (targetEls.length === 0) {
      if (plan.showsDuringBeat) {
        this._port.warnUndeclaredWriteTarget(target);
      }
      return;
    }
    if (writing.length === 0) {
      return;
    }
    this._composer.flush();
    if (arriving.length > 0) {
      void this._timeline.present(arriving, "show");
    }
    await this.#send(
      { target, instant, time, shown, subset: subset || leaving.length > 0, held, ...(clock ? { clock } : {}) },
      plan.emittedSequence,
      writing,
    );
  }

  #leave(target: string, targetEls: Element[], { showsDuringBeat, timedClear }: WritePlan): Element[] {
    const immediateErase = !showsDuringBeat && !timedClear;
    const leaving = targetEls.filter(
      (targetEl) =>
        immediateErase &&
        this._timeline.leaves(targetEl, "text", (keepShown) =>
          this.hide(target, targetEl, keepShown),
        ),
    );
    for (const targetEl of leaving) {
      this._port.noteHidden(targetEl, true);
    }
    return leaving;
  }

  #show(writing: Element[], { finalEvents, timedClear, showsDuringBeat }: WritePlan, moving: boolean): Element[] {
    const arriving: Element[] = [];
    const released = showsDuringBeat
      ? writing.filter((el) => this._port.releaseRoom(el))
      : [];
    for (const targetEl of writing) {
      if (showsDuringBeat) {
        this._port.noteHidden(targetEl, false);
        const arrives = this._timeline.arrives(targetEl, "text", moving);
        if (arrives) {
          arriving.push(targetEl);
        }
        this._port.updateElementUncounted(targetEl, {
          style: { display: null },
          attributes: {
            text: finalEvents ? finalEvents.map((t) => t.text).join("") : null,
            ...(released.includes(targetEl) ? { [HELD_ROOM_ATTRIBUTE]: null } : {}),
            ...this._timeline.presenceMark(targetEl, arrives),
          },
        });
      } else if (timedClear || this._timeline.contentsOf(targetEl).size > 0) {
        this._port.updateElementUncounted(targetEl, { attributes: { text: null } });
      } else {
        this._port.noteHidden(targetEl, true);
        this._port.updateElementUncounted(targetEl, {
          style: { display: "none" },
          attributes: {
            text: null,
            ...this._timeline.settleMark(targetEl),
          },
        });
      }
    }
    return arriving;
  }

  #noteWritten(writing: Element[], { finalEvents }: WritePlan): void {
    this._composer.noteContent("text", writing, !finalEvents);
    for (const el of writing) {
      if (finalEvents) {
        this._tree.noteSlots(el);
      } else {
        this._timeline.contentsOf(el).delete("text");
        this._tree.forgetSlots(el);
      }
    }
  }

  #send(
    { target, instant, time, shown, subset, held, clock }: WrittenText,
    emittedSequence: TextInstruction[],
    writing: Element[],
  ): Promise<unknown> {
    const textEffects = this._port.textEffectsFor(emittedSequence);
    const words = instant ? [] : emittedSequence.slice(shown);
    const chosen = wordsWait(words, (event) => this.#effectEnds(event, textEffects));
    const waiting = !clock && !held;
    const entersLater = !chosen && waiting && typesOverTime(words) && this._composer.entersLater(writing);
    const waits = entersLater ? "resize" : chosen;
    const placed =
      clock && !instant && time != null
        ? placeText(emittedSequence, clockOf(clock, writing.map(({ id }) => id)), waits, time, shown)
        : { time, instructions: emittedSequence };
    const write = WriteTextMessage.type.request({
      target,
      instructions: placed.instructions,
      ...(textEffects ? { textEffects } : {}),
      instant,
      ...(placed.time != null ? { time: placed.time } : {}),
      ...(shown > 0 ? { shown } : {}),
      ...(held ? { held } : {}),
      ...(subset || this._port.namesWriteElements(target, writing)
        ? { elements: writing.map((el) => el.id) }
        : {}),
    });
    if (waiting && waits) {
      const hold = openingHold(words);
      this._composer.noteWaiting(write, writing, {
        waits,
        until: entersLater ? [] : [...new Set(writing.map((el) => this._timeline.boxEnd(el).id))],
        ...(hold > 0 ? { hold } : {}),
      });
    }
    const timed = waits !== undefined || writesOnReached(words);
    if (waiting && !timed && holdsWords(words)) {
      this._composer.noteUnasked(write);
    }
    return this._port.emitSettled(this._composer.onBeat(write, waiting && timed));
  }

  #effectEnds(event: TextInstruction, textEffects: Record<string, TextEffect> | undefined): boolean {
    return Boolean(
      event.effects?.some((entry) => {
        const fx = ownEntry(textEffects, entry.name);
        return (
          fx != null &&
          fx.timing?.iterations !== "infinite" &&
          (fx.timing?.iterations == null ||
            Number.isFinite(fx.timing.iterations))
        );
      }),
    );
  }

  empty(target: string, within: (el: Element) => boolean): void {
    const elements = this._tree.clearReach(target, "marked", this._state.line).filter(
      (el) => within(el) && this._timeline.contentsOf(el).has("text"),
    );
    for (const el of elements) {
      const contents = this._timeline.contentsOf(el);
      contents.delete("text");
      const keepShown = contents.size > 0;
      const presence = this._timeline.settleMark(el);
      if (keepShown) {
        this._port.updateElementUncounted(el, { attributes: presence });
      } else {
        this._port.noteHidden(el, true);
      }
      this._tree.forgetSlots(el);
      this.hide(target, el, keepShown);
    }
  }

  protected hide(target: string, targetEl: Element, keepShown: boolean) {
    if (!keepShown) {
      this._composer.noteContent("text", [targetEl], true);
      this._port.holdRooms(targetEl);
      if (this._port.holdsRoom(targetEl)) {
        return;
      }
    }
    this._port.updateElementUncounted(
      targetEl,
      keepShown
        ? { attributes: { text: null } }
        : {
            style: { display: "none" },
            attributes: { text: null, [PRESENCE_ATTRIBUTE]: null },
          },
    );
    this._composer.noteContent("text", [targetEl], true);
    this._composer.flush();
    void this._port.emitSettled(
      WriteTextMessage.type.request({
        target,
        instructions: [],
        instant: true,
        elements: [targetEl.id],
      }),
    );
  }
}
