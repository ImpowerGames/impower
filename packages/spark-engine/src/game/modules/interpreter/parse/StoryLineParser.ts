import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  directiveKind,
  directiveOwners,
  parseDirectiveClauses,
  readDirective,
  type DirectiveClause,
  type DirectiveKind,
} from "@impower/sparkdown/src/compiler/utils/readDirective";
import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SPAN_CLOSE,
  isStyleCode,
  readSpanOpen,
  readTagCode,
  stripTagCodes,
  trimStyled,
} from "@impower/sparkdown/src/display/displayStyle";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";
import {
  EFFECT_TAGS,
  LOOK_TAGS,
  readStoryTag,
  readTextCommandAt,
  storyTagLevel,
} from "@impower/sparkdown/src/display/storyTags";
import type { WithInstruction } from "../../../core/types/Instruction";
import { getNumberValue } from "../../../core/utils/getNumberValue";
import { getTimeValue } from "../../../core/utils/getTimeValue";
import { mergeStyles } from "../../ui/utils/parseRichText";
import type { Matcher } from "../classes/helpers/Matcher";
import type { InterpreterContextView } from "../context/InterpreterContextView";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import { getSyllableLength } from "../utils/getSyllableLength";
import {
  ASSET_LINE_REGEX,
  CHAR_REGEX,
  PARENTHETICAL_REGEX,
  SCANNED_MARKS,
  WHITESPACE_REGEX,
  isDash,
  isSpace,
  isWhitespace,
  lookStyle,
  sameLook,
  stressPauseScale,
  type StressPauseMark,
} from "./storyLineTokens";

export {
  ASSET_LINE_REGEX,
  CHAR_REGEX,
  PARENTHETICAL_REGEX,
  SCANNED_MARKS,
  WHITESPACE_REGEX,
  isDash,
  isSpace,
  isWhitespace,
};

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
  readonly activeMarks: string[];
  readonly spanMarks: string[];
  scanDepth: number;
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
}

export interface StoryDirectiveHooks {
  assetClauses?: (
    kind: DirectiveKind,
    parsed: readonly DirectiveClause<{ text: string }>[],
  ) => { clauses: Record<string, unknown>; with?: WithInstruction[] };
  createImageChunk?: (content: string) => Chunk;
  createAudioChunk?: (content: string) => Chunk;
  createLoadChunk?: (content: string) => Chunk;
  createLayoutChunk?: (content: string) => Chunk;
  createCutsceneChunk?: (content: string) => Chunk;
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

  parse(content: string, target: string, options?: InstructionOptions): StoryLineParseResult {
    const state = this.createScanState(target, options);
    const lines = trimStyled(content ?? "").split("\n");
    for (let l = 0; l < lines.length; l += 1) {
      const line = trimStyled(lines[l]!, { end: false });
      resetLineTags(state);
      if (stripTagCodes(line).match(PARENTHETICAL_REGEX)) {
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
    return {
      phrases: state.allPhrases,
      noticedImages: state.noticedImages,
      noticedAudio: state.noticedAudio,
    };
  }

  createImageChunk(imageTagContent: string): Chunk {
    return this.createAssetChunk(imageTagContent, "image", "show", this._contextView.defaultLayer);
  }

  createLayoutChunk(layoutTagContent: string): Chunk {
    const verb = layoutTagContent.replaceAll("\t", " ").trim().split(" ")[0];
    const layoutChunk =
      verb === LayoutVerb.navigate
        ? this.createNavigateChunk(layoutTagContent)
        : this.createAssetChunk(layoutTagContent, "layout", LayoutVerb.open, "");
    this.applyScreenWaitDuration(layoutChunk);
    return layoutChunk;
  }

  createNavigateChunk(navigateTagContent: string): Chunk {
    const reading = readDirective("image", navigateTagContent, "layout");
    const resolveClauses = this._hooks?.assetClauses ?? this.assetClauses.bind(this);
    return {
      tag: "layout",
      control: LayoutVerb.navigate,
      target: reading.target?.text ?? "",
      assets: reading.destination ? [reading.destination.text] : [],
      ...resolveClauses("layout", reading.clauses),
      duration: 0,
      speed: 1,
    };
  }

  createLoadChunk(loadTagContent: string): Chunk {
    return this.createAssetChunk(loadTagContent, "load", "load", "");
  }

  createCutsceneChunk(cutsceneTagContent: string): Chunk {
    return this.createAssetChunk(cutsceneTagContent, "cutscene", "play", "");
  }

  createAudioChunk(audioTagContent: string): Chunk {
    const audioChunk = this.createAssetChunk(
      audioTagContent,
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
    assetTagContent: string,
    tag: string,
    defaultControl: string,
    defaultTarget: string | undefined,
  ): Chunk {
    const kind = tag as DirectiveKind;
    const reading = readDirective(kind === "audio" ? "audio" : "image", assetTagContent, kind);
    const resolveClauses = this._hooks?.assetClauses ?? this.assetClauses.bind(this);
    const { clauses, ...owned } = resolveClauses(kind, reading.clauses);
    const framing =
      kind === "image"
        ? reading.clauses.findLast((clause) => clause.word.text === "to")
        : undefined;
    if (framing) clauses["to"] = framing.value?.text;
    return {
      tag,
      control: reading.control?.text ?? defaultControl,
      target: reading.target?.text ?? defaultTarget,
      assets: reading.names.map((name) => name.text),
      clauses,
      ...owned,
      duration: 0,
      speed: 1,
    };
  }

  assetClauses(
    kind: DirectiveKind,
    parsed: readonly DirectiveClause<{ text: string }>[],
  ): { clauses: Record<string, unknown>; with?: WithInstruction[] } {
    const owners = directiveOwners(kind, parsed);
    const entries = owners.withs.flatMap((entry): WithInstruction[] =>
      entry.name ? [{ name: entry.name.text, ...this.assetClauseValues(entry.clauses) }] : [],
    );
    return {
      clauses: this.assetClauseValues(owners.line),
      ...(entries.length > 0 ? { with: entries } : {}),
    };
  }

  parseAssetClauses(args: string[]): Record<string, unknown> {
    return this.assetClauseValues(parseDirectiveClauses(args.map((text) => ({ text }))));
  }

  assetClauseValues(parsed: readonly DirectiveClause<{ text: string }>[]): Record<string, unknown> {
    const clauses: Record<string, unknown> = {};
    for (const { word, takesValue, value } of parsed) {
      const key = word.text;
      clauses[key] = !takesValue
        ? true
        : key === "after" || key === "over"
          ? getTimeValue(value?.text)
          : key === "to"
            ? getNumberValue(value?.text)
            : value?.text;
    }
    return clauses;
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
      activeMarks: [],
      spanMarks: [],
      scanDepth: 0,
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

  protected appendLineBreak(state: LineScanState, line: string, linePhrases: Phrase[]): void {
    if (line) {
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

  protected processLine(state: LineScanState, textLine: string): Phrase[] {
    state.linePhrases = [];
    state.timing = this.resolveLineTiming(state.textTarget, state.options);
    startNewPhrase(state);
    const chars = textLine.match(CHAR_REGEX);
    if (!chars) return state.linePhrases;

    let i = 0;
    while (i < chars.length) {
      const afterCode = this.consumeTagOrStyleCode(state, chars, i);
      if (afterCode !== null) {
        i = afterCode;
        continue;
      }
      if (!state.escaped) {
        const afterSyntax = this.consumeUnescapedSyntax(state, chars, i);
        if (afterSyntax !== null) {
          i = afterSyntax;
          continue;
        }
      }
      state.escaped = false;
      if (state.hidden) {
        if (chars[i] === "\n") state.hidden = false;
        i += 1;
        continue;
      }
      this.appendVisibleChar(state, chars, i);
      i += 1;
    }
    return state.linePhrases;
  }

  protected consumeTagOrStyleCode(
    state: LineScanState,
    chars: readonly string[],
    index: number,
  ): number | null {
    const tagCode = readTagCode(chars as string[], index);
    if (tagCode) {
      this.actOnTag(state, tagCode.content);
      return tagCode.next;
    }
    const char = chars[index] ?? "";
    if (!isStyleCode(char)) return null;
    const opened = readSpanOpen(chars as string[], index);
    const next = opened ? opened.next : index + 1;
    if (char === SCAN_OPEN || char === SCAN_CLOSE) {
      state.scanDepth = Math.max(0, state.scanDepth + (char === SCAN_OPEN ? 1 : -1));
      this.closeMarks(state, state.activeMarks.length);
      state.raw = false;
      state.escaped = false;
    } else if (opened) {
      state.spanMarks.push(opened.mark);
    } else if (char === SPAN_CLOSE) {
      state.spanMarks.pop();
    }
    state.spanRaw = state.spanMarks.some((mark) => mark.startsWith("`"));
    return next;
  }

  protected consumeUnescapedSyntax(
    state: LineScanState,
    chars: readonly string[],
    index: number,
  ): number | null {
    const char = chars[index] ?? "";
    const nextChar = chars[index + 1] ?? "";
    const scanning = state.scanDepth > 0;
    if (scanning && char === "`") {
      state.raw = !state.raw;
      return index + 1;
    }
    if (state.raw || state.spanRaw) return null;
    if (char === "\\") {
      state.escaped = true;
      return index + 1;
    }
    if (char === "[" && nextChar === "[") return this.scanBracketDirective(state, chars, index, "]");
    if (char === "(" && nextChar === "(") return this.scanBracketDirective(state, chars, index, ")");
    if (scanning && char === "<") {
      const afterCommand = this.consumeScannedTextCommand(state, chars, index);
      if (afterCommand !== null) return afterCommand;
    }
    const styleMarker = scanning
      ? SCANNED_MARKS.find((m) => m === chars.slice(index, index + m.length).join(""))
      : undefined;
    return styleMarker ? this.consumeScannedStyleMarker(state, chars, index, styleMarker) : null;
  }

  protected scanBracketDirective(
    state: LineScanState,
    chars: readonly string[],
    startIndex: number,
    closer: "]" | ")",
  ): number {
    let tagContent = "";
    let i = startIndex + 2;
    while (i < chars.length) {
      if (chars[i] === closer && chars[i + 1] === closer) {
        const chunk =
          closer === "]"
            ? this.buildImageBracketChunk(state, tagContent)
            : this.buildAudioBracketChunk(state, tagContent);
        const phrase: Phrase = { target: chunk.target, chunks: [chunk] };
        state.linePhrases.push(phrase);
        state.allPhrases.push(phrase);
        startNewPhrase(state);
        i += 2;
        while (i < chars.length && isSpace(chars[i])) i += 1;
        return i;
      }
      tagContent += chars[i];
      i += 1;
    }
    state.escaped = true;
    return startIndex;
  }

  protected buildImageBracketChunk(state: LineScanState, imageTagContent: string): Chunk {
    const kind = directiveKind("image", imageTagContent);
    if (kind === "load") {
      return (this._hooks?.createLoadChunk ?? this.createLoadChunk.bind(this))(imageTagContent);
    }
    if (kind === "layout") {
      return (this._hooks?.createLayoutChunk ?? this.createLayoutChunk.bind(this))(imageTagContent);
    }
    if (kind === "cutscene") {
      const chunk = (this._hooks?.createCutsceneChunk ?? this.createCutsceneChunk.bind(this))(
        imageTagContent,
      );
      if (chunk.target) state.noticedImages.push(chunk.target);
      return chunk;
    }
    const chunk = (this._hooks?.createImageChunk ?? this.createImageChunk.bind(this))(
      imageTagContent,
    );
    if (chunk.control !== "hide" && chunk.assets?.length) {
      state.noticedImages.push(...chunk.assets);
    }
    return chunk;
  }

  protected buildAudioBracketChunk(state: LineScanState, audioTagContent: string): Chunk {
    const chunk = (this._hooks?.createAudioChunk ?? this.createAudioChunk.bind(this))(
      audioTagContent,
    );
    if ((chunk.control === "play" || chunk.control === "queue") && chunk.assets?.length) {
      state.noticedAudio.push(...chunk.assets);
    }
    return chunk;
  }

  protected consumeScannedTextCommand(
    state: LineScanState,
    chars: readonly string[],
    startIndex: number,
  ): number | null {
    let valueEnd = startIndex;
    while (
      valueEnd < chars.length &&
      chars[valueEnd] !== SCAN_OPEN &&
      chars[valueEnd] !== SCAN_CLOSE
    ) {
      valueEnd += 1;
    }
    const tag = readTextCommandAt(chars.slice(startIndex, valueEnd).join(""), 0);
    if (!tag) return null;
    let next = startIndex;
    for (let read = 0; read < tag.next; next += 1) {
      read += chars[next]!.length;
    }
    this.actOnTag(state, tag.content);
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
    this.actOnTag(state, tags.open);
  }

  protected closeMarks(state: LineScanState, count: number): void {
    for (let n = 0; n < count; n += 1) {
      const mark = state.activeMarks.pop();
      const tags = mark ? markTags(mark) : undefined;
      if (tags) this.actOnTag(state, tags.close);
    }
  }

  protected refreshLook(state: LineScanState): void {
    state.look = state.looks.length
      ? mergeStyles(state.looks.map((entry) => entry.style))
      : undefined;
  }

  protected actOnTag(state: LineScanState, content: string): void {
    const tag = readStoryTag(content);
    if (!tag.known) return;
    if (tag.closes) {
      this.closeTag(state, tag.name);
      return;
    }
    if (EFFECT_TAGS.includes(tag.name)) {
      state.effects.push({ name: tag.name, level: storyTagLevel(tag)?.level ?? 1, letters: 0 });
      return;
    }
    if (this.applyControlTag(state, tag.name, tag.argument)) return;
    if (LOOK_TAGS.includes(tag.name)) {
      const level = storyTagLevel(tag)?.level;
      state.looks.push({
        name: tag.name,
        style: lookStyle(tag.name, level === undefined ? tag.argument : ""),
        ...(level !== undefined ? { level } : {}),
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

  protected applyControlTag(
    state: LineScanState,
    name: string,
    argument: string | undefined,
  ): boolean {
    if (name === "speed") {
      state.speedModifier = getNumberValue(argument, 1);
      return true;
    }
    if (name === "pitch" || name === "p") {
      state.pitchModifier = getNumberValue(argument, 0);
      return true;
    }
    if (name === "wait" || name === "w") {
      const waitChunk: Chunk = {
        duration: getNumberValue(argument, 0),
        speed: 1,
        ...(!argument ? { text: "" } : {}),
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
