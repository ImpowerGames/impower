import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  splitPartLines,
  trimParts,
  type CompiledDirective,
  type CompiledTag,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import { EFFECT_TAGS, LOOK_TAGS } from "@impower/sparkdown/src/display/storyTags";
import { mergeClasses, mergeStyles, sameClasses } from "../../ui/utils/parseRichText";
import type { Matcher } from "../classes/helpers/Matcher";
import type { InterpreterContextView } from "../context/InterpreterContextView";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import { getSyllableLength } from "../utils/getSyllableLength";
import {
  cellsOf,
  isDash,
  isSpace,
  isWhitespace,
  parsePairParts,
  sameLook,
  stressPauseScale,
  type Cell,
  type StressPauseMark,
} from "./storyLineTokens";
import {
  buildInlineTextDirectivePhrases,
  buildTextDirectivePhrases,
} from "./textDirectivePhrases";

const SHOWN_END: CompiledTag = { name: "" };
const PREFIX_START: CompiledTag = { name: "$prefix_start" };
const PREFIX_END: CompiledTag = { name: "$prefix_end" };
const SUFFIX_START: CompiledTag = { name: "$suffix_start" };
const SUFFIX_END: CompiledTag = { name: "$suffix_end" };

interface ScannedLine {
  readonly cells: readonly Cell[];
  readonly chars: readonly string[];
}

interface ActiveLook {
  name: string;
  className?: string;
  style?: Record<string, string>;
  level?: number;
  persistsAcrossLines?: boolean;
}

interface ActiveEffect {
  tag: string;
  name: string;
  level: number;
  letters: number;
  persistsAcrossLines?: boolean;
}

interface LineTimingConfig {
  letterPause: number;
  wordPause: number;
  phrasePause: number;
  emDashPause: number;
  pauseScales: [StressPauseMark, number][];
  syllableLength: number;
  voicedMatcher: Matcher | undefined;
  yelledMatcher: Matcher | undefined;
  tildeEffect: string;
  colonEffect: string;
}

interface LineScanState {
  readonly textTarget: string;
  readonly character: string | undefined;
  readonly options: InstructionOptions | undefined;
  readonly allPhrases: Phrase[];
  readonly noticedImages: string[];
  readonly noticedAudio: string[];
  linePhrases: Phrase[];
  timing: LineTimingConfig;
  consecutiveLettersLength: number;
  word: string;
  hadWord: boolean;
  wordPaused: boolean;
  dashLength: number;
  spaceLength: number;
  phrasePauseLength: number;
  phraseUnpauseLength: number;
  escaped: boolean;
  hidden: boolean;
  currChunk: Chunk | undefined;
  showing: boolean;
  shownEvents: number;
  inPrefix: boolean;
  spanRaw: boolean;
  alignModifier: string;
  speedModifier: number;
  pitchModifier: number | undefined;
  readonly looks: ActiveLook[];
  readonly effects: ActiveEffect[];
  classes: string[] | undefined;
  look: Record<string, string> | undefined;
}

export interface StoryLineParseResult {
  phrases: Phrase[];
  noticedImages: string[];
  noticedAudio: string[];
  shownEvents?: number;
}

export interface StoryDirectiveHooks {
  createImageChunk?: (directive: CompiledDirective) => Chunk;
  createAudioChunk?: (directive: CompiledDirective) => Chunk;
  createLayoutChunk?: (directive: CompiledDirective) => Chunk;
  createCutsceneChunk?: (directive: CompiledDirective) => Chunk;
}

const startNewPhrase = (state: LineScanState): void => {
  state.consecutiveLettersLength = 0;
  state.word = "";
  state.dashLength = 0;
  state.spaceLength = 0;
  state.phrasePauseLength = 0;
  state.phraseUnpauseLength = 0;
  state.currChunk = undefined;
  state.escaped = false;
};

const computeLook = (looks: readonly ActiveLook[]): {
  classes: string[] | undefined;
  look: Record<string, string> | undefined;
} => {
  const classes = mergeClasses(
    looks.map((entry) => (entry.className ? [entry.className] : undefined)),
  );
  const styles = looks
    .map((entry) => entry.style)
    .filter((s): s is Record<string, string> => Boolean(s && Object.keys(s).length > 0));
  const merged = styles.length > 0 ? mergeStyles(styles) : undefined;
  return {
    classes,
    look: merged && Object.keys(merged).length > 0 ? merged : undefined,
  };
};

const resetLineTags = (state: LineScanState): void => {
  const keptLooks = state.looks.filter((entry) => entry.persistsAcrossLines);
  state.looks.length = 0;
  state.looks.push(...keptLooks);
  const keptEffects = state.effects.filter((entry) => entry.persistsAcrossLines);
  state.effects.length = 0;
  state.effects.push(...keptEffects);
  const computed = computeLook(state.looks);
  state.classes = computed.classes;
  state.look = computed.look;
  state.alignModifier = "";
  state.speedModifier = 1;
  state.pitchModifier = undefined;
  state.hidden = false;
};

export class StoryLineParser {
  protected readonly _contextView: InterpreterContextView;

  protected readonly _hooks?: StoryDirectiveHooks;

  constructor(contextView: InterpreterContextView, hooks?: StoryDirectiveHooks) {
    this._contextView = contextView;
    this._hooks = hooks;
  }

  parse(
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
    inherited?: { looks: readonly ActiveLook[]; effects: readonly ActiveEffect[] },
  ): StoryLineParseResult {
    const state = this.createScanState(target, options, inherited);
    const baseRuns: readonly StoryPart[] = options?.shown
      ? [...options.shown, { kind: "tag", tag: SHOWN_END }, ...(content ?? [])]
      : (content ?? []);
    const trimmed = trimParts(baseRuns);
    const effectNames = this._contextView.effectNames;
    const prefixParts = options?.prefix ? parsePairParts(options.prefix, effectNames) : [];
    const suffixParts = options?.suffix ? parsePairParts(options.suffix, effectNames) : [];
    const runs = this.wrapPairRuns(trimmed, prefixParts, suffixParts, options);
    const lines = splitPartLines(runs);
    for (let l = 0; l < lines.length; l += 1) {
      const firstPart = lines[l]![0];
      const startsWithPrefix =
        firstPart?.kind === "tag" && firstPart.tag === PREFIX_START;
      const line = startsWithPrefix
        ? lines[l]!
        : trimParts(lines[l]!, { end: false });
      resetLineTags(state);
      const linePhrases = this.processLine(state, line);
      if (l < lines.length - 1) {
        const hasFollowingLineWord = lines
          .slice(l + 1)
          .some((nextLine) => this.hasFollowingVisibleWord(cellsOf(nextLine), -1, false));
        this.appendLineBreak(state, line, linePhrases, hasFollowingLineWord);
      }
    }
    if (state.showing) this.closeShown(state);
    return {
      phrases: state.allPhrases,
      noticedImages: state.noticedImages,
      noticedAudio: state.noticedAudio,
      ...(options?.shown ? { shownEvents: state.shownEvents } : {}),
    };
  }

  protected wrapPairRuns(
    trimmed: StoryPart[],
    prefixParts: StoryPart[],
    suffixParts: StoryPart[],
    options?: InstructionOptions,
  ): StoryPart[] {
    if (prefixParts.length === 0 && suffixParts.length === 0) return trimmed;
    const out = [...trimmed];
    if (prefixParts.length > 0) {
      const wrapped: StoryPart[] = [
        { kind: "tag", tag: PREFIX_START },
        ...prefixParts,
        { kind: "tag", tag: PREFIX_END },
      ];
      let insertAt = 0;
      if (options?.shown && !options.prefixShown) {
        const shownEndIndex = out.findIndex(
          (part) => part.kind === "tag" && part.tag === SHOWN_END,
        );
        if (shownEndIndex >= 0) insertAt = shownEndIndex + 1;
      }
      let sawNonInlineDirective = false;
      while (insertAt < out.length) {
        const part = out[insertAt]!;
        if (part.kind === "directive" && !part.directive.inline) {
          sawNonInlineDirective = true;
          insertAt += 1;
          continue;
        }
        if (sawNonInlineDirective && part.kind === "text") {
          const match = /^[ \t\r\n]+/.exec(part.text);
          if (match) {
            if (match[0].length === part.text.length) {
              insertAt += 1;
              continue;
            }
            out.splice(
              insertAt,
              1,
              { kind: "text", text: match[0] },
              { kind: "text", text: part.text.slice(match[0].length) },
            );
            insertAt += 1;
          }
        }
        break;
      }
      out.splice(insertAt, 0, ...wrapped);
    }
    if (suffixParts.length > 0) {
      out.push(
        { kind: "tag", tag: SUFFIX_START },
        ...suffixParts,
        { kind: "tag", tag: SUFFIX_END },
      );
    }
    return out;
  }

  createImageChunk(directive: CompiledDirective): Chunk {
    return this.createAssetChunk(directive, "image", "show", this._contextView.defaultLayer);
  }

  createLayoutChunk(directive: CompiledDirective): Chunk {
    const layoutChunk = this.createAssetChunk(directive, "layout", LayoutVerb.open, "");
    this.applyScreenWaitDuration(layoutChunk);
    return layoutChunk;
  }

  createCutsceneChunk(directive: CompiledDirective): Chunk {
    return this.createAssetChunk(directive, "cutscene", "play", "");
  }

  createAudioChunk(directive: CompiledDirective): Chunk {
    const audioChunk = this.createAssetChunk(
      directive,
      "audio",
      "play",
      this._contextView.defaultChannel,
    );
    if (audioChunk.clauses?.wait) {
      audioChunk.duration += audioChunk.clauses.after ?? 0;
      audioChunk.duration += audioChunk.clauses.over ?? 0;
    }
    return audioChunk;
  }

  createAssetChunk(
    directive: CompiledDirective,
    tag: string,
    defaultControl: string,
    defaultTarget: string | undefined,
  ): Chunk {
    return {
      tag,
      control: directive.control ?? defaultControl,
      target: directive.target ?? defaultTarget,
      assets: [...directive.assets],
      clauses: { ...directive.clauses },
      ...(directive.with
        ? { with: directive.with.map((entry) => ({ name: entry.name, ...entry.clauses })) }
        : {}),
      duration: 0,
      speed: 1,
    };
  }

  protected applyScreenWaitDuration(screenChunk: Chunk): void {
    if (screenChunk.clauses?.wait && !this._contextView.composesScreenTransitions) {
      screenChunk.duration += this._contextView.screenHold(screenChunk);
    }
  }

  protected createScanState(
    textTarget: string,
    options?: InstructionOptions,
    inherited?: { looks: readonly ActiveLook[]; effects: readonly ActiveEffect[] },
  ): LineScanState {
    const looks: ActiveLook[] = (inherited?.looks ?? []).map((entry) => ({
      ...entry,
      ...(entry.style ? { style: { ...entry.style } } : {}),
      persistsAcrossLines: true,
    }));
    const effects: ActiveEffect[] = (inherited?.effects ?? []).map((entry) => ({
      ...entry,
      persistsAcrossLines: true,
    }));
    const computed = computeLook(looks);
    return {
      textTarget,
      character: options?.character,
      options,
      allPhrases: [],
      noticedImages: [],
      noticedAudio: [],
      linePhrases: [],
      timing: this.resolveLineTiming(textTarget, options),
      consecutiveLettersLength: 0,
      word: "",
      hadWord: false,
      wordPaused: false,
      dashLength: 0,
      spaceLength: 0,
      phrasePauseLength: 0,
      phraseUnpauseLength: 0,
      escaped: false,
      hidden: false,
      currChunk: undefined,
      showing: options?.shown !== undefined,
      shownEvents: 0,
      inPrefix: false,
      spanRaw: false,
      alignModifier: "",
      speedModifier: 1,
      pitchModifier: undefined,
      looks,
      effects,
      classes: computed.classes,
      look: computed.look,
    };
  }

  protected resolvePauseScales(
    typewriter: ReturnType<InterpreterContextView["typewriterFor"]>,
  ): [StressPauseMark, number][] {
    return [
      ["bolded", Number(typewriter?.bold_pause_scale) || 0],
      ["italicized", Number(typewriter?.italic_pause_scale) || 0],
      ["underlined", Number(typewriter?.underline_pause_scale) || 0],
      ["struck", Number(typewriter?.strikethrough_pause_scale) || 0],
      ["yelled", Number(typewriter?.yelled_pause_scale) || 0],
      ["tilde", Number(typewriter?.lilt_pause_scale) || 0],
    ];
  }

  protected resolveLineTiming(textTarget: string, options?: InstructionOptions): LineTimingConfig {
    const typewriter = this._contextView.typewriterFor(textTarget, options);
    const typewriterSynth = this._contextView.lookupContextValue("synth", textTarget, "typewriter");
    const character = options?.character;
    const characterSynth = character
      ? this._contextView.lookupContextValue("synth", character, "character")
      : undefined;
    const minSynthDuration = this._contextView.getMinSynthDuration(
      characterSynth ?? typewriterSynth,
    );
    return {
      letterPause: typewriter?.letter_pause ?? 0,
      wordPause: typewriter?.word_pause ?? 0,
      phrasePause: typewriter?.phrase_pause_scale ?? 1,
      emDashPause: typewriter?.em_dash_pause_scale ?? 1,
      pauseScales: this.resolvePauseScales(typewriter),
      syllableLength: getSyllableLength(minSynthDuration, typewriter),
      voicedMatcher: this._contextView.getMatcher(typewriter?.voiced),
      yelledMatcher: this._contextView.getMatcher(typewriter?.yelled),
      tildeEffect: typeof typewriter?.tilde_effect === "string" ? typewriter.tilde_effect : "wavy",
      colonEffect: typeof typewriter?.colon_effect === "string" ? typewriter.colon_effect : "shaky",
    };
  }

  protected currentSpeed(state: LineScanState): number {
    const activeWavy = state.effects.findLast((entry) => entry.tag === "wavy");
    const activeShaky = state.effects.findLast((entry) => entry.tag === "shaky");
    return state.speedModifier / (activeWavy?.level ?? 1) / (activeShaky?.level ?? 1);
  }

  protected appendLineBreak(
    state: LineScanState,
    line: readonly StoryPart[],
    linePhrases: Phrase[],
    hasFollowingLineWord = false,
  ): void {
    const speed = this.currentSpeed(state);
    const shouldPause =
      state.hadWord &&
      !state.wordPaused &&
      hasFollowingLineWord &&
      state.timing.wordPause > 0 &&
      speed > 0;
    const duration = shouldPause ? state.timing.wordPause / speed : 0;
    if (shouldPause) state.wordPaused = true;
    if (line.length > 0) {
      const lastTextPhrase = linePhrases.findLast((phrase) => phrase.text && !phrase.writeDirective);
      if (lastTextPhrase) {
        lastTextPhrase.text += "\n";
        lastTextPhrase.chunks ??= [];
        lastTextPhrase.chunks.push({ text: "\n", duration, speed: speed || 1 });
      }
    } else {
      state.allPhrases.push({
        target: state.textTarget,
        text: "\n",
        chunks: [{ text: "\n", duration, speed: speed || 1 }],
      });
    }
  }

  protected processLine(state: LineScanState, textLine: readonly StoryPart[]): Phrase[] {
    state.linePhrases = [];
    state.hadWord = false;
    state.wordPaused = false;
    state.timing = this.resolveLineTiming(state.textTarget, state.options);
    startNewPhrase(state);
    const cells = cellsOf(textLine);
    const line: ScannedLine = {
      cells,
      chars: cells.map((cell) => (cell.kind === "char" ? cell.char : "")),
    };
    let i = 0;
    while (i < cells.length) {
      const next = this.consumeCell(state, line, i);
      if (next !== null) {
        i = next;
        continue;
      }
      const cell = cells[i]!;
      state.spanRaw = cell.kind === "char" && cell.raw;
      state.escaped = false;
      if (state.hidden) {
        if (line.chars[i] === "\n") state.hidden = false;
        i += 1;
        continue;
      }
      this.appendVisibleChar(state, line, i);
      i += 1;
    }
    return state.linePhrases;
  }

  protected consumeCell(state: LineScanState, line: ScannedLine, index: number): number | null {
    const cell = line.cells[index]!;
    if (cell.kind === "tag") {
      this.actOnTag(state, cell.tag, line.cells, index);
      return index + 1;
    }
    if (cell.kind === "directive") {
      if (cell.directive.kind === "text" && cell.directive.inline) {
        if (!state.hidden) {
          this.playInlineTextDirective(state, cell.directive);
          return index + 1;
        }
        let next = index + 1;
        while (next < line.cells.length && this.isUnrawSpace(line, next)) next += 1;
        return next;
      }
      if (cell.directive.kind !== "text" || !state.hidden) {
        this.playDirective(state, cell.directive);
      }
      let next = index + 1;
      while (next < line.cells.length && this.isUnrawSpace(line, next)) next += 1;
      return next;
    }
    if (state.escaped) return null;
    if (!cell.raw && cell.char === "\\") {
      state.escaped = true;
      return index + 1;
    }
    return null;
  }

  protected isUnrawSpace(line: ScannedLine, index: number): boolean {
    const cell = line.cells[index];
    return cell?.kind === "char" && !cell.raw && isSpace(line.chars[index]);
  }

  protected playInlineTextDirective(state: LineScanState, directive: CompiledDirective): void {
    const inherited = { looks: state.looks, effects: state.effects };
    const phrases = buildInlineTextDirectivePhrases(
      directive,
      state.textTarget,
      (body, target, options) => this.parse(body, target, options, inherited),
      (target) => this._contextView.typewriterFor(target),
    );
    if (phrases.length > 0) {
      state.linePhrases.push(...phrases);
      state.allPhrases.push(...phrases);
      if (phrases.some((p) => Boolean(p.text?.trim()))) {
        state.hadWord = true;
        state.wordPaused = false;
      }
    }
    startNewPhrase(state);
  }

  protected playDirective(state: LineScanState, directive: CompiledDirective): void {
    if (state.showing || state.options?.playsDirectives === false) {
      startNewPhrase(state);
      return;
    }
    if (directive.kind === "text") {
      const phrases = buildTextDirectivePhrases(directive, (b, t, o) => this.parse(b, t, o), (t) => this._contextView.typewriterFor(t));
      state.linePhrases.push(...phrases);
      state.allPhrases.push(...phrases);
      return startNewPhrase(state);
    }
    const chunk = this.directiveChunk(state, directive);
    const phrase: Phrase = { target: chunk.target, chunks: [chunk] };
    state.linePhrases.push(phrase);
    state.allPhrases.push(phrase);
    startNewPhrase(state);
  }

  protected directiveChunk(state: LineScanState, directive: CompiledDirective): Chunk {
    switch (directive.kind) {
      case "load":
        return this.createAssetChunk(directive, "load", "load", "");
      case "layout":
        return (this._hooks?.createLayoutChunk ?? this.createLayoutChunk.bind(this))(directive);
      case "cutscene":
        return this.buildCutsceneChunk(state, directive);
      case "audio":
        return this.buildAudioChunk(state, directive);
      default:
        return this.buildImageChunk(state, directive);
    }
  }

  protected buildCutsceneChunk(state: LineScanState, directive: CompiledDirective): Chunk {
    const chunk = (this._hooks?.createCutsceneChunk ?? this.createCutsceneChunk.bind(this))(
      directive,
    );
    if (chunk.target) state.noticedImages.push(chunk.target);
    return chunk;
  }

  protected buildImageChunk(state: LineScanState, directive: CompiledDirective): Chunk {
    const chunk = (this._hooks?.createImageChunk ?? this.createImageChunk.bind(this))(directive);
    if (chunk.control !== "hide" && chunk.assets?.length) {
      state.noticedImages.push(...chunk.assets);
    }
    return chunk;
  }

  protected buildAudioChunk(state: LineScanState, directive: CompiledDirective): Chunk {
    const chunk = (this._hooks?.createAudioChunk ?? this.createAudioChunk.bind(this))(directive);
    if ((chunk.control === "play" || chunk.control === "queue") && chunk.assets?.length) {
      state.noticedAudio.push(...chunk.assets);
    }
    return chunk;
  }

  protected closeShown(state: LineScanState): void {
    state.showing = false;
    state.currChunk = undefined;
    for (const phrase of state.allPhrases) {
      for (const chunk of phrase.chunks ?? []) {
        chunk.shown = true;
        if (chunk.text != null && (phrase.target || "") === state.textTarget) {
          state.shownEvents += 1;
        }
      }
    }
  }

  protected refreshLook(state: LineScanState): void {
    const computed = computeLook(state.looks);
    state.classes = computed.classes;
    state.look = computed.look;
  }

  protected actOnTag(
    state: LineScanState,
    tag: CompiledTag | undefined,
    cells: readonly Cell[] = [],
    index = -1,
  ): void {
    if (!tag) return;
    if (tag === SHOWN_END) {
      this.closeShown(state);
      return;
    }
    if (tag === PREFIX_START) {
      state.inPrefix = true;
      return;
    }
    if (tag === PREFIX_END) {
      state.inPrefix = false;
      return;
    }
    if (tag === SUFFIX_START || tag === SUFFIX_END) {
      return;
    }
    if (tag.closes) {
      this.closeTag(state, tag.name);
      return;
    }
    if (this.applyControlTag(state, tag, cells, index)) return;
    if (LOOK_TAGS.includes(tag.name)) {
      state.looks.push({
        name: tag.name,
        ...(tag.className ? { className: tag.className } : {}),
        ...(tag.look && Object.keys(tag.look).length > 0 ? { style: { ...tag.look } } : {}),
        ...(tag.level !== undefined ? { level: tag.level } : {}),
        ...(state.inPrefix ? { persistsAcrossLines: true } : {}),
      });
      this.refreshLook(state);
      return;
    }
    if (EFFECT_TAGS.includes(tag.name)) {
      const effectName =
        tag.name === "wavy"
          ? state.timing.tildeEffect
          : tag.name === "shaky"
            ? state.timing.colonEffect
            : tag.name;
      state.effects.push({
        tag: tag.name,
        name: effectName,
        level: tag.level ?? 1,
        letters: 0,
        ...(state.inPrefix ? { persistsAcrossLines: true } : {}),
      });
      return;
    }
    if (this._contextView.textEffectFor(tag.name)) {
      state.effects.push({
        tag: tag.name,
        name: tag.name,
        level: 1,
        letters: 0,
        ...(state.inPrefix ? { persistsAcrossLines: true } : {}),
      });
    }
  }

  protected closeTag(state: LineScanState, name: string): void {
    const lookIndex = state.looks.findLastIndex((entry) => entry.name === name);
    if (lookIndex >= 0) {
      state.looks.splice(lookIndex, 1);
      this.refreshLook(state);
    }
    const effectIndex = state.effects.findLastIndex((entry) => entry.tag === name);
    if (effectIndex >= 0) state.effects.splice(effectIndex, 1);
  }

  protected applyControlTag(
    state: LineScanState,
    tag: CompiledTag,
    cells: readonly Cell[],
    index: number,
  ): boolean {
    const { name } = tag;
    if (name === "speed") {
      state.speedModifier = tag.value ?? 1;
      return true;
    }
    if (name === "pitch" || name === "p") {
      state.pitchModifier = tag.value ?? 0;
      return true;
    }
    if (name === "wait" || name === "w") {
      const waitChunk: Chunk = {
        duration: tag.value ?? 0,
        speed: 1,
        ...(tag.value === undefined ? { text: "" } : {}),
      };
      const phrase: Phrase = { target: state.textTarget, chunks: [waitChunk] };
      state.linePhrases.push(phrase);
      state.allPhrases.push(phrase);
      startNewPhrase(state);
      return true;
    }
    if (name === "!") {
      state.hidden = true;
      return true;
    }
    if (name === "/!") {
      state.hidden = false;
      return true;
    }
    if (name === "br") {
      this.appendBrTag(state, cells, index);
      return true;
    }
    return false;
  }

  protected appendBrTag(state: LineScanState, cells: readonly Cell[], index: number): void {
    if (state.hidden) return;
    const speed = this.currentSpeed(state);
    const shouldPause =
      state.hadWord &&
      !state.wordPaused &&
      this.hasFollowingVisibleWord(cells, index, false) &&
      state.timing.wordPause > 0 &&
      speed > 0;
    const duration = shouldPause ? state.timing.wordPause / speed : 0;
    if (shouldPause) state.wordPaused = true;
    const currentPhrase = state.linePhrases.at(-1);
    if (currentPhrase?.text) {
      currentPhrase.text += "\n";
      currentPhrase.chunks ??= [];
      currentPhrase.chunks.push({ text: "\n", duration, speed: speed || 1 });
    } else {
      const phrase: Phrase = {
        target: state.textTarget,
        text: "\n",
        chunks: [{ text: "\n", duration, speed: speed || 1 }],
      };
      state.linePhrases.push(phrase);
      state.allPhrases.push(phrase);
    }
    state.currChunk = undefined;
  }

  protected appendVisibleChar(
    state: LineScanState,
    line: ScannedLine,
    index: number,
  ): void {
    const chars = line.chars;
    const char = chars[index] ?? "";
    const nextChar = chars[index + 1] ?? "";
    const voiced = Boolean(state.timing.voicedMatcher?.test(char));
    const effects =
      state.effects.length > 0
        ? state.effects.map((entry) => ({ name: entry.name, index: entry.letters }))
        : undefined;
    for (const entry of state.effects) {
      entry.letters += 1;
    }

    this.advanceWordAndBoundary(state, chars, index, char, voiced);

    const isYelled =
      Boolean(state.timing.yelledMatcher?.test(state.word)) &&
      (Boolean(state.timing.yelledMatcher?.test(nextChar)) || state.word.length > 1);
    const chunk = this.buildCharacterChunk(
      state,
      line,
      index,
      voiced,
      isYelled ? 1 : 0,
      effects,
    );
    this.placeCharacterChunk(state, char, chunk);
  }

  protected advanceWordAndBoundary(
    state: LineScanState,
    chars: readonly string[],
    index: number,
    char: string,
    voiced: boolean,
  ): void {
    if (isWhitespace(char)) {
      state.word = "";
      state.spaceLength += 1;
      state.consecutiveLettersLength = 0;
    } else {
      state.word += char;
      state.hadWord = true;
      state.wordPaused = false;
      state.spaceLength = 0;
      state.consecutiveLettersLength = voiced ? state.consecutiveLettersLength + 1 : 0;
    }
    state.dashLength = isDash(char) ? state.dashLength + 1 : 0;

    if (state.spaceLength > 1 || this.isEmDashBoundary(chars, index)) {
      state.phrasePauseLength += 1;
      state.phraseUnpauseLength = 0;
    } else {
      state.phrasePauseLength = 0;
      state.phraseUnpauseLength += 1;
    }
  }

  protected isEmDashBoundary(chars: readonly string[], index: number): boolean {
    return (
      index >= 3 &&
      isSpace(chars[index - 3]) &&
      isDash(chars[index - 2]) &&
      isDash(chars[index - 1]) &&
      isSpace(chars[index])
    );
  }

  protected buildCharacterChunk(
    state: LineScanState,
    line: ScannedLine,
    index: number,
    voiced: boolean,
    yelled: number,
    effects?: Chunk["effects"],
  ): Chunk {
    const chars = line.chars;
    const char = chars[index] ?? "";
    const tilde = char === "~";
    const centered = state.alignModifier === "center" ? 1 : 0;
    const levelOf = (name: string): number =>
      state.looks.findLast((entry) => entry.name === name)?.level ?? 0;
    const italicized = levelOf("i");
    const bolded = levelOf("b");
    const underlined = levelOf("u");
    const struck = levelOf("s");
    const speed = this.currentSpeed(state);
    const emDashBoundary = this.isEmDashBoundary(chars, index);
    const phraseBoundary = state.spaceLength > 1 || emDashBoundary;
    const stressPause =
      state.character && state.spaceLength === 1 && state.currChunk
        ? stressPauseScale(state.timing.pauseScales, state.currChunk, {
            bolded,
            italicized,
            underlined,
            struck,
            yelled,
            tilde,
          })
        : 0;
    const wordBoundary =
      state.timing.wordPause > 0 &&
      isWhitespace(char) &&
      state.hadWord &&
      !state.wordPaused &&
      speed > 0 &&
      this.hasFollowingVisibleWord(line.cells, index, false);
    if (wordBoundary) state.wordPaused = true;
    const duration = this.computeLetterDuration(
      state.timing,
      speed,
      emDashBoundary,
      phraseBoundary,
      stressPause,
      wordBoundary,
    );
    return {
      text: char,
      duration,
      speed,
      voicedSyllable: (state.phraseUnpauseLength - 1) % state.timing.syllableLength === 0,
      voiced,
      yelled,
      raw: state.spanRaw,
      centered,
      bolded,
      italicized,
      underlined,
      struck,
      ...(effects ? { effects } : {}),
      tilde,
      pitch: state.pitchModifier,
      ...(state.classes?.length ? { classes: state.classes } : {}),
      ...(state.look ? { look: state.look } : {}),
    };
  }

  protected hasFollowingVisibleWord(
    cells: readonly Cell[],
    index: number,
    initialHidden: boolean,
  ): boolean {
    let hidden = initialHidden;
    for (let i = index + 1; i < cells.length; i += 1) {
      const cell = cells[i]!;
      if (cell.kind === "tag") {
        if (cell.tag?.name === "!") hidden = true;
        else if (cell.tag?.name === "/!") hidden = false;
        continue;
      }
      if (!hidden && cell.kind === "char" && !isWhitespace(cell.char)) {
        return true;
      }
      if (
        !hidden &&
        cell.kind === "directive" &&
        cell.directive.kind === "text" &&
        cell.directive.inline &&
        (cell.directive.text?.length ?? 0) > 0
      ) {
        return true;
      }
    }
    return false;
  }

  protected computeLetterDuration(
    timing: LineTimingConfig,
    speed: number,
    emDashPause: boolean,
    phrasePause: boolean,
    stressPause: number,
    wordBoundary: boolean,
  ): number {
    if (speed === 0) return 0;
    const base = emDashPause
      ? timing.letterPause * timing.emDashPause
      : phrasePause
        ? timing.letterPause * timing.phrasePause
        : stressPause
          ? timing.letterPause * stressPause
          : timing.letterPause;
    const extra = wordBoundary && speed > 0 ? timing.wordPause : 0;
    return (base + extra) / speed;
  }

  protected placeCharacterChunk(state: LineScanState, char: string, nextChunk: Chunk): void {
    if (state.phraseUnpauseLength === 1) {
      state.currChunk = nextChunk;
      const phrase: Phrase = { target: state.textTarget, text: char, chunks: [nextChunk] };
      state.linePhrases.push(phrase);
      state.allPhrases.push(phrase);
      return;
    }
    const currentPhrase = state.linePhrases.at(-1);
    if (!currentPhrase) return;
    currentPhrase.text = (currentPhrase.text ?? "") + char;
    const prev = state.currChunk;
    const timingContinues = this.canContinueTiming(prev, char, nextChunk);
    if (prev && timingContinues && this.hasSameChunkStyle(prev, nextChunk)) {
      prev.text = (prev.text ?? "") + char;
      return;
    }
    if (timingContinues) {
      nextChunk.duration = 0;
      nextChunk.voicedSyllable = false;
      nextChunk.timingContinues = true;
    }
    state.currChunk = nextChunk;
    currentPhrase.chunks ??= [];
    currentPhrase.chunks.push(nextChunk);
  }

  protected canContinueTiming(prev: Chunk | undefined, char: string, next: Chunk): boolean {
    return Boolean(
      prev &&
        !prev.duration &&
        !isWhitespace(char) &&
        !isWhitespace(prev.text) &&
        next.bolded === prev.bolded &&
        next.italicized === prev.italicized &&
        next.underlined === prev.underlined &&
        !next.effects?.length &&
        !prev.effects?.length &&
        next.speed === prev.speed,
    );
  }

  protected hasSameChunkStyle(prev: Chunk, next: Chunk): boolean {
    return (
      next.raw === prev.raw &&
      next.centered === prev.centered &&
      next.tilde === prev.tilde &&
      sameClasses(next.classes, prev.classes) &&
      sameLook(next.look, prev.look)
    );
  }
}
