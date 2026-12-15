import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { readDirective } from "@impower/sparkdown/src/compiler/utils/readDirective";
import {
  compileDirective,
  compileTag,
  splitPartLines,
  trimParts,
  type CompiledDirective,
  type CompiledTag,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";
import { EFFECT_TAGS, LOOK_TAGS, readTextCommandAt } from "@impower/sparkdown/src/display/storyTags";
import { mergeStyles } from "../../ui/utils/parseRichText";
import type { Matcher } from "../classes/helpers/Matcher";
import type { InterpreterContextView } from "../context/InterpreterContextView";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import { getSyllableLength } from "../utils/getSyllableLength";
import {
  SCANNED_MARKS,
  cellsOf,
  isDash,
  isSpace,
  isWhitespace,
  parentheticalText,
  sameLook,
  stressPauseScale,
  valueText,
  type Cell,
  type StressPauseMark,
} from "./storyLineTokens";

const SHOWN_END: CompiledTag = { name: "" };

interface ScannedLine {
  readonly cells: readonly Cell[];
  readonly chars: readonly string[];
}

interface ActiveLook {
  name: string;
  style: Record<string, string>;
  level?: number;
}

interface ActiveEffect {
  name: string;
  level: number;
  letters: number;
}

interface LineTimingConfig {
  letterPause: number;
  phrasePause: number;
  emDashPause: number;
  pauseScales: [StressPauseMark, number][];
  syllableLength: number;
  voicedMatcher: Matcher | undefined;
  yelledMatcher: Matcher | undefined;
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
  dashLength: number;
  spaceLength: number;
  phrasePauseLength: number;
  phraseUnpauseLength: number;
  escaped: boolean;
  hidden: boolean;
  raw: boolean;
  currChunk: Chunk | undefined;
  showing: boolean;
  shownEvents: number;
  readonly activeMarks: string[];
  spanRaw: boolean;
  alignModifier: string;
  speedModifier: number;
  pitchModifier: number | undefined;
  readonly looks: ActiveLook[];
  readonly effects: ActiveEffect[];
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

const resetLineTags = (state: LineScanState): void => {
  state.looks.length = 0;
  state.effects.length = 0;
  state.activeMarks.length = 0;
  state.raw = false;
  state.look = undefined;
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
  ): StoryLineParseResult {
    const state = this.createScanState(target, options);
    const runs: readonly StoryPart[] = options?.shown
      ? [...options.shown, { kind: "tag", tag: SHOWN_END }, ...(content ?? [])]
      : (content ?? []);
    const lines = splitPartLines(trimParts(runs));
    for (let l = 0; l < lines.length; l += 1) {
      const line = trimParts(lines[l]!, { end: false });
      resetLineTags(state);
      if (parentheticalText(line) !== undefined) {
        state.alignModifier = "center";
        state.speedModifier = 0;
        this.processLine(state, line);
        continue;
      }
      const linePhrases = this.processLine(state, line);
      if (l < lines.length - 1) {
        this.appendLineBreak(state, line, linePhrases);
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

  protected createScanState(textTarget: string, options?: InstructionOptions): LineScanState {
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
      dashLength: 0,
      spaceLength: 0,
      phrasePauseLength: 0,
      phraseUnpauseLength: 0,
      escaped: false,
      hidden: false,
      raw: false,
      currChunk: undefined,
      showing: options?.shown !== undefined,
      shownEvents: 0,
      activeMarks: [],
      spanRaw: false,
      alignModifier: "",
      speedModifier: 1,
      pitchModifier: undefined,
      looks: [],
      effects: [],
      look: undefined,
    };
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
      phrasePause: typewriter?.phrase_pause_scale ?? 1,
      emDashPause: typewriter?.em_dash_pause_scale ?? 1,
      pauseScales: [
        ["bolded", Number(typewriter?.bold_pause_scale) || 0],
        ["italicized", Number(typewriter?.italic_pause_scale) || 0],
        ["underlined", Number(typewriter?.underline_pause_scale) || 0],
        ["struck", Number(typewriter?.strikethrough_pause_scale) || 0],
        ["yelled", Number(typewriter?.yelled_pause_scale) || 0],
        ["tilde", Number(typewriter?.lilt_pause_scale) || 0],
      ],
      syllableLength: getSyllableLength(minSynthDuration, typewriter),
      voicedMatcher: this._contextView.getMatcher(typewriter?.voiced),
      yelledMatcher: this._contextView.getMatcher(typewriter?.yelled),
    };
  }

  protected appendLineBreak(
    state: LineScanState,
    line: readonly StoryPart[],
    linePhrases: Phrase[],
  ): void {
    if (line.length > 0) {
      const lastTextPhrase = linePhrases.findLast((phrase) => phrase.text);
      if (lastTextPhrase) {
        lastTextPhrase.text += "\n";
        lastTextPhrase.chunks ??= [];
        lastTextPhrase.chunks.push({ text: "\n", duration: 0, speed: 1 });
      }
    } else {
      state.allPhrases.push({
        target: state.textTarget,
        text: "\n",
        chunks: [{ text: "\n", duration: 0, speed: 1 }],
      });
    }
  }

  protected processLine(state: LineScanState, textLine: readonly StoryPart[]): Phrase[] {
    state.linePhrases = [];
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
      this.appendVisibleChar(state, line.chars, i);
      i += 1;
    }
    return state.linePhrases;
  }

  protected consumeCell(state: LineScanState, line: ScannedLine, index: number): number | null {
    const cell = line.cells[index]!;
    if (cell.kind === "tag") {
      this.actOnTag(state, cell.tag);
      return index + 1;
    }
    if (cell.kind === "directive") {
      this.playDirective(state, cell.directive);
      let next = index + 1;
      while (next < line.cells.length && this.isUnrawSpace(line, next)) next += 1;
      return next;
    }
    if (cell.kind === "valueOpen" || cell.kind === "valueClose") {
      this.closeMarks(state, state.activeMarks.length);
      state.raw = false;
      state.escaped = false;
      return index + 1;
    }
    if (state.escaped) return null;
    if (!cell.value && !cell.raw && cell.char === "\\") {
      state.escaped = true;
      return index + 1;
    }
    return cell.value ? this.consumeValueSyntax(state, line, index) : null;
  }

  protected isUnrawSpace(line: ScannedLine, index: number): boolean {
    const cell = line.cells[index];
    return cell?.kind === "char" && !cell.raw && isSpace(line.chars[index]);
  }

  protected consumeValueSyntax(
    state: LineScanState,
    line: ScannedLine,
    index: number,
  ): number | null {
    const { chars } = line;
    const char = chars[index] ?? "";
    const nextChar = chars[index + 1] ?? "";
    if (char === "`") {
      state.raw = !state.raw;
      return index + 1;
    }
    if (state.raw) return null;
    if (char === "\\") {
      state.escaped = true;
      return index + 1;
    }
    if (char === "[" && nextChar === "[") return this.scanBracketDirective(state, line, index, "image");
    if (char === "(" && nextChar === "(") return this.scanBracketDirective(state, line, index, "audio");
    if (char === "<") {
      const afterCommand = this.consumeScannedTextCommand(state, line, index);
      if (afterCommand !== null) return afterCommand;
    }
    const styleMarker = SCANNED_MARKS.find(
      (m) => m === chars.slice(index, index + m.length).join(""),
    );
    return styleMarker ? this.consumeScannedStyleMarker(state, chars, index, styleMarker) : null;
  }

  protected scanBracketDirective(
    state: LineScanState,
    line: ScannedLine,
    startIndex: number,
    bracket: "image" | "audio",
  ): number {
    const { chars } = line;
    const body = valueText(line.cells, startIndex + 2);
    const close = body.indexOf(bracket === "image" ? "]]" : "))");
    if (close < 0) {
      state.escaped = true;
      return startIndex;
    }
    this.playDirective(state, compileDirective(readDirective(bracket, body.slice(0, close))));
    let i = startIndex;
    for (let read = 0; read < close + 4; i += 1) {
      read += chars[i]!.length;
    }
    while (i < chars.length && isSpace(chars[i])) i += 1;
    return i;
  }

  protected playDirective(state: LineScanState, directive: CompiledDirective): void {
    if (state.showing || state.options?.playsDirectives === false) {
      startNewPhrase(state);
      return;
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

  protected consumeScannedTextCommand(
    state: LineScanState,
    line: ScannedLine,
    startIndex: number,
  ): number | null {
    const tag = readTextCommandAt(valueText(line.cells, startIndex), 0);
    if (!tag) return null;
    let next = startIndex;
    for (let read = 0; read < tag.next; next += 1) {
      read += line.chars[next]!.length;
    }
    this.actOnTag(state, compileTag(tag.content));
    return next;
  }

  protected consumeScannedStyleMarker(
    state: LineScanState,
    chars: readonly string[],
    startIndex: number,
    styleMarker: string,
  ): number {
    const char = chars[startIndex] ?? "";
    let currentMarker = "";
    let i = startIndex;
    while (chars[i] && chars[i] === char) {
      currentMarker += chars[i];
      i += 1;
    }
    const exact = state.activeMarks.findLastIndex((m) => m === currentMarker);
    const matching =
      exact >= 0
        ? exact
        : state.activeMarks.findLastIndex(
            (m) => m.slice(0, styleMarker.length) === currentMarker.slice(0, styleMarker.length),
          );
    if (matching >= 0) {
      const matchingMarker = state.activeMarks[matching]!;
      this.closeMarks(state, state.activeMarks.length - matching);
      return startIndex + matchingMarker.length;
    }
    this.openMark(state, currentMarker);
    return i;
  }

  protected openMark(state: LineScanState, mark: string): void {
    const tags = markTags(mark);
    if (!tags) return;
    state.activeMarks.push(mark);
    this.actOnTag(state, compileTag(tags.open));
  }

  protected closeMarks(state: LineScanState, count: number): void {
    for (let n = 0; n < count; n += 1) {
      const mark = state.activeMarks.pop();
      const tags = mark ? markTags(mark) : undefined;
      if (tags) this.actOnTag(state, compileTag(tags.close));
    }
  }

  protected refreshLook(state: LineScanState): void {
    state.look = state.looks.length
      ? mergeStyles(state.looks.map((entry) => entry.style))
      : undefined;
  }

  protected actOnTag(state: LineScanState, tag: CompiledTag | undefined): void {
    if (!tag) return;
    if (tag === SHOWN_END) {
      this.closeShown(state);
      return;
    }
    if (tag.closes) {
      this.closeTag(state, tag.name);
      return;
    }
    if (EFFECT_TAGS.includes(tag.name)) {
      state.effects.push({ name: tag.name, level: tag.level ?? 1, letters: 0 });
      return;
    }
    if (this.applyControlTag(state, tag)) return;
    if (LOOK_TAGS.includes(tag.name)) {
      state.looks.push({
        name: tag.name,
        style: { ...tag.look },
        ...(tag.level !== undefined ? { level: tag.level } : {}),
      });
      this.refreshLook(state);
    }
  }

  protected closeTag(state: LineScanState, name: string): void {
    const lookIndex = state.looks.findLastIndex((entry) => entry.name === name);
    if (lookIndex >= 0) {
      state.looks.splice(lookIndex, 1);
      this.refreshLook(state);
    }
    const effectIndex = state.effects.findLastIndex((entry) => entry.name === name);
    if (effectIndex >= 0) state.effects.splice(effectIndex, 1);
  }

  protected applyControlTag(state: LineScanState, tag: CompiledTag): boolean {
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
      this.appendBrTag(state);
      return true;
    }
    return false;
  }

  protected appendBrTag(state: LineScanState): void {
    if (state.hidden) return;
    const currentPhrase = state.linePhrases.at(-1);
    if (currentPhrase?.text) {
      currentPhrase.text += "\n";
      currentPhrase.chunks ??= [];
      currentPhrase.chunks.push({ text: "\n", duration: 0, speed: 1 });
    } else {
      const phrase: Phrase = {
        target: state.textTarget,
        text: "\n",
        chunks: [{ text: "\n", duration: 0, speed: 1 }],
      };
      state.linePhrases.push(phrase);
      state.allPhrases.push(phrase);
    }
    state.currChunk = undefined;
  }

  protected appendVisibleChar(
    state: LineScanState,
    chars: readonly string[],
    index: number,
  ): void {
    const char = chars[index] ?? "";
    const nextChar = chars[index + 1] ?? "";
    const voiced = Boolean(state.timing.voicedMatcher?.test(char));
    const activeWavy = state.effects.findLast((entry) => entry.name === "wavy");
    const activeShaky = state.effects.findLast((entry) => entry.name === "shaky");
    if (activeWavy) activeWavy.letters += 1;
    if (activeShaky) activeShaky.letters += 1;

    this.advanceWordAndBoundary(state, chars, index, char, voiced);

    const isYelled =
      Boolean(state.timing.yelledMatcher?.test(state.word)) &&
      (Boolean(state.timing.yelledMatcher?.test(nextChar)) || state.word.length > 1);
    const chunk = this.buildCharacterChunk(state, chars, index, voiced, isYelled ? 1 : 0);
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
    chars: readonly string[],
    index: number,
    voiced: boolean,
    yelled: number,
  ): Chunk {
    const char = chars[index] ?? "";
    const activeWavy = state.effects.findLast((entry) => entry.name === "wavy");
    const activeShaky = state.effects.findLast((entry) => entry.name === "shaky");
    const tilde = char === "~";
    const centered = state.alignModifier === "center" ? 1 : 0;
    const levelOf = (name: string): number =>
      state.looks.findLast((entry) => entry.name === name)?.level ?? 0;
    const italicized = levelOf("i");
    const bolded = levelOf("b");
    const underlined = levelOf("u");
    const struck = state.looks.some((entry) => entry.name === "s") ? 1 : 0;
    const speed = state.speedModifier / (activeWavy?.level ?? 1) / (activeShaky?.level ?? 1);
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
    const duration = this.computeLetterDuration(
      state.timing,
      speed,
      emDashBoundary,
      phraseBoundary,
      stressPause,
    );
    return {
      text: char,
      duration,
      speed,
      voicedSyllable: (state.phraseUnpauseLength - 1) % state.timing.syllableLength === 0,
      voiced,
      yelled,
      raw: state.raw || state.spanRaw,
      centered,
      bolded,
      italicized,
      underlined,
      struck,
      wavy: activeWavy?.letters ?? 0,
      shaky: activeShaky?.letters ?? 0,
      tilde,
      pitch: state.pitchModifier,
      ...(state.look ? { look: state.look } : {}),
    };
  }

  protected computeLetterDuration(
    timing: LineTimingConfig,
    speed: number,
    emDashPause: boolean,
    phrasePause: boolean,
    stressPause: number,
  ): number {
    if (speed === 0) return 0;
    const base = emDashPause
      ? timing.letterPause * timing.emDashPause
      : phrasePause
        ? timing.letterPause * timing.phrasePause
        : stressPause
          ? timing.letterPause * stressPause
          : timing.letterPause;
    return base / speed;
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
        next.wavy === prev.wavy &&
        next.shaky === prev.shaky &&
        next.speed === prev.speed,
    );
  }

  protected hasSameChunkStyle(prev: Chunk, next: Chunk): boolean {
    return (
      next.raw === prev.raw &&
      next.centered === prev.centered &&
      next.tilde === prev.tilde &&
      sameLook(next.look, prev.look)
    );
  }
}
