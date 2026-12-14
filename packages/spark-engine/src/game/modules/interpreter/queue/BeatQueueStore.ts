import { stripStyleCodes, stripTagCodes } from "@impower/sparkdown/src/display/displayStyle";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import { beatKindOfTarget } from "../../../core/constants/BEAT_KIND_OF_TARGET";
import type {
  CutsceneInstruction,
  LoadInstruction,
  TextInstruction,
} from "../../../core/types/Instruction";
import type { BeatKind, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { ownList } from "../../../core/utils/ownEntry";
import type { Cue, InterpreterContextView } from "../context/InterpreterContextView";
import type { StoryLineParser } from "../parse/StoryLineParser";
import {
  ASSET_LINE_REGEX,
  PARENTHETICAL_REGEX,
  WHITESPACE_REGEX,
} from "../parse/storyLineTokens";
import type { BeatTimelineCompiler } from "../timeline/BeatTimelineCompiler";
import type { InstructionOptions } from "../types/InstructionOptions";

export interface ShownBox {
  target: string;
  cue?: Cue;
  text: TextInstruction[];
}

export interface InterpreterState {
  buffer?: Instructions[];
  box?: ShownBox;
  routing?: { target: string; character?: string; group?: string };
}

export interface AppendBeatOptions {
  target: string;
  characterDeclaration?: string;
  content: string;
  choices: string[];
  pause?: boolean;
  extend?: { spaces: string };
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
  parseLine?: (content: string, target: string, options?: InstructionOptions) => Instructions;
  resolveCue?: (characterDeclaration: string) => Cue;
}

interface ResolvedBoxBeat {
  box: ShownBox | undefined;
  carries: boolean;
  textTarget: string;
  cue: Cue | undefined;
  cueOptions: InstructionOptions;
  boxInstructions: Instructions | undefined;
  characterNameInstructions: Instructions | undefined;
  characterParentheticalInstructions: Instructions | undefined;
}

const readTableField = (table: Value | undefined, key: string): unknown =>
  table !== null && typeof table === "object" && !Array.isArray(table)
    ? (table as ValueMap)[key]
    : undefined;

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

  protected readonly _parseLine?: (
    content: string,
    target: string,
    options?: InstructionOptions,
  ) => Instructions;

  protected readonly _resolveCue?: (characterDeclaration: string) => Cue;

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

  shouldFlush(): boolean {
    const buffer = this.state.buffer;
    const first = buffer?.[0];
    return Boolean(
      first?.load ||
        first?.cutscene ||
        first?.text ||
        first?.layout ||
        Number(first?.end) > 0 ||
        buffer?.some((beat) => beat.load || beat.cutscene),
    );
  }

  requeue(instructions: Instructions): void {
    this.state.buffer ??= [];
    this.state.buffer.unshift(instructions);
  }

  flush(): Instructions | undefined {
    return this.state.buffer?.shift();
  }

  clearBoxAndRouting(): void {
    delete this.state.routing;
    delete this.state.box;
  }

  clearQueuedBeats(): void {
    this.state.buffer = [];
    this.clearBoxAndRouting();
  }

  plainText(content: string): string {
    const target = "plain";
    const instructions = this.parseInstructions(content, target, { choice: true });
    return (instructions.text?.[target] ?? []).map((event) => event.text ?? "").join("");
  }

  merge(a: Instructions, b: Instructions, prefix = false): void {
    if (a.imageOrder || b.imageOrder) {
      const order = (inst: Instructions) =>
        inst.imageOrder ??
        Object.entries(inst.image ?? {}).flatMap(([target, events]) => events.map(() => target));
      a.imageOrder = prefix ? [...order(b), ...order(a)] : [...order(a), ...order(b)];
    }
    const text = mergeRecordLists(a.text, b.text, prefix);
    if (text) a.text = text;
    const audio = mergeRecordLists(a.audio, b.audio, prefix);
    if (audio) a.audio = audio;
    const image = mergeRecordLists(a.image, b.image, prefix);
    if (image) a.image = image;
    const layout = mergeRecordLists(a.layout, b.layout, prefix);
    if (layout) a.layout = layout;
    const load = mergeListField(a.load, b.load, prefix);
    if (load) a.load = load;
    const cutscene = mergeListField(a.cutscene, b.cutscene, prefix);
    if (cutscene) a.cutscene = cutscene;
    if (b.speech) a.speech = b.speech;
    if (b.waits) a.waits = true;
    if (b.onward) a.onward = true;
    if (b.end > a.end) a.end = b.end;
    const choices = mergeListField(a.choices, b.choices, prefix);
    if (choices) a.choices = choices;
    const uuids = mergeListField(a.uuids, b.uuids, prefix);
    if (uuids) a.uuids = uuids;
  }

  joinLayoutBefore(beat: Instructions, earlier: Instructions): Instructions | undefined {
    const { layout, end, kind: _kind, source: _source, ...rest } = earlier;
    if (!layout || Object.keys(rest).length > 0) return undefined;
    const earlierKeys = Object.keys(layout);
    const laterKeys = Object.keys(beat.layout ?? {});
    const shared = earlierKeys.filter((key) => laterKeys.includes(key));
    if (
      shared.length > 1 ||
      (shared.length === 1 && (earlierKeys.at(-1) !== shared[0] || laterKeys[0] !== shared[0]))
    ) {
      return undefined;
    }
    const joined = structuredClone(beat);
    this.merge(joined, { layout, end }, true);
    joined.layout = { ...layout, ...joined.layout };
    return joined;
  }

  liftParenthetical(content: string): { parenthetical: string; rest: string } | null {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (!stripStyleCodes(line).trim() || ASSET_LINE_REGEX.test(line)) continue;
      const match = stripTagCodes(line).match(PARENTHETICAL_REGEX);
      if (!match) return null;
      lines.splice(i, 1);
      return { parenthetical: match[4] || "", rest: lines.join("\n") };
    }
    return null;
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
    if (cue?.name || cue?.character) {
      beat.speaker = {
        name: stripStyleCodes(cue.name),
        parenthetical: stripStyleCodes(cue.parenthetical),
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
    if (options.content || options.pause) {
      this.appendContentBeat(resolved, options);
    }
    if (options.choices.length > 0) {
      this.appendChoiceBeat(resolved.cueOptions, options.choices, options.source);
    }
  }

  queueBeat(
    tables: readonly Value[],
    choices: string[],
    content: string,
    source?: ScriptLocation,
  ): void {
    if (tables.some((table) => typeof readTableField(table, "load") === "string")) {
      this.queueLoadTables(tables, choices, source);
      return;
    }
    const pause = tables.some((table) => readTableField(table, "pause") === true);
    const onward = tables.some((table) => readTableField(table, "onward") === true);
    if (readTableField(tables[0], "continues") !== true) {
      delete this.state.box;
    }
    const { routing, ownsDirectives, extend } = this.resolveTableRouting(tables);
    this.appendBeat({
      target: routing.target,
      characterDeclaration: routing.character,
      content,
      choices,
      pause,
      extend,
      source,
      onward,
      ownsDirectives,
    });
  }

  protected parseInstructions(
    content: string,
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    if (this._parseLine) {
      return this._parseLine(content, target, options);
    }
    const parsed = this._parser.parse(content, target, options);
    return this._timeline.compile(parsed.phrases, [], target, options);
  }

  protected resolveCueFor(characterDeclaration: string): Cue {
    return this._resolveCue
      ? this._resolveCue(characterDeclaration)
      : this._contextView.resolveCue(characterDeclaration);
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
    const {
      target,
      characterDeclaration,
      content,
      pause = false,
      ownsDirectives = true,
    } = options;
    const box = this.state.box;
    const ownCue = characterDeclaration ? this.resolveCueFor(characterDeclaration) : undefined;
    const speaks = Boolean(ownCue?.name || ownCue?.character);
    const directives = ownsDirectives && ownCue?.directives ? ownCue.directives : "";
    const { boxContent, boxCue, lifted } = this.resolveCarriedBoxCue(
      box,
      ownCue,
      speaks,
      content,
    );
    const boxTarget = box?.target ?? "";
    const boxInstructions = this.parseCarriedBoxContent(
      box,
      boxTarget,
      boxCue,
      ownCue,
      boxContent,
      pause,
      lifted,
    );
    const carries = this.doesBoxCarry(box, boxInstructions, pause, lifted, speaks);
    const textTarget = carries ? boxTarget : target || this._contextView.defaultTarget;
    const cue = carries ? boxCue : ownCue;
    return this.buildCueInstructions(box, carries, textTarget, cue, directives, boxInstructions);
  }

  protected resolveCarriedBoxCue(
    box: ShownBox | undefined,
    ownCue: Cue | undefined,
    speaks: boolean,
    content: string,
  ): {
    boxContent: string;
    boxCue: Cue | undefined;
    lifted: { parenthetical: string; rest: string } | null;
  } {
    if (!box?.cue) {
      return { boxContent: content, boxCue: undefined, lifted: null };
    }
    const lifted = this.liftParenthetical(content);
    const boxContent = lifted ? lifted.rest : content;
    const parenthetical =
      ownCue?.parenthetical || (lifted ? lifted.parenthetical : "") || box.cue.parenthetical;
    const boxCue: Cue = speaks
      ? {
          name: ownCue!.name,
          variant: ownCue!.variant,
          character: ownCue!.character,
          parenthetical,
        }
      : {
          name: box.cue.name,
          variant: box.cue.variant,
          character: box.cue.character,
          parenthetical,
        };
    return { boxContent, boxCue, lifted };
  }

  protected parseCarriedBoxContent(
    box: ShownBox | undefined,
    boxTarget: string,
    boxCue: Cue | undefined,
    ownCue: Cue | undefined,
    boxContent: string,
    pause: boolean,
    lifted: { parenthetical: string; rest: string } | null,
  ): Instructions | undefined {
    if (!box || !(boxContent || pause || lifted)) {
      return undefined;
    }
    const typedBy = box.cue ? boxCue : ownCue;
    return this.parseInstructions(boxContent, boxTarget, {
      character: typedBy?.character,
      variant: typedBy?.variant,
      spoken: true,
    });
  }

  protected doesBoxCarry(
    box: ShownBox | undefined,
    boxInstructions: Instructions | undefined,
    pause: boolean,
    lifted: { parenthetical: string; rest: string } | null,
    speaks: boolean,
  ): boolean {
    if (!box) return false;
    return Boolean(boxInstructions?.text || pause || lifted || (box.cue && speaks));
  }

  protected buildCueInstructions(
    box: ShownBox | undefined,
    carries: boolean,
    textTarget: string,
    cue: Cue | undefined,
    directives: string,
    boxInstructions: Instructions | undefined,
  ): ResolvedBoxBeat {
    const cueOptions: InstructionOptions = {};
    let characterNameInstructions: Instructions | undefined;
    let characterParentheticalInstructions: Instructions | undefined;
    if (cue) {
      cueOptions.character = cue.character;
      cueOptions.variant = cue.variant;
      if (directives || cue.name) {
        characterNameInstructions = this.parseInstructions(
          directives + cue.name,
          "character_name",
          cueOptions,
        );
      }
      if (cue.parenthetical) {
        characterParentheticalInstructions = this.parseInstructions(
          cue.parenthetical,
          "character_parenthetical",
          cueOptions,
        );
      }
    }
    return {
      box,
      carries,
      textTarget,
      cue,
      cueOptions,
      boxInstructions,
      characterNameInstructions,
      characterParentheticalInstructions,
    };
  }

  protected appendContentBeat(resolved: ResolvedBoxBeat, options: AppendBeatOptions): void {
    const { content, pause = false, onward = false, extend, source } = options;
    const contentInstructions =
      resolved.boxInstructions ??
      this.parseInstructions(content, resolved.textTarget, {
        ...resolved.cueOptions,
        spoken: true,
      });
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
    this.updateBoxAfterContent(contentInstructions, resolved, extend);
  }

  protected applyBoxExtension(contentInstructions: Instructions, resolved: ResolvedBoxBeat): void {
    const { box, carries, textTarget, cue } = resolved;
    if (carries && box) {
      const text = (contentInstructions.text ??= {});
      ownList(text, textTarget).unshift(...box.text);
      const extended: Record<string, number> = { [textTarget]: box.text.length };
      if (cue?.name && cue.name === box.cue?.name) {
        extended["character_name"] =
          resolved.characterNameInstructions?.text?.["character_name"]?.length ?? 0;
      }
      if (cue?.parenthetical && cue.parenthetical === box.cue?.parenthetical) {
        extended["character_parenthetical"] =
          resolved.characterParentheticalInstructions?.text?.["character_parenthetical"]?.length ??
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
    extend: { spaces: string } | undefined,
  ): void {
    if (extend) {
      const shown = (contentInstructions.text?.[resolved.textTarget] ?? []).map((event) => {
        const copy = { ...event };
        delete copy.after;
        delete copy.over;
        return copy;
      });
      for (const space of extend.spaces) {
        shown.push({ control: "show", text: space });
      }
      this.state.box = { target: resolved.textTarget, text: shown };
      if (resolved.cue) this.state.box.cue = resolved.cue;
    } else if (contentInstructions.text) {
      delete this.state.box;
    }
  }

  protected appendChoiceBeat(
    cueOptions: InstructionOptions,
    choices: string[],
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
        choice: true,
      });
      this.merge(lastTextbox, choiceInstructions);
    }
  }

  protected queueLoadTables(
    tables: readonly Value[],
    choices: string[],
    source: ScriptLocation | undefined,
  ): void {
    const tableText = (table: Value) => {
      const text = readTableField(table, "text");
      return typeof text === "string" ? text : "";
    };
    this.state.buffer ??= [];
    let before: Value[] = [];
    let load: string | null = null;
    const flushGroup = () => {
      const text = before.map(tableText).join("");
      if (load === null) {
        if (before.length > 0) this.queueBeat(before, [], text, source);
      } else {
        const loadInstructions: LoadInstruction[] = stripStyleCodes(`${load}${text}`)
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
      this.appendBeat({ target: "", content: "", choices, source });
    }
  }

  protected resolveTableRouting(tables: readonly Value[]): {
    routing: { target: string; character?: string };
    ownsDirectives: boolean;
    extend?: { spaces: string };
  } {
    const showsText = (table: Value): boolean => {
      const text = readTableField(table, "text");
      return typeof text === "string" && /\S/.test(this.plainText(text));
    };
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
    let routing: { target: string; character?: string } = { target: "" };
    if (inherits) {
      routing = { target: remembered!.target };
      if (remembered!.character) routing.character = remembered!.character;
    } else if (routed) {
      const characterRaw = readTableField(routed, "character");
      routing = { target: readTableField(routed, "target") as string };
      if (typeof characterRaw === "string" && characterRaw) routing.character = characterRaw;
    }
    if (tables.length > 0) {
      this.state.routing = group == null ? routing : { ...routing, group };
    }
    const ownsDirectives =
      readTableField(routed, "inherit") !== true && readTableField(routed, "repeats") !== true;
    const extending = tables.findLast((table) => readTableField(table, "extend") === true);
    const extendText = readTableField(extending, "text");
    return {
      routing,
      ownsDirectives,
      extend: extending
        ? {
            spaces:
              typeof extendText === "string" ? (/[ \t]*$/.exec(extendText)?.[0] ?? "") : "",
          }
        : undefined,
    };
  }
}
