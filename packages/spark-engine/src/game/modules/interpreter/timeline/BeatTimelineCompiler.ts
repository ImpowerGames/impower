import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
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
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import type { Typewriter } from "../types/Typewriter";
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
    for (const phrase of allPhrases) {
      const phraseTarget = phrase.target || "";
      const isWrite = Boolean(phrase.writeDirective);
      const typewriter = this._contextView.typewriterFor(
        phraseTarget,
        isWrite ? undefined : options,
      );
      const fadeDuration = typewriter?.fade_duration ?? 0;
      let startsWrite = Boolean(phrase.writeStart);
      for (const chunk of phrase.chunks ?? []) {
        if (chunk.shown) this.settleShownChunk(chunk);
        if (chunk.text != null) {
          if (isWrite) {
            this.emitWriteText(state, phraseTarget, chunk, typewriter, startsWrite);
            startsWrite = false;
          } else {
            this.emitTextAndSpeech(state, phraseTarget, chunk, typewriter);
          }
        }
        if (chunk.tag) {
          this.emitDirectiveInstructions(state, phraseTarget, chunk, fadeDuration);
        }
        if (chunk.duration) {
          if (!isWrite) {
            if (chunk.text == null) state.result.timed = true;
            this.recordSyllableTone(state, phraseTarget, chunk);
          }
        }
        state.time += chunk.duration;
      }
    }

    this.emitTypewriterSynth(state);
    return state.result;
  }

  applyPunctuationAndProsody(allPhrases: Phrase[], options?: InstructionOptions): void {
    for (const phrase of allPhrases) {
      if (phrase.chunks) {
        this.applyPhrasePunctuation(phrase, phrase.writeDirective ? undefined : options);
      }
    }
    const character = options?.character;
    if (character && this._contextView.shouldApplyProsody) {
      const spoken = allPhrases.filter((phrase) => !phrase.writeDirective);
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
    const animationOffset = typewriter?.animation_offset ?? 0;
    const event: TextInstruction = { control: "show", text: chunk.text! };
    if (state.time) event.after = state.time;
    if (fadeDuration && !chunk.shown) event.over = fadeDuration;
    if (chunk.centered) {
      event.style ??= {};
      event.style["text-align"] = "center";
    }
    if (chunk.raw) {
      event.style ??= {};
      event.style["white-space"] = "pre";
    }
    if (chunk.look) {
      event.style = { ...event.style, ...chunk.look };
    }
    this.applyTextAnimationsAndDebug(event, chunk, letterPause, animationOffset, state.debug);
    return event;
  }

  protected emitWriteText(
    state: TimelineState,
    target: string,
    chunk: Chunk,
    typewriter: Typewriter | undefined,
    replace: boolean,
  ): void {
    if (chunk.text == null) return;
    const event = this.buildTextEvent(state, chunk, typewriter);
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
  ): void {
    if (chunk.text == null) return;
    const letterPause = typewriter?.letter_pause ?? 0;
    const event = this.buildTextEvent(state, chunk, typewriter);
    state.result.text ??= {};
    ownList(state.result.text, target);
    state.result.text[target]!.push(event);

    const spoken = chunk.voiced && chunk.speed > 0 ? letterPause / chunk.speed : 0;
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
      if (state.time) event.after = state.time;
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
    const target = phrase.target || "";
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
    animationOffset: number,
    debug: boolean,
  ): void {
    const animations = (
      [
        ["wavy", chunk.wavy ?? 0],
        ["shaky", chunk.shaky ?? 0],
      ] as const
    ).flatMap(([name, offset]) => {
      const animation = offset ? this._contextView.animationFor(name) : undefined;
      return animation
        ? [
            {
              animation_name: animation.$name,
              animation_timing_function: animation.timing.easing,
              animation_iteration_count: animation.timing.iterations,
              animation_duration: animation.timing.duration,
              animation_delay: offset * animationOffset * -1,
            },
          ]
        : [];
    });
    if (chunk.wavy || chunk.shaky) event.style ??= {};
    if (animations.length > 0) {
      event.style!["display"] = "inline-block";
      for (const key of Object.keys(animations[0]!) as (keyof (typeof animations)[0])[]) {
        event.style![key] =
          animations.length === 1
            ? animations[0]![key]
            : animations.map((a) => a[key]).join(",");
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
    this.placeInBeat(event, state.time, chunk.clauses?.after);
    const usingValue = chunk.clauses?.using;
    if (typeof usingValue === "string" && usingValue) {
      event.using = usingValue;
    } else if (fadeDuration) {
      event.over = fadeDuration;
    }
    if (chunk.with) event.with = this.timedEntries(chunk.with, state.time);
    if (chunk.clauses) this.applyImageClauses(event, chunk.clauses);
    if (chunk.clauses?.wait) {
      chunk.duration += this._contextView.pictureHold(chunk, event.over);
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
    const isNavigate = chunk.control === LayoutVerb.navigate;
    const screen = isNavigate ? chunk.target || "" : "";
    const layoutName = isNavigate ? chunk.assets?.[0] || "" : chunk.target || "";
    if (!layoutName && !screen) return;
    const event: LayoutInstruction = {
      control: (chunk.control || LayoutVerb.open) as LayoutVerb,
      name: layoutName,
    };
    if (screen) event.screen = screen;
    this.placeInBeat(event, state.time, chunk.clauses?.after);
    if (chunk.with) event.with = this.timedEntries(chunk.with, state.time);
    const usingValue = chunk.clauses?.using;
    if (typeof usingValue === "string" && usingValue) event.using = usingValue;
    if (chunk.clauses) {
      if (chunk.clauses.over != null) event.over = chunk.clauses.over;
      if (chunk.clauses.ease != null) event.ease = chunk.clauses.ease;
      if (chunk.clauses.wait) event.wait = true;
    }
    const key = layoutName || screen;
    state.result.layout ??= {};
    ownList(state.result.layout, key);
    state.result.layout[key]!.push(event);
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
