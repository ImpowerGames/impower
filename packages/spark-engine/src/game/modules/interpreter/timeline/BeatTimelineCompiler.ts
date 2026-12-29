import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { isStartAfterValue } from "@impower/sparkdown/src/compiler/syntax";
import type {
  AudioInstruction,
  CutsceneInstruction,
  ImageInstruction,
  LayoutInstruction,
  LoadInstruction,
  TextInstruction,
  WithInstruction,
} from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownList } from "../../../core/utils/ownEntry";
import type { InterpreterContextView } from "../context/InterpreterContextView";
import { isWhitespace } from "../parse/storyLineTokens";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions, LineOpening } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import type { Typewriter } from "../types/Typewriter";
import { holdOpenings, holdTextsAfter, orderLineStart } from "../utils/lineStart";
import { stressPhrases } from "../utils/stressPhrases";

const VOICING_CONTROLS: ReadonlySet<string> = new Set(["play", "start", "queue"]);

interface SynthTone {
  time?: number;
  speed?: number;
  bend?: number;
}

interface TimelineState {
  readonly result: Instructions;
  readonly synthEvents: Record<string, SynthTone[]>;
  readonly spans: [number, number][];
  readonly beeps: number[];
  readonly character: string | undefined;
  readonly speaker: string | undefined;
  readonly debug: boolean;
  voiced: boolean;
  readonly opening: LineOpening;
  readonly typed: WeakSet<TextInstruction>;
  readonly shown: WeakSet<TextInstruction>;
  readonly waits: LayoutInstruction[];
  readonly afterWait: Set<string>;
  worded: boolean;
  hold: number;
  time: number;
}

export class BeatTimelineCompiler {
  protected readonly _contextView: InterpreterContextView;

  constructor(contextView: InterpreterContextView) {
    this._contextView = contextView;
  }

  compile(
    allPhrases: Phrase[],
    uuids: string[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    this.applyPunctuationAndProsody(allPhrases, options);

    const state = this.createTimelineState(uuids, target, options);
    let reached = false;
    for (const phrase of allPhrases) {
      const phraseTarget = phrase.target || "";
      const isWrite = Boolean(phrase.writeDirective);
      const isUnvoiced = Boolean(phrase.unvoiced);
      const typewriterTarget = phrase.typewriterTarget ?? phraseTarget;
      const typewriter = this._contextView.typewriterFor(
        typewriterTarget,
        isWrite || isUnvoiced ? undefined : options,
      );
      const fadeDuration = typewriter?.fade_duration ?? 0;
      let startsWrite = Boolean(phrase.writeStart);
      if (phrase.writeOpens) reached = state.opening.over;
      for (const chunk of phrase.chunks ?? []) {
        if (chunk.shown) this.settleShownChunk(chunk);
        this.passWaits(state, chunk, isWrite);
        if (chunk.text != null) {
          if (isWrite) {
            this.emitWriteText(state, phraseTarget, chunk, typewriter, startsWrite, reached);
            startsWrite = false;
          } else {
            this.emitTextAndSpeech(state, phraseTarget, chunk, typewriter, isUnvoiced);
            if (this.isLineWord(chunk, options)) state.opening.over = true;
          }
        }
        if (chunk.tag) {
          this.emitDirectiveInstructions(state, phraseTarget, chunk, fadeDuration);
          if (this.waitsPastOpening(chunk)) state.opening.over = true;
        }
        if (chunk.duration) {
          if (!isWrite) {
            if (chunk.text == null) {
              state.result.timed = true;
              state.opening.over = true;
            }
            if (!isUnvoiced) this.recordSyllableTone(state, phraseTarget, chunk);
          }
        }
        state.time += chunk.duration;
      }
    }

    this.emitTypewriterSynth(state);
    return state.result;
  }

  protected startsAfterWait(chunk: Chunk): boolean {
    return this.isWritten(chunk) || (chunk.text == null && chunk.duration > 0) || chunk.tag === "image" || chunk.tag === "audio";
  }

  protected isWritten(chunk: Chunk): boolean {
    return !chunk.shown && !chunk.inPair && Boolean(chunk.text?.trim());
  }

  protected passWaits(state: TimelineState, chunk: Chunk, isWrite: boolean): void {
    const word = !isWrite && this.isWritten(chunk);
    if (state.waits.length > 0 && (word || (!state.worded && this.startsAfterWait(chunk)))) {
      state.waits.forEach((event) => (event.holdsWords = true));
      Object.keys(state.result.text ?? {}).forEach((target) => state.afterWait.add(target));
    }
    state.worded ||= word;
  }

  protected waitsPastOpening(chunk: Chunk): boolean {
    return Boolean(chunk.clauses?.wait) && (chunk.tag !== "image" || chunk.control === "animate");
  }

  protected isLineWord(chunk: Chunk, options?: InstructionOptions): boolean {
    const standingName = options?.cueShown || (options?.inCue && !chunk.duration);
    return !standingName && this.isWritten(chunk);
  }

  applyPunctuationAndProsody(allPhrases: Phrase[], options?: InstructionOptions): void {
    for (const phrase of allPhrases) {
      if (phrase.chunks) {
        this.applyPhrasePunctuation(
          phrase,
          phrase.writeDirective || phrase.unvoiced ? undefined : options,
        );
      }
    }
    const character = options?.character;
    if (character && this._contextView.shouldApplyProsody) {
      const spoken = allPhrases.filter((phrase) => !phrase.writeDirective && !phrase.unvoiced);
      const prosody = this._contextView.lookupContextValue("prosody", character);
      const inflection = this._contextView.lookupContextValue("inflection", character);
      stressPhrases(spoken, prosody, inflection, (phraseTarget) =>
        this._contextView.typewriterFor(phraseTarget, options),
      );
    }
  }

  protected buildTextEvent(
    state: TimelineState,
    chunk: Chunk,
    typewriter: Typewriter | undefined,
  ): TextInstruction {
    const fadeDuration = typewriter?.fade_duration ?? 0;
    const letterPause = typewriter?.letter_pause ?? 0;
    const event: TextInstruction = { control: "show", text: chunk.text! };
    this.placeText(state, event);
    if (isStartAfterValue(typewriter?.start_after)) event.start_after = typewriter.start_after;
    if (chunk.shown) state.shown.add(event);
    else if (letterPause > 0 && chunk.speed > 0) state.typed.add(event);
    if (fadeDuration && !chunk.shown) event.over = fadeDuration;
    if (chunk.centered) {
      event.style ??= {};
      event.style["text-align"] = "center";
    }
    if (chunk.raw) {
      event.style ??= {};
      event.style["white-space"] = "pre";
    }
    if (chunk.classes?.length) {
      event.classes = [...chunk.classes];
    }
    if (chunk.look) {
      event.style = { ...event.style, ...chunk.look };
    }
    this.applyTextAnimationsAndDebug(event, chunk, letterPause, state.debug);
    return event;
  }

  protected holdLoneLetters({ result, typed, shown }: TimelineState): void {
    for (const events of [...Object.values(result.text ?? {}), ...Object.values(result.writes ?? {})]) {
      const [first, ...others] = events.filter((event) => event.control === "show" && !event.reached && !shown.has(event));
      if (first && others.length === 0 && typed.has(first)) {
        first.start_after ??= "resize";
      }
    }
  }

  protected placeText(state: TimelineState, event: TextInstruction): void {
    const time = state.hold + state.time;
    if (time) event.after = time;
    if (state.hold > 0) event.wordsAfter = state.hold;
  }

  protected emitWriteText(
    state: TimelineState,
    target: string,
    chunk: Chunk,
    typewriter: Typewriter | undefined,
    replace: boolean,
    reached: boolean,
  ): void {
    if (chunk.text == null) return;
    const event = this.buildTextEvent(state, chunk, typewriter);
    if (reached) event.reached = true;
    if (replace) event.replace = true;
    state.result.writes ??= {};
    ownList(state.result.writes, target);
    state.result.writes[target]!.push(event);
  }

  emitTextAndSpeech(
    state: TimelineState,
    target: string,
    chunk: Chunk,
    typewriter: Typewriter | undefined,
    unvoiced = false,
  ): void {
    if (chunk.text == null) return;
    const letterPause = typewriter?.letter_pause ?? 0;
    const event = this.buildTextEvent(state, chunk, typewriter);
    state.result.text ??= {};
    ownList(state.result.text, target);
    state.result.text[target]!.push(event);
    if (state.waits.some((wait) => wait.holdsWords)) state.afterWait.add(target);

    const spoken = !unvoiced && chunk.voiced && chunk.speed > 0 ? letterPause / chunk.speed : 0;
    if (state.speaker && spoken > 0) {
      const last = state.spans.at(-1);
      if (last && Math.abs(last[1] - state.time) < 1e-9) {
        last[1] = state.time + spoken;
      } else {
        state.spans.push([state.time, state.time + spoken]);
      }
    }
  }

  emitDirectiveInstructions(
    state: TimelineState,
    target: string,
    chunk: Chunk,
    fadeDuration: number,
  ): void {
    if (chunk.tag === "text" && chunk.control === "erase") {
      const event: TextInstruction = { control: "erase", text: "" };
      this.placeText(state, event);
      if (state.opening.over) event.reached = true;
      state.result.writes ??= {};
      ownList(state.result.writes, target);
      state.result.writes[target]!.push(event);
    } else if (chunk.tag === "image") {
      this.emitImageInstruction(state, target, chunk, fadeDuration);
    } else if (chunk.tag === "load") {
      this.emitLoadInstructions(state, chunk);
    } else if (chunk.tag === "cutscene" && chunk.target) {
      this.emitCutsceneInstruction(state, chunk);
    } else if (chunk.tag === "layout") {
      this.emitLayoutInstruction(state, chunk);
    } else if (chunk.tag === "audio") {
      this.emitAudioInstruction(state, target, chunk);
    }
  }

  emitTypewriterSynth(state: TimelineState): void {
    for (const [synthName, tones] of Object.entries(state.synthEvents)) {
      state.result.audio ??= {};
      state.result.audio["typewriter"] ??= [];
      state.result.audio["typewriter"]!.push({
        control: "play",
        assets: [
          synthName +
            "~" +
            tones.map((tone) => `t${tone.time}s${tone.speed}b${tone.bend}`).join("~"),
        ],
      });
    }
    if (state.speaker && (state.spans.length > 0 || state.voiced)) {
      state.result.speech = {
        character: state.speaker,
        spans: state.spans,
        ...(state.beeps.length > 0 ? { beeps: state.beeps } : {}),
        ...(state.voiced ? { voiced: state.voiced } : {}),
      };
    }
    state.result.end = state.time;
    this.holdLoneLetters(state);
    holdTextsAfter(state.result, state.afterWait, state.shown);
    if (state.hold > 0) {
      state.result.wordsAfter = state.hold;
      holdOpenings(state.result);
    }
    orderLineStart(state.result);
    if (!state.result.imageOrder?.some((target) => this._contextView.hasCharacter(target))) {
      delete state.result.imageOrder;
    }
  }

  protected createTimelineState(
    uuids: string[],
    target: string,
    options?: InstructionOptions,
  ): TimelineState {
    const result: Instructions = { end: 0 };
    if (uuids.length > 0) {
      result.uuids = uuids;
    }
    if (options?.choice) {
      result.choices ??= [];
      result.choices.push(target);
    }
    const character = options?.character;
    return {
      result,
      synthEvents: {},
      spans: [],
      beeps: [],
      character,
      speaker: options?.spoken ? character : undefined,
      debug: this._contextView.isDebugging,
      voiced: false,
      opening: options?.opening ?? { over: false },
      typed: new WeakSet(),
      shown: new WeakSet(),
      waits: [],
      afterWait: new Set(),
      worded: false,
      hold: 0,
      time: options?.delay || 0,
    };
  }

  protected settleShownChunk(chunk: Chunk): void {
    chunk.duration = 0;
    chunk.voiced = false;
    chunk.voicedSyllable = false;
    chunk.punctuatedSyllable = false;
  }

  protected applyPhrasePunctuation(phrase: Phrase, options?: InstructionOptions): void {
    const chunks = phrase.chunks!;
    const target = phrase.typewriterTarget ?? (phrase.target || "");
    const typewriter = this._contextView.typewriterFor(target, options);
    const letterPause = typewriter?.letter_pause ?? 0;
    const interjectionPause = typewriter?.punctuated_pause_scale ?? 1;
    const punctuatedMatcher = this._contextView.getMatcher(typewriter?.punctuated);
    for (let c = chunks.length - 1; c >= 0; c -= 1) {
      const chunk = chunks[c]!;
      if (!chunk.voiced) {
        chunk.voicedSyllable = false;
      } else {
        break;
      }
    }
    if (!phrase.text || !punctuatedMatcher?.test(phrase.text)) return;
    const typewriterSynth = this._contextView.lookupContextValue("synth", target, "typewriter");
    const minSynthDuration = this._contextView.getMinSynthDuration(typewriterSynth);
    for (const chunk of chunks) {
      if (chunk.text && !isWhitespace(chunk.text) && !chunk.timingContinues) {
        chunk.punctuatedSyllable = true;
        chunk.duration = Math.max(minSynthDuration, letterPause * interjectionPause);
      }
    }
  }

  protected applyTextAnimationsAndDebug(
    event: TextInstruction,
    chunk: Chunk,
    letterPause: number,
    debug: boolean,
  ): void {
    if (chunk.effects?.length) {
      const effects = chunk.effects.filter((entry) =>
        Boolean(this._contextView.textEffectFor(entry.name)),
      );
      if (effects.length > 0) {
        event.effects = effects.map((entry) => ({
          name: entry.name,
          index: entry.index,
        }));
      }
    }
    if (debug) {
      if (chunk.duration > letterPause) {
        event.style ??= {};
        event.style["background_color"] = `hsla(0, 100%, 50%, ${0.5 - letterPause / chunk.duration})`;
      }
      if (chunk.voicedSyllable) {
        event.style ??= {};
        event.style["background_color"] = "hsl(185, 100%, 50%)";
      }
    }
  }

  protected emitImageInstruction(
    state: TimelineState,
    target: string,
    chunk: Chunk,
    fadeDuration: number,
  ): void {
    const event: ImageInstruction = {
      control: (chunk.control || "show") as ImageInstruction["control"],
      assets: chunk.assets,
    };
    const startsWithLine = !state.opening.over && event.control !== "animate";
    if (startsWithLine) event.startsWithLine = true;
    const time = startsWithLine ? state.hold : state.time;
    this.placeInBeat(event, time, chunk.clauses?.after);
    const usingValue = chunk.clauses?.using;
    if (typeof usingValue === "string" && usingValue) {
      event.using = usingValue;
    } else if (fadeDuration) {
      event.over = fadeDuration;
    }
    if (chunk.with) event.with = this.timedEntries(chunk.with, time);
    if (chunk.clauses) this.applyImageClauses(event, chunk.clauses);
    if (chunk.clauses?.wait) {
      const hold = this._contextView.pictureHold(chunk, event.over);
      if (startsWithLine && hold > 0) {
        state.hold += hold;
        state.result.timed = true;
      } else {
        chunk.duration += hold;
      }
    }
    state.result.image ??= {};
    ownList(state.result.image, target);
    state.result.image[target]!.push(event);
    (state.result.imageOrder ??= []).push(target);
  }

  protected applyImageClauses(
    event: ImageInstruction,
    clauses: NonNullable<Chunk["clauses"]>,
  ): void {
    if (clauses.over != null) event.over = clauses.over;
    if (clauses.ease != null) event.ease = clauses.ease;
    if (typeof clauses.morph === "string" && clauses.morph) event.morph = clauses.morph;
    if (typeof clauses.at === "string" && clauses.at) event.at = clauses.at;
    if (typeof clauses.to === "string" && clauses.to) event.to = clauses.to;
    if (clauses.loop) event.loop = true;
    if (clauses.once) event.once = true;
    if (clauses.mute) event.mute = true;
  }

  protected emitLoadInstructions(state: TimelineState, chunk: Chunk): void {
    const names = [chunk.target, ...(chunk.assets ?? [])].filter((name): name is string =>
      Boolean(name),
    );
    for (const name of names) {
      const event: LoadInstruction = { name };
      if (chunk.clauses?.using != null) event.using = chunk.clauses.using;
      state.result.load ??= [];
      state.result.load.push(event);
    }
  }

  protected emitCutsceneInstruction(state: TimelineState, chunk: Chunk): void {
    const event: CutsceneInstruction = { name: chunk.target! };
    if (chunk.clauses?.loop) event.loop = true;
    if (chunk.clauses?.mute) event.mute = true;
    if (chunk.clauses?.using != null) event.using = chunk.clauses.using;
    state.result.cutscene ??= [];
    state.result.cutscene.push(event);
  }

  protected emitLayoutInstruction(state: TimelineState, chunk: Chunk): void {
    if (!chunk.target) return;
    const event: LayoutInstruction = {
      control: (chunk.control || LayoutVerb.open) as LayoutVerb,
      name: chunk.target,
    };
    if (chunk.to) event.to = chunk.to;
    const time = state.hold + state.time;
    this.placeInBeat(event, time, chunk.clauses?.after);
    if (chunk.with) event.with = this.timedEntries(chunk.with, time);
    const usingValue = chunk.clauses?.using;
    if (typeof usingValue === "string" && usingValue) event.using = usingValue;
    if (chunk.clauses) {
      if (chunk.clauses.over != null) event.over = chunk.clauses.over;
      if (chunk.clauses.ease != null) event.ease = chunk.clauses.ease;
      if (chunk.clauses.wait) {
        event.wait = true;
        state.waits.push(event);
      }
    }
    state.result.layout ??= [];
    state.result.layout.push(event);
  }

  protected emitAudioInstruction(state: TimelineState, target: string, chunk: Chunk): void {
    const event: AudioInstruction = {
      control: (chunk.control || "play") as AudioInstruction["control"],
      assets: chunk.assets,
    };
    if (target === "voice" && VOICING_CONTROLS.has(event.control) && chunk.assets?.length) {
      state.voiced = true;
    }
    if (state.time) event.after = state.time;
    if (chunk.clauses) this.applyAudioClauses(event, chunk.clauses);
    state.result.audio ??= {};
    ownList(state.result.audio, target);
    state.result.audio[target]!.push(event);
  }

  protected applyAudioClauses(
    event: AudioInstruction,
    clauses: NonNullable<Chunk["clauses"]>,
  ): void {
    if (clauses.after) event.after = (event.after ?? 0) + clauses.after;
    if (clauses.over) event.over = clauses.over;
    if (clauses.unmute) event.to = 1;
    if (typeof clauses.to === "number") event.to = clauses.to;
    if (clauses.mute) event.to = 0;
    if (clauses.loop) event.loop = true;
    if (clauses.once) event.loop = false;
    if (clauses.now) event.now = clauses.now;
  }

  protected recordSyllableTone(state: TimelineState, target: string, chunk: Chunk): void {
    if (chunk.punctuatedSyllable) {
      const synthName = this._contextView.lookupContextValueName("synth", "typewriter");
      ownList(state.synthEvents, synthName);
      state.synthEvents[synthName]!.push({
        time: state.time,
        speed: chunk.speed ?? 1,
        bend: chunk.pitch ?? 0,
      });
    } else if (chunk.voicedSyllable) {
      const synthName = state.character
        ? this._contextView.lookupContextValueName("synth", state.character, "character")
        : this._contextView.lookupContextValueName("synth", target || "", "typewriter");
      ownList(state.synthEvents, synthName);
      state.synthEvents[synthName]!.push({
        time: state.time,
        speed: chunk.speed ?? 1,
        bend: chunk.pitch ?? 0,
      });
      if (state.speaker) state.beeps.push(state.time);
    }
  }

  protected timedEntries(entries: readonly WithInstruction[], time: number): WithInstruction[] {
    return entries.map((entry) =>
      entry.after != null
        ? { ...entry, after: time + entry.after }
        : time
          ? { ...entry, after: time, afterIsBeatOffset: true }
          : { ...entry },
    );
  }

  protected placeInBeat(
    event: ImageInstruction | LayoutInstruction,
    time: number,
    written: unknown,
  ): void {
    if (typeof written === "number") {
      event.after = time + written;
    } else if (time) {
      event.after = time;
      event.afterIsBeatOffset = true;
    }
  }
}
