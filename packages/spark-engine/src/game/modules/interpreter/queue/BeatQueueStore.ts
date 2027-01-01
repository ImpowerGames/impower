import {
  plainText as partsText,
  sameParts,
  trimParts,
  valuePart,
  withoutDirectives,
  type StoryCue,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import { beatKindOfTarget } from "../../../core/constants/BEAT_KIND_OF_TARGET";
import type { CutsceneInstruction, LoadInstruction } from "../../../core/types/Instruction";
import type { BeatKind, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { HeldState } from "../../../core/saves/checkpointBody";
import { ownEntry, ownList } from "../../../core/utils/ownEntry";
import { sameFields } from "../../../core/utils/sameItems";
import type { Cue, InterpreterContextView } from "../context/InterpreterContextView";
import type { StoryLineParser } from "../parse/StoryLineParser";
import {
  WHITESPACE_REGEX,
  hasVisiblePairText,
  parsePairParts,
  wrapInnerPair,
  type BoxPair,
} from "../parse/storyLineTokens";
import type { BeatTimelineCompiler } from "../timeline/BeatTimelineCompiler";
import { holdForLayouts, joinLayoutWaits, joinWordHolds, orderLineStart } from "../utils/lineStart";
import type { InstructionOptions, LineOpening } from "../types/InstructionOptions";

export type { BoxPair };

export interface ShownBox {
  target: string;
  cue?: Cue;
  parts: StoryPart[];
  pair?: BoxPair;
}

export interface InterpreterState {
  buffer?: Instructions[];
  box?: ShownBox;
  routing?: { target: string; cue?: StoryCue; group?: string };
}

export interface AppendBeatOptions {
  target: string;
  cue?: StoryCue;
  content: readonly StoryPart[];
  choices: readonly (readonly StoryPart[])[];
  pause?: boolean;
  extend?: boolean;
  source?: ScriptLocation;
  onward?: boolean;
  ownsDirectives?: boolean;
}

export interface BeatQueueStoreOptions {
  contextView: InterpreterContextView;
  parser: StoryLineParser;
  timeline: BeatTimelineCompiler;
  state?: InterpreterState;
  getState?: () => InterpreterState;
  parseLine?: (
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ) => Instructions;
  resolveCue?: (written: StoryCue) => Cue;
}

interface ResolvedBoxBeat {
  box: ShownBox | undefined;
  carries: boolean;
  textTarget: string;
  cue: Cue | undefined;
  cueOptions: InstructionOptions;
  boxContent: StoryPart[];
  freshContent: StoryPart[];
  boxOptions: InstructionOptions;
  characterNameInstructions: Instructions | undefined;
  characterParentheticalInstructions: Instructions | undefined;
}

const readTableField = (table: Value | undefined, key: string): unknown =>
  table !== null && typeof table === "object" && !Array.isArray(table)
    ? (table as ValueMap)[key]
    : undefined;

const tableParts = (table: Value | undefined): readonly StoryPart[] => {
  const text = readTableField(table, "text");
  return Array.isArray(text)
    ? (text as readonly StoryPart[])
    : typeof text === "string" && text
      ? [valuePart(text)]
      : [];
};

const namesSpeaker = (cue: Cue): boolean => partsText(cue.name).trim() !== "";

const withoutCueDirectives = (cue: Cue): Cue => ({
  ...cue,
  name: withoutDirectives(cue.name),
  parenthetical: withoutDirectives(cue.parenthetical),
});

const withoutLineEnd = (runs: readonly StoryPart[]): StoryPart[] => {
  const last = runs.at(-1);
  if (last?.kind !== "text" || !last.text.endsWith("\n")) return [...runs];
  const text = last.text.replace(/\r?\n$/, "");
  return text ? [...runs.slice(0, -1), { kind: "text", text }] : runs.slice(0, -1);
};

const withoutDirectiveLineBreaks = (runs: readonly StoryPart[]): StoryPart[] => {
  const out: StoryPart[] = [];
  let directive = false;
  let scanning = true;
  for (const run of runs) {
    if (!scanning) {
      out.push(run);
      continue;
    }
    if (run.kind === "directive") {
      if (run.directive.inline) {
        scanning = false;
      } else {
        directive = true;
      }
      out.push(run);
      continue;
    }
    if (run.kind !== "text") {
      scanning = false;
      out.push(run);
      continue;
    }
    let text = "";
    let i = 0;
    while (i < run.text.length) {
      const char = run.text[i]!;
      if (char === "\n") {
        if (!directive) {
          scanning = false;
          break;
        }
        text = text.replace(/\r$/, "");
        directive = false;
        i += 1;
        continue;
      }
      if (char.trim()) {
        scanning = false;
        break;
      }
      text += char;
      i += 1;
    }
    text += run.text.slice(i);
    if (text) out.push({ kind: run.kind, text });
  }
  return out;
};

const mergeRecordLists = <T>(
  targetMap: Record<string, T[]> | undefined,
  incomingMap: Record<string, T[]> | undefined,
  prefix: boolean,
): Record<string, T[]> | undefined => {
  if (!targetMap && !incomingMap) return undefined;
  const out = targetMap ?? {};
  if (incomingMap) {
    for (const [key, list] of Object.entries(incomingMap)) {
      ownList(out, key);
      if (prefix) {
        out[key]!.unshift(...list);
      } else {
        out[key]!.push(...list);
      }
    }
  }
  return out;
};

const mergeListField = <T>(
  targetList: T[] | undefined,
  incomingList: readonly T[] | undefined,
  prefix: boolean,
): T[] | undefined => {
  if (!incomingList) return targetList;
  const out = targetList ?? [];
  if (prefix) {
    out.unshift(...incomingList);
  } else {
    out.push(...incomingList);
  }
  return out;
};

export class BeatQueueStore {
  protected readonly _contextView: InterpreterContextView;

  protected readonly _parser: StoryLineParser;

  protected readonly _timeline: BeatTimelineCompiler;

  protected readonly _getState: () => InterpreterState;

  protected readonly _copies = new WeakMap<Instructions, Instructions>();

  protected readonly _parseLine?: (
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ) => Instructions;

  protected readonly _resolveCue?: (written: StoryCue) => Cue;

  constructor(options: BeatQueueStoreOptions) {
    this._contextView = options.contextView;
    this._parser = options.parser;
    this._timeline = options.timeline;
    const ownedState = options.state ?? {};
    this._getState = options.getState ?? (() => ownedState);
    this._parseLine = options.parseLine;
    this._resolveCue = options.resolveCue;
  }

  get state(): InterpreterState {
    return this._getState();
  }

  get hasQueuedBeats(): boolean {
    return (this.state.buffer?.length ?? 0) > 0;
  }

  get queuedBeats(): readonly Instructions[] {
    return this.state.buffer ?? [];
  }

  get nextBeat(): Instructions | undefined {
    return this.state.buffer?.[0];
  }

  copyState(): InterpreterState {
    const { buffer, ...rest } = this.state;
    return { ...structuredClone(rest), ...(buffer && { buffer: this.copyBeats(buffer) }) };
  }

  heldState(): HeldState {
    const { state } = this;
    return state.buffer
      ? { state: { ...state, buffer: [] }, parts: [{ path: ["buffer"], items: this.copyBeats(state.buffer) }] }
      : { state, parts: [] };
  }

  protected copyBeats(beats: readonly Instructions[]): Instructions[] {
    const last = beats.at(-1);
    return beats.map((beat) => {
      if (beat === last || beat.layout) {
        return structuredClone(beat);
      }
      const known = this._copies.get(beat);
      if (known && sameFields(known, beat)) {
        return known;
      }
      const copy = { ...beat };
      this._copies.set(beat, copy);
      return copy;
    });
  }

  shouldFlush(): boolean {
    const buffer = this.state.buffer;
    const first = buffer?.[0];
    return Boolean(
      first?.load ||
        first?.cutscene ||
        first?.text ||
        first?.layout ||
        first?.wordsAfter ||
        (Number(first?.end) > 0 && (!first?.writes || first.timed)) ||
        buffer?.some((beat) => beat.load || beat.cutscene),
    );
  }

  requeue(instructions: Instructions): void {
    this.state.buffer ??= [];
    this.state.buffer.unshift(instructions);
  }

  flush(): Instructions | undefined {
    const beat = this.state.buffer?.shift();
    return beat && this.holdUnplayed(beat);
  }

  holdUnplayed(beat: Instructions): Instructions {
    if (!this._contextView.composesLayoutTransitions) {
      holdForLayouts(beat, (event) => this._contextView.layoutEnd(event));
    }
    return beat;
  }

  clearBoxAndRouting(): void {
    delete this.state.routing;
    delete this.state.box;
  }

  clearQueuedBeats(): void {
    this.state.buffer = [];
    this.clearBoxAndRouting();
  }

  plainText(content: readonly StoryPart[]): string {
    const target = "plain";
    const instructions = this.parseInstructions(content, target, {
      choice: true,
      playsDirectives: false,
    });
    return (instructions.text?.[target] ?? []).map((event) => event.text ?? "").join("");
  }

  merge(a: Instructions, b: Instructions, prefix = false): void {
    joinWordHolds(a, prefix ? b : a, prefix ? a : b);
    joinLayoutWaits(prefix ? b : a, prefix ? a : b);
    if (a.imageOrder || b.imageOrder) {
      const order = (inst: Instructions) =>
        inst.imageOrder ??
        Object.entries(inst.image ?? {}).flatMap(([target, events]) => events.map(() => target));
      a.imageOrder = prefix ? [...order(b), ...order(a)] : [...order(a), ...order(b)];
    }
    const text = mergeRecordLists(a.text, b.text, prefix);
    if (text) a.text = text;
    const writes = mergeRecordLists(a.writes, b.writes, prefix);
    if (writes) a.writes = writes;
    const audio = mergeRecordLists(a.audio, b.audio, prefix);
    if (audio) a.audio = audio;
    const image = mergeRecordLists(a.image, b.image, prefix);
    if (image) a.image = image;
    orderLineStart(a);
    const layout = mergeListField(a.layout, b.layout, prefix);
    if (layout) a.layout = layout;
    const load = mergeListField(a.load, b.load, prefix);
    if (load) a.load = load;
    const cutscene = mergeListField(a.cutscene, b.cutscene, prefix);
    if (cutscene) a.cutscene = cutscene;
    if (b.speech) a.speech = b.speech;
    if (b.waits) a.waits = true;
    if (b.timed) a.timed = true;
    if (b.onward) a.onward = true;
    if (b.end > a.end) a.end = b.end;
    const choices = mergeListField(a.choices, b.choices, prefix);
    if (choices) a.choices = choices;
    const uuids = mergeListField(a.uuids, b.uuids, prefix);
    if (uuids) a.uuids = uuids;
  }

  joinLayoutBefore(beat: Instructions, earlier: Instructions): Instructions | undefined {
    const { layout, end, kind: _kind, source: _source, clears: _clears, ...rest } = earlier;
    if (!layout || Object.keys(rest).length > 0) return undefined;
    const joined = structuredClone(beat);
    this.merge(joined, structuredClone({ layout, end }), true);
    return joined;
  }

  describeBeat(
    beat: Instructions,
    kind: BeatKind | undefined,
    cue: Cue | undefined,
    source: ScriptLocation | undefined,
  ): void {
    if (kind) {
      beat.kind = kind;
    } else {
      delete beat.kind;
    }
    if (cue && (namesSpeaker(cue) || cue.character)) {
      beat.speaker = {
        name: partsText(withoutDirectives(cue.name)),
        parenthetical: partsText(withoutDirectives(cue.parenthetical)),
      };
      if (cue.character) beat.speaker.character = cue.character;
    } else {
      delete beat.speaker;
    }
    if (cue?.variant) {
      beat.variant = cue.variant;
    } else {
      delete beat.variant;
    }
    if (source) {
      beat.source = source;
    } else {
      delete beat.source;
    }
  }

  appendBeat(options: AppendBeatOptions): void {
    this.state.buffer ??= [];
    const resolved = this.resolveBeatBoxAndCue(options);
    if (options.content.length > 0 || options.pause) {
      this.appendContentBeat(resolved, options);
    }
    if (options.choices.length > 0) {
      this.appendChoiceBeat(resolved.cueOptions, options.choices, options.source);
    }
  }

  queueBeat(
    tables: readonly Value[],
    choices: readonly (readonly StoryPart[])[],
    content: readonly StoryPart[],
    source?: ScriptLocation,
  ): void {
    if (tables.some((table) => typeof readTableField(table, "load") === "string")) {
      this.queueLoadTables(tables, choices, source);
      return;
    }
    const pause = tables.some((table) => readTableField(table, "pause") === true);
    const onward = tables.some((table) => readTableField(table, "onward") === true);
    if (readTableField(tables[0], "continues") !== true) {
      this.closeUntakenBox(source);
      delete this.state.box;
    }
    const { routing, ownsDirectives, extend } = this.resolveTableRouting(tables);
    this.appendBeat({
      target: routing.target,
      cue: routing.cue,
      content: [...content],
      choices,
      pause,
      extend,
      source,
      onward,
      ownsDirectives,
    });
  }

  protected parseInstructions(
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    if (this._parseLine) {
      return this._parseLine(content, target, options);
    }
    const parsed = this._parser.parse(content, target, options);
    const result = this._timeline.compile(parsed.phrases, [], target, options);
    if (parsed.shownEvents !== undefined) result.extended = { [target]: parsed.shownEvents };
    return result;
  }

  protected resolveCueFor(written: StoryCue): Cue {
    return this._resolveCue ? this._resolveCue(written) : this._contextView.resolveCue(written);
  }

  protected loadBeat(load: LoadInstruction[]): Instructions {
    const beat: Instructions = { load, end: 0 };
    if (this.state.box) beat.extended = {};
    return beat;
  }

  protected cutsceneBeat(cutscene: CutsceneInstruction): Instructions {
    const beat: Instructions = { cutscene: [cutscene], end: 0 };
    if (this.state.box) beat.extended = {};
    return beat;
  }

  protected resolveBeatBoxAndCue(options: AppendBeatOptions): ResolvedBoxBeat {
    const { target, cue: written, content, pause, extend } = options;
    const box = this.state.box;
    const resolved = written ? this.resolveCueFor(written) : undefined;
    const ownCue =
      resolved && options.ownsDirectives === false ? withoutCueDirectives(resolved) : resolved;
    const speaks = Boolean(ownCue && (namesSpeaker(ownCue) || ownCue.character));
    const carried = this.resolveCarriedBoxCue(box, ownCue, speaks, [...content]);
    const boxContent = box ? withoutDirectiveLineBreaks(carried.boxContent) : carried.boxContent;
    const boxTarget = box?.target ?? "";
    const typedBy = box?.cue ? carried.boxCue : ownCue;
    const opening: LineOpening = { over: false };
    const boxOptions: InstructionOptions = {
      opening,
      character: typedBy?.character,
      variant: typedBy?.variant,
      spoken: true,
    };
    const continues = Boolean(box && this.hasVisibleText(boxContent, boxTarget, boxOptions));
    const carries = Boolean(box && (continues || pause || extend || (box.cue && speaks)));
    const textTarget = carries ? boxTarget : target || this._contextView.defaultTarget;
    const cue = carries ? carried.boxCue : ownCue;
    return {
      ...this.buildCueInstructions(cue, opening, carries ? box?.cue : undefined),
      box,
      carries,
      textTarget,
      cue,
      boxContent: this.withInlineCueParenthetical(boxContent, ownCue, box, carries, true),
      freshContent: this.withInlineCueParenthetical(content, ownCue, box, carries, false),
      boxOptions,
    };
  }

  protected resolveCarriedBoxCue(
    box: ShownBox | undefined,
    ownCue: Cue | undefined,
    speaks: boolean,
    content: StoryPart[],
  ): {
    boxContent: StoryPart[];
    boxCue: Cue | undefined;
  } {
    if (!box?.cue) {
      return { boxContent: content, boxCue: box?.cue };
    }
    const parenthetical = ownCue?.parenthetical.length
      ? ownCue.parenthetical
      : box.cue.parenthetical;
    const boxCue: Cue = speaks
      ? {
          name: ownCue!.name,
          variant: ownCue!.variant,
          character: ownCue!.character,
          parenthetical,
        }
      : {
          name: [
            ...(ownCue?.name.filter((run) => run.kind === "directive") ?? []),
            ...box.cue.name,
          ],
          variant: box.cue.variant,
          character: box.cue.character,
          parenthetical,
        };
    return { boxContent: content, boxCue };
  }

  protected pairFor(target: string, options?: InstructionOptions): BoxPair {
    const typewriter = this._contextView.typewriterFor(target, options);
    return {
      typewriter: this._contextView.typewriterNameFor(target, options),
      prefix: typewriter?.prefix ?? "",
      suffix: typewriter?.suffix ?? "",
    };
  }

  protected hasVisibleText(
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ): boolean {
    return Boolean(
      this.parseInstructions(content, target, { ...options, opening: undefined, playsDirectives: false }).text,
    );
  }

  protected parseBoxedCue(
    parts: readonly StoryPart[],
    target: string,
    cueOptions: InstructionOptions,
  ): Instructions {
    const pair = this.pairFor(target, cueOptions);
    const options = { ...cueOptions, inCue: true };
    if ((pair.prefix || pair.suffix) && this.hasVisibleText(parts, target, cueOptions)) {
      return this.parseInstructions(parts, target, {
        ...options,
        prefix: pair.prefix || undefined,
        suffix: pair.suffix || undefined,
      });
    }
    return this.parseInstructions(parts, target, options);
  }

  protected cueParentheticalTarget(): string | undefined {
    return this._contextView.defaultCueTextTarget;
  }

  protected isDeclaredCueParentheticalTarget(target: string | undefined): target is string {
    return Boolean(target && this._contextView.hasLayoutElement(target));
  }

  protected withInlineCueParenthetical(content: readonly StoryPart[], ownCue: Cue | undefined, box: ShownBox | undefined, carries: boolean, forCarried: boolean): StoryPart[] {
    const cueParenTarget = this.cueParentheticalTarget();
    if (carries !== forCarried || !ownCue?.parenthetical.length || this.isDeclaredCueParentheticalTarget(cueParenTarget)) {
      return [...content];
    }
    if (forCarried && box?.cue && sameParts(withoutDirectives(ownCue.parenthetical), box.cue.parenthetical)) {
      return [...content];
    }
    return this.prependInlineCueParenthetical(content, ownCue.parenthetical, cueParenTarget);
  }

  protected prependInlineCueParenthetical(content: readonly StoryPart[], parenthetical: readonly StoryPart[], target: string | undefined): StoryPart[] {
    const part: StoryPart = {
      kind: "directive",
      directive: { kind: "text", control: "write", ...(target ? { target } : {}), assets: [], clauses: {}, text: [...parenthetical], inline: true },
    };
    const first = content[0];
    const needsSpace =
      content.length > 0 &&
      !(first?.kind === "text" && /^\s/.test(first.text)) &&
      this.hasVisibleText(content, this._contextView.defaultTarget || "dialogue");
    return needsSpace ? [part, { kind: "text", text: " " }, ...content] : [part, ...content];
  }

  protected closeUntakenBox(source: ScriptLocation | undefined): void {
    const box = this.state.box;
    if (!box?.pair?.suffix) return;
    if (!hasVisiblePairText(parsePairParts(box.pair.suffix, this._contextView.effectNames))) return;
    const closingVariant =
      box.pair.typewriter !== box.target ? box.pair.typewriter : undefined;
    const closing = this.parseInstructions([], box.target, {
      character: box.cue?.character,
      variant: closingVariant,
      spoken: true,
      shown: trimParts(box.parts, { start: false, end: true }),
      prefix: box.pair.prefix || undefined,
      prefixShown: true,
      suffix: box.pair.suffix,
    });
    closing.onward = true;
    const extended: Record<string, number> = {
      [box.target]: ownEntry(closing.extended, box.target) ?? 0,
    };
    if (box.cue) {
      const cueBuilt = this.buildCueInstructions(box.cue);
      const cueParenTarget = this.cueParentheticalTarget();
      if (cueBuilt.characterParentheticalInstructions && cueParenTarget) {
        extended[cueParenTarget] =
          cueBuilt.characterParentheticalInstructions.text?.[cueParenTarget]?.length ?? 0;
        this.merge(closing, cueBuilt.characterParentheticalInstructions, true);
      }
      if (cueBuilt.characterNameInstructions) {
        extended["speakername"] =
          cueBuilt.characterNameInstructions.text?.["speakername"]?.length ?? 0;
        this.merge(closing, cueBuilt.characterNameInstructions, true);
      }
    }
    closing.extended = extended;
    this.describeBeat(closing, beatKindOfTarget(box.target), box.cue, source);
    (this.state.buffer ??= []).push(closing);
  }

  protected buildCueInstructions(
    cue: Cue | undefined,
    opening: LineOpening = { over: false },
    shown?: Cue,
  ): Pick<
    ResolvedBoxBeat,
    "cueOptions" | "characterNameInstructions" | "characterParentheticalInstructions"
  > {
    const cueOptions: InstructionOptions = { opening };
    let characterNameInstructions: Instructions | undefined;
    let characterParentheticalInstructions: Instructions | undefined;
    if (cue) {
      cueOptions.character = cue.character;
      cueOptions.variant = cue.variant;
      const boxed = (parts: StoryPart[], target: string, was?: StoryPart[]) =>
        this.parseBoxedCue(parts, target, {
          ...cueOptions,
          cueShown: was != null && sameParts(withoutDirectives(parts), was),
        });
      if (cue.name.length > 0) {
        characterNameInstructions = boxed(cue.name, "speakername", shown?.name);
      }
      const cueParenTarget = this.cueParentheticalTarget();
      if (cue.parenthetical.length > 0 && this.isDeclaredCueParentheticalTarget(cueParenTarget)) {
        characterParentheticalInstructions = boxed(cue.parenthetical, cueParenTarget, shown?.parenthetical);
      }
    }
    return { cueOptions, characterNameInstructions, characterParentheticalInstructions };
  }

  protected parseCarriedContentBeat(
    box: ShownBox,
    resolved: ResolvedBoxBeat,
    extend: boolean,
  ): {
    contentInstructions: Instructions;
    savedPartContent: StoryPart[];
    nextPair: BoxPair | undefined;
  } {
    const partPair = this.pairFor(box.target, resolved.boxOptions);
    if (box.pair) {
      const sameTypewriter = partPair.typewriter === box.pair.typewriter;
      const savedPartContent =
        !sameTypewriter &&
        (partPair.prefix || partPair.suffix) &&
        this.hasVisibleText(resolved.boxContent, box.target, resolved.boxOptions)
          ? wrapInnerPair(resolved.boxContent, partPair, this._contextView.effectNames)
          : resolved.boxContent;
      const contentInstructions = this.parseInstructions(savedPartContent, box.target, {
        ...resolved.boxOptions,
        shown: box.parts,
        prefix: box.pair.prefix || undefined,
        prefixShown: true,
        suffix: !extend && box.pair.suffix ? box.pair.suffix : undefined,
      });
      return { contentInstructions, savedPartContent, nextPair: box.pair };
    }
    if (!partPair.prefix && !partPair.suffix) {
      const contentInstructions = this.parseInstructions(resolved.boxContent, box.target, {
        ...resolved.boxOptions,
        shown: box.parts,
      });
      return {
        contentInstructions,
        savedPartContent: resolved.boxContent,
        nextPair: contentInstructions.text ? partPair : undefined,
      };
    }
    if (this.hasVisibleText(resolved.boxContent, box.target, resolved.boxOptions)) {
      const contentInstructions = this.parseInstructions(resolved.boxContent, box.target, {
        ...resolved.boxOptions,
        shown: box.parts,
        prefix: partPair.prefix || undefined,
        prefixShown: false,
        suffix: !extend && partPair.suffix ? partPair.suffix : undefined,
      });
      return { contentInstructions, savedPartContent: resolved.boxContent, nextPair: partPair };
    }
    const contentInstructions = this.parseInstructions(resolved.boxContent, box.target, {
      ...resolved.boxOptions,
      shown: box.parts,
    });
    return { contentInstructions, savedPartContent: resolved.boxContent, nextPair: undefined };
  }

  protected parseFreshContentBeat(
    content: readonly StoryPart[],
    resolved: ResolvedBoxBeat,
    extend: boolean,
  ): {
    contentInstructions: Instructions;
    nextPair: BoxPair | undefined;
  } {
    const spokenOptions: InstructionOptions = { ...resolved.cueOptions, spoken: true };
    const pair = this.pairFor(resolved.textTarget, spokenOptions);
    if (!pair.prefix && !pair.suffix) {
      const contentInstructions = this.parseInstructions(content, resolved.textTarget, spokenOptions);
      return { contentInstructions, nextPair: contentInstructions.text ? pair : undefined };
    }
    if (this.hasVisibleText(content, resolved.textTarget, spokenOptions)) {
      const contentInstructions = this.parseInstructions(content, resolved.textTarget, {
        ...spokenOptions,
        prefix: pair.prefix || undefined,
        suffix: !extend && pair.suffix ? pair.suffix : undefined,
      });
      return { contentInstructions, nextPair: pair };
    }
    return {
      contentInstructions: this.parseInstructions(content, resolved.textTarget, spokenOptions),
      nextPair: undefined,
    };
  }

  protected appendContentBeat(resolved: ResolvedBoxBeat, options: AppendBeatOptions): void {
    const { pause = false, extend = false, onward = false, source } = options;
    const { box } = resolved;
    const parsed =
      resolved.carries && box
        ? this.parseCarriedContentBeat(box, resolved, extend)
        : {
            ...this.parseFreshContentBeat(resolved.freshContent, resolved, extend),
            savedPartContent: resolved.freshContent,
          };
    const { contentInstructions, savedPartContent, nextPair } = parsed;
    if (pause && !contentInstructions.text) {
      contentInstructions.text = { [resolved.textTarget]: [] };
    }
    if (pause) contentInstructions.waits = true;
    if (onward && contentInstructions.text) contentInstructions.onward = true;
    this.applyBoxExtension(contentInstructions, resolved);
    if (contentInstructions.text) {
      if (resolved.characterParentheticalInstructions) {
        this.merge(contentInstructions, resolved.characterParentheticalInstructions, true);
      }
      if (resolved.characterNameInstructions) {
        this.merge(contentInstructions, resolved.characterNameInstructions, true);
      }
    }
    this.pushContentLoadsAndCutscenes(contentInstructions, resolved, source);
    this.updateBoxAfterContent(contentInstructions, resolved, options, savedPartContent, nextPair);
  }

  protected applyBoxExtension(contentInstructions: Instructions, resolved: ResolvedBoxBeat): void {
    const { box, carries, textTarget, cue } = resolved;
    if (carries && box) {
      const extended: Record<string, number> = {
        [textTarget]: ownEntry(contentInstructions.extended, textTarget) ?? 0,
      };
      if (cue?.name.length && box.cue && sameParts(withoutDirectives(cue.name), box.cue.name)) {
        extended["speakername"] =
          resolved.characterNameInstructions?.text?.["speakername"]?.length ?? 0;
      }
      const cueParenTarget = this.cueParentheticalTarget();
      if (
        cueParenTarget &&
        this.isDeclaredCueParentheticalTarget(cueParenTarget) &&
        cue?.parenthetical.length &&
        box.cue &&
        sameParts(withoutDirectives(cue.parenthetical), box.cue.parenthetical)
      ) {
        extended[cueParenTarget] =
          resolved.characterParentheticalInstructions?.text?.[cueParenTarget]?.length ??
          0;
      }
      contentInstructions.extended = extended;
    } else if (box) {
      contentInstructions.extended = {};
    }
  }

  protected pushContentLoadsAndCutscenes(
    contentInstructions: Instructions,
    resolved: ResolvedBoxBeat,
    source: ScriptLocation | undefined,
  ): void {
    const buffer = this.state.buffer!;
    const loads = contentInstructions.load;
    delete contentInstructions.load;
    const cutscenes = contentInstructions.cutscene;
    delete contentInstructions.cutscene;
    const hasOtherContent =
      contentInstructions.text ||
      contentInstructions.writes ||
      contentInstructions.image ||
      contentInstructions.audio ||
      contentInstructions.layout ||
      Number(contentInstructions.end) > 0;
    if ((!loads && !cutscenes) || hasOtherContent) {
      const lastTextbox = buffer.at(-1);
      if (lastTextbox && !lastTextbox.text && !lastTextbox.load && !lastTextbox.cutscene) {
        this.merge(lastTextbox, contentInstructions);
        if (contentInstructions.extended) {
          lastTextbox.extended = contentInstructions.extended;
        } else {
          delete lastTextbox.extended;
        }
        this.describeBeat(lastTextbox, beatKindOfTarget(resolved.textTarget), resolved.cue, source);
      } else {
        this.describeBeat(
          contentInstructions,
          beatKindOfTarget(resolved.textTarget),
          resolved.cue,
          source,
        );
        buffer.push(contentInstructions);
      }
    }
    if (loads) buffer.push(this.loadBeat(loads));
    for (const cutscene of cutscenes ?? []) {
      buffer.push(this.cutsceneBeat(cutscene));
    }
  }

  protected updateBoxAfterContent(
    contentInstructions: Instructions,
    resolved: ResolvedBoxBeat,
    options: AppendBeatOptions,
    savedPartContent: StoryPart[],
    nextPair: BoxPair | undefined,
  ): void {
    const { box, carries, cue } = resolved;
    if (options.extend) {
      this.state.box = {
        target: resolved.textTarget,
        parts:
          carries && box
            ? [...box.parts, ...withoutLineEnd(savedPartContent)]
            : withoutLineEnd(savedPartContent),
      };
      if (cue) this.state.box.cue = withoutCueDirectives(cue);
      if (nextPair) this.state.box.pair = nextPair;
    } else if (contentInstructions.text) {
      delete this.state.box;
    }
  }

  protected appendChoiceBeat(
    cueOptions: InstructionOptions,
    choices: readonly (readonly StoryPart[])[],
    source: ScriptLocation | undefined,
  ): void {
    delete this.state.box;
    const buffer = (this.state.buffer ??= []);
    let lastTextbox = buffer.at(-1);
    if (!lastTextbox) {
      lastTextbox = { end: 0 };
      buffer.push(lastTextbox);
    }
    if (!lastTextbox.text) {
      this.describeBeat(lastTextbox, "choice", undefined, source);
    }
    lastTextbox.options = [
      ...(lastTextbox.options ?? []),
      ...choices.map((choice) => this.plainText(choice)),
    ];
    for (let i = 0; i < choices.length; i += 1) {
      const choiceInstructions = this.parseInstructions(choices[i]!, `choice ${i}`, {
        ...cueOptions,
        delay: lastTextbox.end,
        opening: { over: Boolean(lastTextbox.text || lastTextbox.end) },
        choice: true,
      });
      this.merge(lastTextbox, choiceInstructions);
    }
  }

  protected queueLoadTables(
    tables: readonly Value[],
    choices: readonly (readonly StoryPart[])[],
    source: ScriptLocation | undefined,
  ): void {
    this.state.buffer ??= [];
    let before: Value[] = [];
    let load: string | null = null;
    const flushGroup = () => {
      const runs = before.flatMap((table) => tableParts(table));
      if (load === null) {
        if (before.length > 0) this.queueBeat(before, [], runs, source);
      } else {
        const loadInstructions: LoadInstruction[] = `${load}${partsText(runs)}`
          .split(WHITESPACE_REGEX)
          .filter(Boolean)
          .map((name) => ({ name }));
        this.state.buffer!.push(this.loadBeat(loadInstructions));
      }
      before = [];
    };
    for (const table of tables) {
      const next = readTableField(table, "load");
      if (typeof next === "string") {
        flushGroup();
        load = next;
      } else {
        before.push(table);
      }
    }
    flushGroup();
    if (choices.length > 0) {
      this.appendBeat({ target: "", content: [], choices, source });
    }
  }

  protected resolveTableRouting(tables: readonly Value[]): {
    routing: { target: string; cue?: StoryCue };
    ownsDirectives: boolean;
    extend: boolean;
  } {
    const showsText = (table: Value): boolean => /\S/.test(this.plainText(tableParts(table)));
    const routed = tables.find((table) => {
      const target = readTableField(table, "target");
      if (typeof target !== "string" || !target) return false;
      return readTableField(table, "routes_if_shown") !== true || showsText(table);
    });
    const groupOf = (table: Value | undefined): string | undefined => {
      const group = readTableField(table, "group");
      return typeof group === "string" ? group : undefined;
    };
    const inheritGroup = groupOf(tables.find((table) => readTableField(table, "inherit") === true));
    const group = tables
      .map(groupOf)
      .filter((value) => value != null)
      .at(-1);
    const remembered = this.state.routing;
    const inherits =
      inheritGroup != null && remembered?.group === inheritGroup && remembered.target !== "";
    let routing: { target: string; cue?: StoryCue } = { target: "" };
    if (inherits) {
      routing = { target: remembered!.target };
      if (remembered!.cue) routing.cue = remembered!.cue;
    } else if (routed) {
      const cue = readTableField(routed, "cue");
      routing = { target: readTableField(routed, "target") as string };
      if (cue !== null && typeof cue === "object" && Array.isArray((cue as StoryCue).name)) {
        routing.cue = cue as StoryCue;
      }
    }
    if (tables.length > 0) {
      this.state.routing = group == null ? routing : { ...routing, group };
    }
    const ownsDirectives =
      !inherits &&
      readTableField(routed, "inherit") !== true &&
      readTableField(routed, "repeats") !== true;
    const extend = tables.some((table) => readTableField(table, "extend") === true);
    return { routing, ownsDirectives, extend };
  }
}
