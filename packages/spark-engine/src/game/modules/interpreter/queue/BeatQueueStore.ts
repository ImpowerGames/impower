import {
  isTextRun,
  plainText as runsText,
  sameRuns,
  splitRunLines,
  trimRuns,
  withoutDirectives,
  type DisplayCue,
  type DisplayRun,
} from "@impower/sparkdown/src/display/displayRuns";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import { beatKindOfTarget } from "../../../core/constants/BEAT_KIND_OF_TARGET";
import type { CutsceneInstruction, LoadInstruction } from "../../../core/types/Instruction";
import type { BeatKind, Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { ownList } from "../../../core/utils/ownEntry";
import type { Cue, InterpreterContextView } from "../context/InterpreterContextView";
import type { StoryLineParser } from "../parse/StoryLineParser";
import { WHITESPACE_REGEX, parentheticalText } from "../parse/storyLineTokens";
import type { BeatTimelineCompiler } from "../timeline/BeatTimelineCompiler";
import type { InstructionOptions } from "../types/InstructionOptions";

export interface ShownBox {
  target: string;
  cue?: Cue;
  runs: DisplayRun[];
}

export interface InterpreterState {
  buffer?: Instructions[];
  box?: ShownBox;
  routing?: { target: string; cue?: DisplayCue; group?: string };
}

export interface AppendBeatOptions {
  target: string;
  cue?: DisplayCue;
  content: readonly DisplayRun[];
  choices: readonly (readonly DisplayRun[])[];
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
    content: readonly DisplayRun[],
    target: string,
    options?: InstructionOptions,
  ) => Instructions;
  resolveCue?: (written: DisplayCue) => Cue;
}

interface LiftedParenthetical {
  parenthetical: DisplayRun[];
  rest: DisplayRun[];
}

interface ResolvedBoxBeat {
  box: ShownBox | undefined;
  carries: boolean;
  textTarget: string;
  cue: Cue | undefined;
  cueOptions: InstructionOptions;
  boxContent: DisplayRun[];
  boxOptions: InstructionOptions;
  characterNameInstructions: Instructions | undefined;
  characterParentheticalInstructions: Instructions | undefined;
}

const readTableField = (table: Value | undefined, key: string): unknown =>
  table !== null && typeof table === "object" && !Array.isArray(table)
    ? (table as ValueMap)[key]
    : undefined;

const tableRuns = (table: Value | undefined): readonly DisplayRun[] => {
  const text = readTableField(table, "text");
  return Array.isArray(text)
    ? (text as readonly DisplayRun[])
    : typeof text === "string" && text
      ? [{ kind: "value", text }]
      : [];
};

const namesSpeaker = (cue: Cue): boolean => runsText(cue.name).trim() !== "";

const withoutCueDirectives = (cue: Cue): Cue => ({
  ...cue,
  name: withoutDirectives(cue.name),
  parenthetical: withoutDirectives(cue.parenthetical),
});

const withoutLineEnd = (runs: readonly DisplayRun[]): DisplayRun[] => {
  const last = runs.at(-1);
  if (last?.kind !== "text" || !last.text.endsWith("\n")) return [...runs];
  const text = last.text.replace(/\r?\n$/, "");
  return text ? [...runs.slice(0, -1), { kind: "text", text }] : runs.slice(0, -1);
};

const withoutDirectiveLineBreaks = (runs: readonly DisplayRun[]): DisplayRun[] => {
  const out: DisplayRun[] = [];
  let directive = false;
  let scanning = true;
  for (const run of runs) {
    if (!scanning) {
      out.push(run);
      continue;
    }
    if (run.kind === "directive") {
      directive = true;
      out.push(run);
      continue;
    }
    if (run.kind !== "text" && run.kind !== "value") {
      scanning = false;
      out.push(run);
      continue;
    }
    let text = "";
    let i = 0;
    while (i < run.text.length) {
      const closer =
        run.kind !== "value"
          ? null
          : run.text.startsWith("[[", i)
            ? "]]"
            : run.text.startsWith("((", i)
              ? "))"
              : null;
      if (closer) {
        const end = run.text.indexOf(closer, i + 2);
        if (end < 0) {
          scanning = false;
          break;
        }
        text += run.text.slice(i, end + 2);
        directive = true;
        i = end + 2;
        continue;
      }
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

  protected readonly _parseLine?: (
    content: readonly DisplayRun[],
    target: string,
    options?: InstructionOptions,
  ) => Instructions;

  protected readonly _resolveCue?: (written: DisplayCue) => Cue;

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

  plainText(content: readonly DisplayRun[]): string {
    const target = "plain";
    const instructions = this.parseInstructions(content, target, {
      choice: true,
      playsDirectives: false,
    });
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

  liftParenthetical(content: readonly DisplayRun[]): LiftedParenthetical | null {
    const lines = splitRunLines(content);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const blank = !runsText(line).trim();
      const assetsOnly = line.every(
        (run) => run.kind === "directive" || (isTextRun(run) && !run.text.trim()),
      );
      if (
        (blank && !line.some((run) => run.kind === "directive")) ||
        (assetsOnly && line.length > 0)
      ) {
        continue;
      }
      const parenthetical = parentheticalText(line);
      if (parenthetical === undefined) return null;
      lines.splice(i, 1);
      return {
        parenthetical: parenthetical ? trimRuns(line) : [],
        rest: lines.flatMap((rest, index) =>
          index === 0 ? rest : [{ kind: "text" as const, text: "\n" }, ...rest],
        ),
      };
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
    if (cue && (namesSpeaker(cue) || cue.character)) {
      beat.speaker = {
        name: runsText(withoutDirectives(cue.name)),
        parenthetical: runsText(withoutDirectives(cue.parenthetical)),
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
    choices: readonly (readonly DisplayRun[])[],
    content: readonly DisplayRun[],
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
    content: readonly DisplayRun[],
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

  protected resolveCueFor(written: DisplayCue): Cue {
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
    const { target, cue: written, content, pause = false, extend = false } = options;
    const box = this.state.box;
    const resolved = written ? this.resolveCueFor(written) : undefined;
    const ownCue =
      resolved && options.ownsDirectives === false ? withoutCueDirectives(resolved) : resolved;
    const speaks = Boolean(ownCue && (namesSpeaker(ownCue) || ownCue.character));
    const carried = this.resolveCarriedBoxCue(box, ownCue, speaks, [...content]);
    const boxContent = box ? withoutDirectiveLineBreaks(carried.boxContent) : carried.boxContent;
    const boxTarget = box?.target ?? "";
    const typedBy = box?.cue ? carried.boxCue : ownCue;
    const boxOptions: InstructionOptions = {
      character: typedBy?.character,
      variant: typedBy?.variant,
      spoken: true,
    };
    const continues = Boolean(
      box &&
        this.parseInstructions(boxContent, boxTarget, { ...boxOptions, playsDirectives: false })
          .text,
    );
    const carries = Boolean(
      box && (continues || pause || extend || carried.lifted || (box.cue && speaks)),
    );
    const textTarget = carries ? boxTarget : target || this._contextView.defaultTarget;
    const cue = carries ? carried.boxCue : ownCue;
    return {
      ...this.buildCueInstructions(cue),
      box,
      carries,
      textTarget,
      cue,
      boxContent,
      boxOptions,
    };
  }

  protected resolveCarriedBoxCue(
    box: ShownBox | undefined,
    ownCue: Cue | undefined,
    speaks: boolean,
    content: DisplayRun[],
  ): {
    boxContent: DisplayRun[];
    boxCue: Cue | undefined;
    lifted: LiftedParenthetical | null;
  } {
    if (!box?.cue) {
      return { boxContent: content, boxCue: box?.cue, lifted: null };
    }
    const lifted = this.liftParenthetical(content);
    const boxContent = lifted ? lifted.rest : content;
    const parenthetical = ownCue?.parenthetical.length
      ? ownCue.parenthetical
      : lifted?.parenthetical.length
        ? lifted.parenthetical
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
    return { boxContent, boxCue, lifted };
  }

  protected buildCueInstructions(
    cue: Cue | undefined,
  ): Pick<
    ResolvedBoxBeat,
    "cueOptions" | "characterNameInstructions" | "characterParentheticalInstructions"
  > {
    const cueOptions: InstructionOptions = {};
    let characterNameInstructions: Instructions | undefined;
    let characterParentheticalInstructions: Instructions | undefined;
    if (cue) {
      cueOptions.character = cue.character;
      cueOptions.variant = cue.variant;
      if (cue.name.length > 0) {
        characterNameInstructions = this.parseInstructions(cue.name, "character_name", cueOptions);
      }
      if (cue.parenthetical.length > 0) {
        characterParentheticalInstructions = this.parseInstructions(
          cue.parenthetical,
          "character_parenthetical",
          cueOptions,
        );
      }
    }
    return { cueOptions, characterNameInstructions, characterParentheticalInstructions };
  }

  protected appendContentBeat(resolved: ResolvedBoxBeat, options: AppendBeatOptions): void {
    const { content, pause = false, onward = false, source } = options;
    const { box } = resolved;
    const contentInstructions =
      resolved.carries && box
        ? this.parseInstructions(resolved.boxContent, box.target, {
            ...resolved.boxOptions,
            shown: box.runs,
          })
        : this.parseInstructions(content, resolved.textTarget, {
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
    this.updateBoxAfterContent(contentInstructions, resolved, options);
  }

  protected applyBoxExtension(contentInstructions: Instructions, resolved: ResolvedBoxBeat): void {
    const { box, carries, textTarget, cue } = resolved;
    if (carries && box) {
      const extended: Record<string, number> = {
        [textTarget]: contentInstructions.extended?.[textTarget] ?? 0,
      };
      if (cue?.name.length && box.cue && sameRuns(withoutDirectives(cue.name), box.cue.name)) {
        extended["character_name"] =
          resolved.characterNameInstructions?.text?.["character_name"]?.length ?? 0;
      }
      if (
        cue?.parenthetical.length &&
        box.cue &&
        sameRuns(withoutDirectives(cue.parenthetical), box.cue.parenthetical)
      ) {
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
    options: AppendBeatOptions,
  ): void {
    const { box, carries, cue } = resolved;
    if (options.extend) {
      this.state.box = {
        target: resolved.textTarget,
        runs:
          carries && box
            ? [...box.runs, ...withoutLineEnd(resolved.boxContent)]
            : withoutLineEnd(options.content),
      };
      if (cue) this.state.box.cue = withoutCueDirectives(cue);
    } else if (contentInstructions.text) {
      delete this.state.box;
    }
  }

  protected appendChoiceBeat(
    cueOptions: InstructionOptions,
    choices: readonly (readonly DisplayRun[])[],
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
    choices: readonly (readonly DisplayRun[])[],
    source: ScriptLocation | undefined,
  ): void {
    this.state.buffer ??= [];
    let before: Value[] = [];
    let load: string | null = null;
    const flushGroup = () => {
      const runs = before.flatMap((table) => tableRuns(table));
      if (load === null) {
        if (before.length > 0) this.queueBeat(before, [], runs, source);
      } else {
        const loadInstructions: LoadInstruction[] = `${load}${runsText(runs)}`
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
    routing: { target: string; cue?: DisplayCue };
    ownsDirectives: boolean;
    extend: boolean;
  } {
    const showsText = (table: Value): boolean => /\S/.test(this.plainText(tableRuns(table)));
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
    let routing: { target: string; cue?: DisplayCue } = { target: "" };
    if (inherits) {
      routing = { target: remembered!.target };
      if (remembered!.cue) routing.cue = remembered!.cue;
    } else if (routed) {
      const cue = readTableField(routed, "cue");
      routing = { target: readTableField(routed, "target") as string };
      if (cue !== null && typeof cue === "object" && Array.isArray((cue as DisplayCue).name)) {
        routing.cue = cue as DisplayCue;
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
