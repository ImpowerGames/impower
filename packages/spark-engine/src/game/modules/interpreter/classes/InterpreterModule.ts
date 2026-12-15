import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/utils/getCharacterIdentifier";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import {
  carryDirective,
  compileTag,
  isTextRun,
  plainText as runsText,
  sameRuns,
  splitRunLines,
  trimRuns,
  withoutDirectives,
  type CarriedDirective,
  type CompiledTag,
  type DisplayCue,
  type DisplayRun,
} from "@impower/sparkdown/src/display/displayRuns";
import { EFFECT_TAGS, LOOK_TAGS, readTextCommandAt } from "@impower/sparkdown/src/display/storyTags";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";
import { mergeStyles } from "../../ui/utils/parseRichText";
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { Module } from "../../../core/classes/Module";
import type {
AudioInstruction,
CutsceneInstruction,
ImageInstruction,
LoadInstruction,
LayoutInstruction,
TextInstruction,
WithInstruction,
} from "../../../core/types/Instruction";
import type {
  BeatKind,
  Instructions,
} from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { beatKindOfTarget } from "../../../core/constants/BEAT_KIND_OF_TARGET";
import { getSynthEnvelopeDuration } from "../../audio/utils/getSynthEnvelopeDuration";
import { getSyllableLength } from "../utils/getSyllableLength";
import { pictureLineEnd, screenLineEnd, withTiming, type AnimationContext } from "../../ui/utils/lineAnimations";
import { presenceLooks, type PresenceLooks } from "../../../core/utils/presenceStyleBlocks";
import type { InterpreterBuiltins } from "../types/InterpreterBuiltins";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import { stressPhrases } from "../utils/stressPhrases";
import { Matcher } from "./helpers/Matcher";
import { readDirective } from "@impower/sparkdown/src/compiler/utils/readDirective";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { ownList } from "../../../core/utils/ownEntry";
import {
  type CharacterNames,
  characterNames,
  cueCharacter,
  cueNameSpellings,
} from "@impower/sparkdown/src/compiler/utils/cueCharacter";

export interface InterpreterConfig {}

export interface InterpreterState {
  buffer?: Instructions[];
  box?: ShownBox;
  routing?: { target: string; cue?: DisplayCue; group?: string };
}

export interface Cue {
  name: DisplayRun[];
  parenthetical: DisplayRun[];
  variant?: string;
  character?: string;
}

export interface ShownBox {
  target: string;
  cue?: Cue;
  runs: DisplayRun[];
}

export interface InterpreterMessageMap extends Record<string, any> {}

const VOICING_CONTROLS: ReadonlySet<string> = new Set(["play", "start", "queue"]);

const SCANNED_MARKS: readonly string[] = ["^", "*", "_", "~~", "::"];

type Cell =
  | { kind: "char"; char: string; raw: boolean; value: boolean }
  | { kind: "tag"; tag: CompiledTag }
  | { kind: "directive"; directive: CarriedDirective }
  | { kind: "valueOpen" }
  | { kind: "valueClose" };

const namesSpeaker = (cue: Cue): boolean => runsText(cue.name).trim() !== "";

const SHOWN_END: CompiledTag = { name: "" };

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

const withoutCueDirectives = (cue: Cue): Cue => ({
  ...cue,
  name: withoutDirectives(cue.name),
  parenthetical: withoutDirectives(cue.parenthetical),
});

type StressPauseMark =
  | "bolded"
  | "italicized"
  | "underlined"
  | "struck"
  | "yelled"
  | "tilde";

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

const sameLook = (
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean => {
  const aKeys = Object.keys(a ?? {});
  return (
    aKeys.length === Object.keys(b ?? {}).length &&
    aKeys.every((key) => a![key] === b?.[key])
  );
};

export class InterpreterModule extends Module<
  InterpreterState,
  InterpreterMessageMap,
  InterpreterBuiltins
> {
  MARKERS = SCANNED_MARKS;

  CHAR_REGEX =
    /\p{RI}\p{RI}|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?(\u{200D}\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?)+|\p{EPres}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Emoji}(\p{EMod}+|\u{FE0F}\u{20E3}?|[\u{E0020}-\u{E007E}]+\u{E007F})|./gsu;

  PARENTHETICAL_REGEX =
    /^([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)([ \t]*)([(][^()]*?[)])([ \t]*)((?:[=].*?[=]|[<].*?[>]|[ \t]*)*)$/;

  WHITESPACE_REGEX = /[ \t\r\n]+/;

  protected _targetPrefixMap: Record<string, string> = {};

  protected _characterNames: CharacterNames = Object.create(null);

  protected _matcherCache = new Map<string, Matcher>();

  protected _presenting?: boolean;

  protected getMatcher(pattern: string | undefined): Matcher | undefined {
    if (!pattern) {
      return undefined;
    }
    let matcher = this._matcherCache.get(pattern);
    if (!matcher) {
      matcher = new Matcher(pattern);
      this._matcherCache.set(pattern, matcher);
    }
    return matcher;
  }

  override getStored() {
    return [];
  }

  override onInit() {
    this.setup();
  }

  override onProgramUpdate() {
    this.setup();
    delete this._state.routing;
    delete this._state.box;
  }

  setup() {
    this._characterNames = characterNames(this.context);
    this._targetPrefixMap = {};
    for (const [k, v] of Object.entries(
      this.context.config?.interpreter.directives || {},
    )) {
      this._targetPrefixMap[v] = k;
    }
  }

  getCharacterIdentifier(characterName: string): string {
    return getCharacterIdentifier(characterName);
  }

  merge(a: Instructions, b: Instructions, prefix = false): void {
    if (a.imageOrder || b.imageOrder) {
      const order = (i: Instructions) =>
        i.imageOrder ??
        Object.entries(i.image ?? {}).flatMap(([target, events]) => events.map(() => target));
      a.imageOrder = prefix ? [...order(b), ...order(a)] : [...order(a), ...order(b)];
    }
    if (a.text || b.text) {
      a.text ??= {};
      if (b.text) {
        for (const [k, v] of Object.entries(b.text)) {
          ownList(a.text, k);
          if (prefix) {
            a.text[k]!.unshift(...v);
          } else {
            a.text[k]!.push(...v);
          }
        }
      }
    }
    if (a.audio || b.audio) {
      a.audio ??= {};
      if (b.audio) {
        for (const [k, v] of Object.entries(b.audio)) {
          ownList(a.audio, k);
          if (prefix) {
            a.audio[k]!.unshift(...v);
          } else {
            a.audio[k]!.push(...v);
          }
        }
      }
    }
    if (a.image || b.image) {
      a.image ??= {};
      if (b.image) {
        for (const [k, v] of Object.entries(b.image)) {
          ownList(a.image, k);
          if (prefix) {
            a.image[k]!.unshift(...v);
          } else {
            a.image[k]!.push(...v);
          }
        }
      }
    }
    if (a.layout || b.layout) {
      a.layout ??= {};
      if (b.layout) {
        for (const [k, v] of Object.entries(b.layout)) {
          ownList(a.layout, k);
          if (prefix) {
            a.layout[k]!.unshift(...v);
          } else {
            a.layout[k]!.push(...v);
          }
        }
      }
    }
    if (b.load) {
      a.load ??= [];
      if (prefix) {
        a.load.unshift(...b.load);
      } else {
        a.load.push(...b.load);
      }
    }
    if (b.cutscene) {
      a.cutscene ??= [];
      if (prefix) {
        a.cutscene.unshift(...b.cutscene);
      } else {
        a.cutscene.push(...b.cutscene);
      }
    }
    if (b.speech) {
      a.speech = b.speech;
    }
    if (b.waits) {
      a.waits = true;
    }
    if (b.onward) {
      a.onward = true;
    }
    if (b.end > a.end) {
      a.end = b.end;
    }
    if (b.choices) {
      a.choices ??= [];
      if (prefix) {
        a.choices.unshift(...b.choices);
      } else {
        a.choices.push(...b.choices);
      }
    }
    if (b.uuids) {
      a.uuids ??= [];
      if (prefix) {
        a.uuids.unshift(...b.uuids);
      } else {
        a.uuids.push(...b.uuids);
      }
    }
  }

  joinLayoutBefore(
    beat: Instructions,
    earlier: Instructions,
  ): Instructions | undefined {
    const { layout, end, kind, source, ...rest } = earlier;
    if (!layout || Object.keys(rest).length > 0) {
      return undefined;
    }
    const earlierKeys = Object.keys(layout);
    const laterKeys = Object.keys(beat.layout ?? {});
    const shared = earlierKeys.filter((key) => laterKeys.includes(key));
    if (
      shared.length > 1 ||
      (shared.length === 1 &&
        (earlierKeys.at(-1) !== shared[0] || laterKeys[0] !== shared[0]))
    ) {
      return undefined;
    }
    const joined = structuredClone(beat);
    this.merge(joined, { layout, end }, true);
    joined.layout = { ...layout, ...joined.layout };
    return joined;
  }

  protected loadBeat(load: LoadInstruction[]): Instructions {
    const beat: Instructions = { load, end: 0 };
    if (this._state.box) beat.extended = {};
    return beat;
  }

  protected cutsceneBeat(cutscene: CutsceneInstruction): Instructions {
    const beat: Instructions = { cutscene: [cutscene], end: 0 };
    if (this._state.box) beat.extended = {};
    return beat;
  }

  protected resolveCue(written: DisplayCue): Cue {
    const characterMap = this.context?.["character"] as any;
    const ownCharacter = (key: string) =>
      characterMap && Object.hasOwn(characterMap, key)
        ? characterMap[key]
        : undefined;
    const spellings = cueNameSpellings(written.name);
    const character = cueCharacter(this.context, this._characterNames, written);
    const characterObj = character ? ownCharacter(character) : undefined;
    const namedByAlias =
      characterObj &&
      !spellings.some(
        (spelling) =>
          spelling === characterObj.$name || spelling === characterObj.name,
      );
    const name: DisplayRun[] =
      !written.speaker &&
      !namedByAlias &&
      typeof characterObj?.name === "string" &&
      characterObj.name &&
      !spellings.includes(characterObj.name)
        ? [
            ...written.name.filter((run) => run.kind === "directive"),
            { kind: "value", text: characterObj.name },
          ]
        : [...written.name];
    return {
      name,
      parenthetical: [...(written.parenthetical ?? [])],
      ...(written.variant ? { variant: written.variant } : {}),
      character: characterObj?.$name,
    };
  }

  protected parentheticalText(line: readonly DisplayRun[]): string | undefined {
    if (line.some((run) => run.kind === "directive")) return undefined;
    return this.PARENTHETICAL_REGEX.exec(runsText(line))?.[4];
  }

  protected liftParenthetical(
    content: readonly DisplayRun[],
  ): { parenthetical: DisplayRun[]; rest: DisplayRun[] } | null {
    const lines = splitRunLines(content);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const blank = !runsText(line).trim();
      const assetsOnly = line.every(
        (run) => run.kind === "directive" || (isTextRun(run) && !run.text.trim()),
      );
      if ((blank && !line.some((run) => run.kind === "directive")) || (assetsOnly && line.length > 0)) {
        continue;
      }
      const parenthetical = this.parentheticalText(line);
      if (parenthetical === undefined) {
        return null;
      }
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

  protected describeBeat(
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

  protected appendBeat(
    target: string,
    written: DisplayCue | undefined,
    content: DisplayRun[],
    choices: readonly (readonly DisplayRun[])[],
    pause = false,
    extend = false,
    source?: ScriptLocation,
    onward = false,
    ownsDirectives = true,
  ): void {
    this._state.buffer ??= [];
    const defaultTarget = this._targetPrefixMap?.[""] || "";
    const box = this._state.box;
    const resolved = written ? this.resolveCue(written) : undefined;
    const ownCue = resolved && !ownsDirectives ? withoutCueDirectives(resolved) : resolved;
    const speaks = Boolean(ownCue && (namesSpeaker(ownCue) || ownCue.character));
    let boxContent = content;
    let boxCue = box?.cue;
    let lifted: { parenthetical: DisplayRun[]; rest: DisplayRun[] } | null = null;
    if (box?.cue) {
      lifted = this.liftParenthetical(content);
      if (lifted) boxContent = lifted.rest;
      boxCue = {
        name: speaks
          ? ownCue!.name
          : [...(ownCue?.name.filter((run) => run.kind === "directive") ?? []), ...box.cue.name],
        variant: speaks ? ownCue!.variant : box.cue.variant,
        character: speaks ? ownCue!.character : box.cue.character,
        parenthetical: ownCue?.parenthetical.length
          ? ownCue.parenthetical
          : lifted?.parenthetical.length
            ? lifted.parenthetical
            : box.cue.parenthetical,
      };
    }
    if (box) boxContent = withoutDirectiveLineBreaks(boxContent);
    const boxTarget = box?.target ?? "";
    const typedBy = box?.cue ? boxCue : ownCue;
    const boxOptions: InstructionOptions = {
      character: typedBy?.character,
      variant: typedBy?.variant,
      spoken: true,
    };
    const continues = Boolean(box && this.parse(boxContent, boxTarget, { ...boxOptions, playsDirectives: false }).text);
    const carries = Boolean(
      box &&
        (continues ||
          pause ||
          extend ||
          lifted ||
          (box.cue && speaks)),
    );
    const textTarget = carries ? boxTarget : target || defaultTarget;
    const cue = carries ? boxCue : ownCue;
    const options: InstructionOptions = {};
    let characterNameInstructions: Instructions | undefined = undefined;
    let characterParentheticalInstructions: Instructions | undefined =
      undefined;
    if (cue) {
      options.character = cue.character;
      options.variant = cue.variant;
      if (cue.name.length > 0) {
        characterNameInstructions = this.parse(
          cue.name,
          "character_name",
          options,
        );
      }
      if (cue.parenthetical.length > 0) {
        characterParentheticalInstructions = this.parse(
          cue.parenthetical,
          "character_parenthetical",
          options,
        );
      }
    }
    if (content.length > 0 || pause) {
      const contentInstructions =
        carries && box
          ? this.parse(boxContent, boxTarget, { ...boxOptions, shown: box.runs })
          : this.parse(content, textTarget, { ...options, spoken: true });
      if (pause && !contentInstructions.text) {
        contentInstructions.text = { [textTarget]: [] };
      }
      if (pause) {
        contentInstructions.waits = true;
      }
      if (onward && contentInstructions.text) {
        contentInstructions.onward = true;
      }
      if (carries && box) {
        const extended: Record<string, number> = {
          [textTarget]: contentInstructions.extended?.[textTarget] ?? 0,
        };
        if (cue?.name.length && box.cue && sameRuns(withoutDirectives(cue.name), box.cue.name)) {
          extended["character_name"] =
            characterNameInstructions?.text?.["character_name"]?.length ?? 0;
        }
        if (
          cue?.parenthetical.length &&
          box.cue &&
          sameRuns(withoutDirectives(cue.parenthetical), box.cue.parenthetical)
        ) {
          extended["character_parenthetical"] =
            characterParentheticalInstructions?.text?.[
              "character_parenthetical"
            ]?.length ?? 0;
        }
        contentInstructions.extended = extended;
      } else if (box) {
        contentInstructions.extended = {};
      }
      if (contentInstructions.text) {
        if (characterParentheticalInstructions) {
          this.merge(
            contentInstructions,
            characterParentheticalInstructions,
            true,
          );
        }
        if (characterNameInstructions) {
          this.merge(contentInstructions, characterNameInstructions, true);
        }
      }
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
        const lastTextbox = this._state.buffer.at(-1);
        if (
          lastTextbox &&
          !lastTextbox?.text &&
          !lastTextbox?.load &&
          !lastTextbox?.cutscene
        ) {
          this.merge(lastTextbox, contentInstructions);
          if (contentInstructions.extended) {
            lastTextbox.extended = contentInstructions.extended;
          } else {
            delete lastTextbox.extended;
          }
          this.describeBeat(
            lastTextbox,
            beatKindOfTarget(textTarget),
            cue,
            source,
          );
        } else {
          this.describeBeat(
            contentInstructions,
            beatKindOfTarget(textTarget),
            cue,
            source,
          );
          this._state.buffer.push(contentInstructions);
        }
      }
      if (loads) {
        this._state.buffer.push(this.loadBeat(loads));
      }
      for (const cutscene of cutscenes ?? []) {
        this._state.buffer.push(this.cutsceneBeat(cutscene));
      }
      if (extend) {
        this._state.box = {
          target: textTarget,
          runs: carries && box ? [...box.runs, ...withoutLineEnd(boxContent)] : withoutLineEnd(content),
        };
        if (cue) this._state.box.cue = withoutCueDirectives(cue);
      } else if (contentInstructions.text) {
        delete this._state.box;
      }
    }
    if (choices?.length > 0) {
      delete this._state.box;
      let lastTextbox = this._state.buffer?.at(-1);
      if (!lastTextbox) {
        lastTextbox = { end: 0 };
        this._state.buffer.push(lastTextbox);
      }
      if (!lastTextbox.text) {
        this.describeBeat(lastTextbox, "choice", undefined, source);
      }
      lastTextbox.options = [
        ...(lastTextbox.options ?? []),
        ...choices.map((choice) => this.plainText(choice)),
      ];
      for (let i = 0; i < choices.length; i += 1) {
        const choice = choices[i]!;
        const choiceInstructions = this.parse(choice, `choice ${i}`, {
          ...options,
          delay: lastTextbox.end,
          choice: true,
        });
        this.merge(lastTextbox, choiceInstructions);
      }
    }
  }

  queue(
    tables: readonly Value[],
    choices: readonly (readonly DisplayRun[])[],
    content: readonly DisplayRun[],
    source?: ScriptLocation,
    presented?: boolean,
  ): void {
    const presenting = this._presenting;
    this._presenting = presented;
    try {
      this.queueBeat(tables, choices, content, source);
    } finally {
      this._presenting = presenting;
    }
  }

  protected queueBeat(
    tables: readonly Value[],
    choices: readonly (readonly DisplayRun[])[],
    content: readonly DisplayRun[],
    source?: ScriptLocation,
  ): void {
    const read = (table: Value | undefined, key: string): unknown =>
      table !== null && typeof table === "object" && !Array.isArray(table)
        ? (table as ValueMap)[key]
        : undefined;
    const tableRuns = (table: Value | undefined): readonly DisplayRun[] => {
      const text = read(table, "text");
      return Array.isArray(text)
        ? (text as readonly DisplayRun[])
        : typeof text === "string" && text
          ? [{ kind: "value", text }]
          : [];
    };
    if (tables.some((table) => typeof read(table, "load") === "string")) {
      this._state.buffer ??= [];
      let before: Value[] = [];
      let load: string | null = null;
      const flush = () => {
        const runs = before.flatMap((table) => tableRuns(table));
        if (load === null) {
          if (before.length > 0) this.queueBeat(before, [], runs, source);
        } else {
          const loadInstructions: LoadInstruction[] = `${load}${runsText(runs)}`
            .split(this.WHITESPACE_REGEX)
            .filter(Boolean)
            .map((name) => ({ name }));
          this._state.buffer!.push(this.loadBeat(loadInstructions));
        }
        before = [];
      };
      for (const table of tables) {
        const next = read(table, "load");
        if (typeof next === "string") {
          flush();
          load = next;
        } else {
          before.push(table);
        }
      }
      flush();
      if (choices.length > 0) {
        this.appendBeat("", undefined, [], choices, false, undefined, source);
      }
      return;
    }
    const pause = tables.some((table) => read(table, "pause") === true);
    const onward = tables.some((table) => read(table, "onward") === true);
    if (read(tables[0], "continues") !== true) {
      delete this._state.box;
    }
    const showsText = (table: Value): boolean => /\S/.test(this.plainText(tableRuns(table)));
    const routed = tables.find((table) => {
      const target = read(table, "target");
      if (typeof target !== "string" || !target) return false;
      return read(table, "routes_if_shown") !== true || showsText(table);
    });
    const groupOf = (table: Value | undefined): string | undefined => {
      const group = read(table, "group");
      return typeof group === "string" ? group : undefined;
    };
    const inheritGroup = groupOf(
      tables.find((table) => read(table, "inherit") === true),
    );
    const group = tables.map(groupOf).filter((value) => value != null).at(-1);
    const remembered = this._state.routing;
    const inherits =
      inheritGroup != null &&
      remembered?.group === inheritGroup &&
      remembered.target !== "";
    let routing: { target: string; cue?: DisplayCue } = { target: "" };
    if (inherits) {
      routing = { target: remembered!.target };
      if (remembered!.cue) routing.cue = remembered!.cue;
    } else if (routed) {
      const cue = read(routed, "cue");
      routing = { target: read(routed, "target") as string };
      if (cue !== null && typeof cue === "object" && Array.isArray((cue as DisplayCue).name)) {
        routing.cue = cue as DisplayCue;
      }
    }
    if (tables.length > 0) {
      this._state.routing = group == null ? routing : { ...routing, group };
    }
    const ownsDirectives =
      !inherits && read(routed, "inherit") !== true && read(routed, "repeats") !== true;
    const extending = tables.findLast((table) => read(table, "extend") === true);
    this.appendBeat(
      routing.target,
      routing.cue,
      [...content],
      choices,
      pause,
      Boolean(extending),
      source,
      onward,
      ownsDirectives,
    );
  }

  shouldFlush(): boolean {
    return Boolean(
      this._state.buffer?.[0]?.load ||
      this._state.buffer?.[0]?.cutscene ||
      this._state.buffer?.[0]?.text ||
      this._state.buffer?.[0]?.layout ||
      Number(this._state.buffer?.[0]?.end) > 0 ||
      this._state.buffer?.some((b) => b.load || b.cutscene),
    );
  }

  get hasQueuedBeats(): boolean {
    return (this._state.buffer?.length ?? 0) > 0;
  }

  get queuedBeats(): readonly Instructions[] {
    return this._state.buffer ?? [];
  }

  get nextBeat(): Instructions | undefined {
    return this._state.buffer?.[0];
  }

  requeue(instructions: Instructions): void {
    this._state.buffer ??= [];
    this._state.buffer.unshift(instructions);
  }

  flush() {
    return this._state.buffer?.shift();
  }

  clearQueuedBeats(): void {
    this._state.buffer = [];
    delete this._state.routing;
    delete this._state.box;
  }

  protected isWhitespace(part: string | undefined) {
    if (!part) {
      return false;
    }
    for (let i = 0; i < part.length; i += 1) {
      const c = part[i]!;
      if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") {
        return false;
      }
    }
    return true;
  }

  protected isSpace(part: string | undefined) {
    if (!part) {
      return false;
    }
    for (let i = 0; i < part.length; i += 1) {
      const c = part[i]!;
      if (c !== " " && c !== "\t") {
        return false;
      }
    }
    return true;
  }

  protected isDash(part: string | undefined) {
    if (!part) {
      return false;
    }
    for (let i = 0; i < part.length; i += 1) {
      const c = part[i]!;
      if (c !== "-") {
        return false;
      }
    }
    return true;
  }

  protected lookupContextValue(
    type: string,
    name: string,
    ...fallbacks: string[]
  ) {
    return getContextEntry(
      this.context as any,
      type,
      this.lookupContextValueName(type, name, ...fallbacks),
    );
  }

  protected typewriterFor(target: string, options?: InstructionOptions) {
    const variant = options?.spoken ? options.variant : undefined;
    const typewriter = variant
      ? getContextEntry(this.context as any, "typewriter", variant)
      : undefined;
    return typewriter || this.lookupContextValue("typewriter", target);
  }

  protected lookupContextValueName(
    type: string,
    name: string,
    ...fallbacks: string[]
  ) {
    for (const candidate of [name, ...fallbacks]) {
      if (getContextEntry(this.context as any, type, candidate || "")) {
        return candidate || "";
      }
    }
    return "$default";
  }

  protected getMinSynthDuration(synth: { envelope?: Record<string, number> }) {
    return getSynthEnvelopeDuration(synth?.envelope);
  }

  protected directiveChunk(directive: CarriedDirective): Chunk {
    switch (directive.kind) {
      case "load":
        return this.createAssetChunk(directive, "load", "load", "");
      case "layout":
        return this.createLayoutChunk(directive);
      case "cutscene":
        return this.createCutsceneChunk(directive);
      case "audio":
        return this.createAudioChunk(directive);
      default:
        return this.createImageChunk(directive);
    }
  }

  protected createImageChunk(directive: CarriedDirective): Chunk {
    const defaultLayer =
      this.context?.config?.interpreter?.fallbacks?.layer;
    const imageChunk = this.createAssetChunk(
      directive,
      "image",
      "show",
      defaultLayer,
    );
    if (imageChunk.control !== "hide" && imageChunk.assets?.length) {
      this._game.module?.assets?.notice("image", imageChunk.assets);
    }
    return imageChunk;
  }

  protected createLayoutChunk(directive: CarriedDirective): Chunk {
    const layoutChunk = this.createAssetChunk(directive, "layout", LayoutVerb.open, "");
    this.applyScreenWaitDuration(layoutChunk);
    return layoutChunk;
  }

  protected createCutsceneChunk(directive: CarriedDirective): Chunk {
    const cutsceneChunk = this.createAssetChunk(
      directive,
      "cutscene",
      "play",
      "",
    );
    if (cutsceneChunk.target) {
      this._game.module?.assets?.notice("image", [cutsceneChunk.target]);
    }
    return cutsceneChunk;
  }

  protected applyScreenWaitDuration(screenChunk: Chunk): void {
    const system = this.context?.system;
    if (screenChunk.clauses?.wait && !(system?.composeBeats && system.transitions !== false)) {
      screenChunk.duration += this.screenHold(screenChunk);
    }
  }

  protected screenHold(chunk: Chunk): number {
    const line = chunk.clauses as { after?: number; over?: number; ease?: string; using?: string } | undefined;
    const entries = chunk.with ?? [];
    const clauses = [
      { ...(line?.using ? { using: line.using } : {}), after: line?.after, over: line?.over, ease: line?.ease },
      ...entries.map((entry) => ({ with: entry.name, ...withTiming(entry) })),
    ];
    const sparkle = this._game.program?.sparkle;
    const styles = (this.context as unknown as AnimationContext | undefined)?.style;
    const navigates = chunk.control === LayoutVerb.navigate;
    const names = (direction: "enter" | "exit") =>
      navigates ? (direction === "exit" ? [chunk.target ?? ""] : (chunk.assets ?? [])) : [chunk.target ?? ""];
    return screenLineEnd(this.context as unknown as AnimationContext, chunk.control ?? "", clauses, (direction) =>
      names(direction).reduce<PresenceLooks>(
        (looks, layout) => {
          const own = presenceLooks(sparkle, styles, { layout });
          return { show: looks.show || own.show, hide: looks.hide || own.hide, layout: looks.layout || own.layout };
        },
        { show: false, hide: false, layout: false },
      ),
    );
  }

  protected pictureHold(chunk: Chunk, over: number | undefined): number {
    const line = chunk.clauses as { after?: number; ease?: string; to?: string; using?: string } | undefined;
    const entries = chunk.with ?? [];
    const travel = line?.to ? (line.after ?? 0) + (over ?? 0) : 0;
    const instruction: ImageInstruction = {
      control: (chunk.control || "show") as ImageInstruction["control"],
      ...(chunk.assets?.length ? { assets: chunk.assets } : {}),
      ...(entries.length ? { with: entries } : {}),
      ...(line?.using ? { using: line.using } : {}),
      ...(line?.after != null ? { after: line.after } : {}),
      ...(over != null ? { over } : {}),
      ...(line?.ease != null ? { ease: line.ease } : {}),
    };
    return Math.max(travel, pictureLineEnd(this.context as unknown as AnimationContext, instruction));
  }

  protected createAudioChunk(directive: CarriedDirective): Chunk {
    const defaultChannel =
      this.context?.config?.interpreter?.fallbacks?.channel;
    const audioChunk = this.createAssetChunk(
      directive,
      "audio",
      "play",
      defaultChannel,
    );
    if (
      (audioChunk.control === "play" || audioChunk.control === "queue") &&
      audioChunk.assets?.length
    ) {
      this._game.module?.assets?.notice("audio", audioChunk.assets);
    }
    const afterDuration = audioChunk.clauses?.["after"];
    const overDuration = audioChunk.clauses?.["over"];
    if (audioChunk.clauses?.wait) {
      audioChunk.duration += afterDuration ?? 0;
      audioChunk.duration += overDuration ?? 0;
    }
    return audioChunk;
  }

  protected createAssetChunk(
    directive: CarriedDirective,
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

  protected timedEntries(
    entries: readonly WithInstruction[],
    time: number,
  ): WithInstruction[] {
    return entries.map((entry) =>
      entry.after != null
        ? { ...entry, after: time + entry.after }
        : time
          ? { ...entry, after: time, afterIsBeatOffset: true }
          : { ...entry },
    );
  }

  protected placeInBeat(event: ImageInstruction | LayoutInstruction, time: number, written: unknown): void {
    if (typeof written === "number") {
      event.after = time + written;
    } else if (time) {
      event.after = time;
      event.afterIsBeatOffset = true;
    }
  }

  plainText(content: readonly DisplayRun[]): string {
    const target = "plain";
    const instructions = this.parse(content, target, { choice: true, playsDirectives: false });
    return (instructions.text?.[target] ?? [])
      .map((event) => event.text ?? "")
      .join("");
  }

  protected cellsOf(line: readonly DisplayRun[]): Cell[] {
    const cells: Cell[] = [];
    const chars = (text: string, raw: boolean, value: boolean) => {
      for (const char of text.match(this.CHAR_REGEX) ?? []) {
        cells.push({ kind: "char", char, raw, value });
      }
    };
    for (const run of line) {
      if (run.kind === "tag") {
        cells.push({ kind: "tag", tag: run.tag });
      } else if (run.kind === "directive") {
        cells.push({ kind: "directive", directive: run.directive });
      } else if (run.kind === "value") {
        cells.push({ kind: "valueOpen" });
        chars(run.text, false, true);
        cells.push({ kind: "valueClose" });
      } else {
        chars(run.text, run.kind === "raw", false);
      }
    }
    return cells;
  }

  parse(
    content: readonly DisplayRun[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    const allPhrases: Phrase[] = [];

    const textTarget = target;
    const character = options?.character;

    let uuids: string[] = [];
    let consecutiveLettersLength = 0;
    let word = "";
    let dashLength = 0;
    let spaceLength = 0;
    let phrasePauseLength = 0;
    let phraseUnpauseLength = 0;
    let escaped = false;
    let hidden = false;
    let raw = false;
    let currChunk: Chunk | undefined = undefined;
    let showing = options?.shown !== undefined;
    let shownEvents = 0;

    const activeMarks: string[] = [];
    let alignModifier = "";
    let speedModifier = 1;
    let pitchModifier: number | undefined = undefined;
    const looks: ActiveLook[] = [];
    const effects: ActiveEffect[] = [];
    let look: Record<string, string> | undefined = undefined;
    const levelOf = (name: string): number =>
      looks.findLast((entry) => entry.name === name)?.level ?? 0;
    const effectOf = (name: string): ActiveEffect | undefined =>
      effects.findLast((entry) => entry.name === name);
    const resetTags = () => {
      looks.length = 0;
      effects.length = 0;
      activeMarks.length = 0;
      raw = false;
      look = undefined;
      alignModifier = "";
      speedModifier = 1;
      pitchModifier = undefined;
      hidden = false;
    };

    const closeShown = () => {
      showing = false;
      currChunk = undefined;
      for (const phrase of allPhrases) {
        for (const chunk of phrase.chunks ?? []) {
          chunk.shown = true;
          if (chunk.text != null && (phrase.target || "") === textTarget) shownEvents += 1;
        }
      }
    };

    const startNewPhrase = () => {
      consecutiveLettersLength = 0;
      word = "";
      dashLength = 0;
      spaceLength = 0;
      phrasePauseLength = 0;
      phraseUnpauseLength = 0;
      currChunk = undefined;
      escaped = false;
    };

    const processLine = (textLine: readonly DisplayRun[], textTarget: string) => {
      const linePhrases: Phrase[] = [];

      const typewriter = this.typewriterFor(textTarget, options);
      const typewriterSynth = this.lookupContextValue(
        "synth",
        textTarget,
        "typewriter",
      );
      const characterSynth = character
        ? this.lookupContextValue("synth", character, "character")
        : undefined;
      const synth = characterSynth ?? typewriterSynth;
      const minSynthDuration = this.getMinSynthDuration(synth);
      const letterPause = typewriter?.letter_pause ?? 0;
      const phrasePause = typewriter?.phrase_pause_scale ?? 1;
      const emDashPause = typewriter?.em_dash_pause_scale ?? 1;
      const pauseScales: [StressPauseMark, number][] = [
        ["bolded", Number(typewriter?.bold_pause_scale) || 0],
        ["italicized", Number(typewriter?.italic_pause_scale) || 0],
        ["underlined", Number(typewriter?.underline_pause_scale) || 0],
        ["struck", Number(typewriter?.strikethrough_pause_scale) || 0],
        ["yelled", Number(typewriter?.yelled_pause_scale) || 0],
        ["tilde", Number(typewriter?.lilt_pause_scale) || 0],
      ];
      const stressPauseScale = (
        ended: Chunk,
        current: Record<StressPauseMark, number | boolean>,
      ): number => {
        let largest = 0;
        for (const [mark, scale] of pauseScales) {
          const level = Number(ended[mark] ?? 0);
          if (level && !current[mark]) {
            largest = Math.max(largest, level * scale);
          }
        }
        return largest;
      };
      const syllableLength = getSyllableLength(minSynthDuration, typewriter);
      const voicedMatcher = this.getMatcher(typewriter?.voiced);
      const yelledMatcher = this.getMatcher(typewriter?.yelled);

      consecutiveLettersLength = 0;
      word = "";
      dashLength = 0;
      spaceLength = 0;
      phrasePauseLength = 0;
      phraseUnpauseLength = 0;
      currChunk = undefined;
      escaped = false;

      const lookOf = () =>
        looks.length ? mergeStyles(looks.map((entry) => entry.style)) : undefined;

      const actOnTag = (tag: CompiledTag | undefined) => {
        if (!tag) return;
        if (tag === SHOWN_END) {
          closeShown();
          return;
        }
        if (tag.closes) {
          const index = looks.findLastIndex((entry) => entry.name === tag.name);
          if (index >= 0) {
            looks.splice(index, 1);
            look = lookOf();
          }
          const effect = effects.findLastIndex((entry) => entry.name === tag.name);
          if (effect >= 0) {
            effects.splice(effect, 1);
          }
        } else if (EFFECT_TAGS.includes(tag.name)) {
          effects.push({
            name: tag.name,
            level: tag.level ?? 1,
            letters: 0,
          });
        } else if (tag.name === "speed") {
          speedModifier = tag.value ?? 1;
        } else if (tag.name === "pitch" || tag.name === "p") {
          pitchModifier = tag.value ?? 0;
        } else if (tag.name === "wait" || tag.name === "w") {
          const waitChunk: Chunk = {
            duration: tag.value ?? 0,
            speed: 1,
          };
          if (tag.value === undefined) {
            waitChunk.text = "";
          }
          const phrase = { target: textTarget, chunks: [waitChunk] };
          linePhrases.push(phrase);
          allPhrases.push(phrase);
          startNewPhrase();
        } else if (tag.name === "!") {
          hidden = true;
        } else if (tag.name === "/!") {
          hidden = false;
        } else if (tag.name === "br") {
          if (hidden) return;
          const currentPhrase = linePhrases.at(-1);
          if (currentPhrase?.text) {
            currentPhrase.text += "\n";
            currentPhrase.chunks ??= [];
            currentPhrase.chunks.push({ text: "\n", duration: 0, speed: 1 });
          } else {
            const phrase = {
              target: textTarget,
              text: "\n",
              chunks: [{ text: "\n", duration: 0, speed: 1 }],
            };
            linePhrases.push(phrase);
            allPhrases.push(phrase);
          }
          currChunk = undefined;
        } else if (LOOK_TAGS.includes(tag.name)) {
          looks.push({
            name: tag.name,
            style: { ...tag.look },
            ...(tag.level !== undefined ? { level: tag.level } : {}),
          });
          look = lookOf();
        }
      };

      const openMark = (mark: string) => {
        const tags = markTags(mark);
        if (!tags) return;
        activeMarks.push(mark);
        actOnTag(compileTag(tags.open));
      };

      const closeMarks = (count: number) => {
        for (let n = 0; n < count; n += 1) {
          const mark = activeMarks.pop();
          const tags = mark ? markTags(mark) : undefined;
          if (tags) actOnTag(compileTag(tags.close));
        }
      };

      const playDirective = (directive: CarriedDirective) => {
        if (showing || options?.playsDirectives === false) {
          startNewPhrase();
          return;
        }
        const directiveChunk = this.directiveChunk(directive);
        const phrase = {
          target: directiveChunk.target,
          chunks: [directiveChunk],
        };
        linePhrases.push(phrase);
        allPhrases.push(phrase);
        startNewPhrase();
      };

      const cells = this.cellsOf(textLine);
      const chars = cells.map((cell) => (cell.kind === "char" ? cell.char : ""));
      const valueText = (from: number): string => {
        let text = "";
        for (let at = from; at < cells.length; at += 1) {
          const cell = cells[at]!;
          if (cell.kind !== "char" || !cell.value) break;
          text += cell.char;
        }
        return text;
      };
      {
        for (let i = 0; i < cells.length; ) {
          const cell = cells[i]!;
          const char = chars[i] ?? "";
          const nextChar = chars[i + 1] ?? "";
          if (cell.kind === "tag") {
            i += 1;
            actOnTag(cell.tag);
            continue;
          }
          if (cell.kind === "directive") {
            i += 1;
            playDirective(cell.directive);
            while (i < chars.length && cells[i]?.kind === "char" && !(cells[i] as { raw: boolean }).raw && this.isSpace(chars[i])) {
              i += 1;
            }
            continue;
          }
          if (cell.kind === "valueOpen" || cell.kind === "valueClose") {
            i += 1;
            closeMarks(activeMarks.length);
            raw = false;
            escaped = false;
            continue;
          }
          if (!escaped && !cell.value && !cell.raw && char === "\\") {
            i += 1;
            escaped = true;
            continue;
          }
          const scanning = cell.value;
          if (scanning && !escaped) {
            if (char === "`") {
              i += 1;
              raw = !raw;
              continue;
            }
            if (!raw) {
              if (char === "\\") {
                i += 1;
                escaped = true;
                continue;
              }
              const bracket =
                char === "[" && nextChar === "["
                  ? ("image" as const)
                  : char === "(" && nextChar === "("
                    ? ("audio" as const)
                    : undefined;
              if (bracket) {
                const body = valueText(i + 2);
                const close = body.indexOf(bracket === "image" ? "]]" : "))");
                if (close >= 0) {
                  playDirective(carryDirective(readDirective(bracket, body.slice(0, close))));
                  for (let read = 0; read < close + 4; i += 1) {
                    read += chars[i]!.length;
                  }
                  while (i < chars.length && this.isSpace(chars[i])) {
                    i += 1;
                  }
                  continue;
                }
                escaped = true;
                continue;
              }
              if (char === "<") {
                const tag = readTextCommandAt(valueText(i), 0);
                if (tag) {
                  for (let read = 0; read < tag.next; i += 1) {
                    read += chars[i]!.length;
                  }
                  actOnTag(compileTag(tag.content));
                  continue;
                }
              }
              const styleMarker = this.MARKERS.find(
                (marker) =>
                  marker === chars.slice(i, i + marker.length).join(""),
              );
              if (styleMarker) {
                let currentMarker = "";
                const startIndex = i;
                while (chars[i] && chars[i] === char) {
                  currentMarker += chars[i];
                  i += 1;
                }
                const exact = activeMarks.findLastIndex(
                  (activeMarker) => activeMarker === currentMarker,
                );
                const matching =
                  exact >= 0
                    ? exact
                    : activeMarks.findLastIndex(
                        (activeMarker) =>
                          activeMarker.slice(0, styleMarker.length) ===
                          currentMarker.slice(0, styleMarker.length),
                      );
                if (matching >= 0) {
                  const matchingMarker = activeMarks[matching]!;
                  closeMarks(activeMarks.length - matching);
                  i = startIndex + matchingMarker.length;
                } else {
                  openMark(currentMarker);
                }
                continue;
              }
            }
          }
          const spanRaw = cell.kind === "char" && cell.raw;
          escaped = false;

          if (hidden) {
            if (char === "\n") {
              hidden = false;
            }
            i += 1;
            continue;
          }

          const voiced = Boolean(voicedMatcher?.test(char));
          const activeWavy = effectOf("wavy");
          const activeShaky = effectOf("shaky");
          if (activeWavy) activeWavy.letters += 1;
          if (activeShaky) activeShaky.letters += 1;
          const wavy = activeWavy?.letters ?? 0;
          const shaky = activeShaky?.letters ?? 0;

          if (this.isWhitespace(char)) {
            word = "";
            spaceLength += 1;
            consecutiveLettersLength = 0;
          } else {
            word += char;
            spaceLength = 0;
            if (voiced) {
              consecutiveLettersLength += 1;
            } else {
              consecutiveLettersLength = 0;
            }
          }

          if (this.isDash(char)) {
            dashLength += 1;
          } else {
            dashLength = 0;
          }

          const isYelled =
            Boolean(yelledMatcher?.test(word)) &&
            (Boolean(yelledMatcher?.test(nextChar)) || word.length > 1);
          const tilde = char === "~";
          const isEmDashBoundary =
            i >= 3 &&
            this.isSpace(chars[i - 3]) &&
            this.isDash(chars[i - 2]) &&
            this.isDash(chars[i - 1]) &&
            this.isSpace(chars[i]);
          const isPhraseBoundary = spaceLength > 1 || isEmDashBoundary;

          if (isPhraseBoundary) {
            phrasePauseLength += 1;
            phraseUnpauseLength = 0;
          } else {
            phrasePauseLength = 0;
            phraseUnpauseLength += 1;
          }
          const yelled = isYelled ? 1 : 0;
          const centered = alignModifier === "center" ? 1 : 0;
          const italicized = levelOf("i");
          const bolded = levelOf("b");
          const underlined = levelOf("u");
          const struck = looks.some((entry) => entry.name === "s") ? 1 : 0;
          const pitch = pitchModifier;

          const charIndex = phraseUnpauseLength - 1;
          const voicedSyllable = charIndex % syllableLength === 0;
          const speed =
            speedModifier /
            (activeWavy?.level ?? 1) /
            (activeShaky?.level ?? 1);
          const isEmDashPause = isEmDashBoundary;
          const isPhrasePause = isPhraseBoundary;
          const stressPause =
            character && spaceLength === 1 && currChunk
              ? stressPauseScale(currChunk, {
                  bolded,
                  italicized,
                  underlined,
                  struck,
                  yelled,
                  tilde,
                })
              : 0;
          const duration: number =
            speed === 0
              ? 0
              : (isEmDashPause
                  ? letterPause * emDashPause
                  : isPhrasePause
                    ? letterPause * phrasePause
                    : stressPause
                      ? letterPause * stressPause
                      : letterPause) / speed;

          if (phraseUnpauseLength === 1) {
            currChunk = {
              text: char,
              duration,
              speed,
              voicedSyllable,
              voiced,
              yelled,
              raw: raw || spanRaw,
              centered,
              bolded,
              italicized,
              underlined,
              struck,
              wavy,
              shaky,
              tilde,
              pitch,
              ...(look ? { look } : {}),
            };
            const phrase = {
              target: textTarget,
              text: char,
              chunks: [currChunk],
            };
            linePhrases.push(phrase);
            allPhrases.push(phrase);
          } else {
            const currentPhrase = linePhrases.at(-1);
            if (currentPhrase) {
              currentPhrase.text ??= "";
              currentPhrase.text += char;
              const timingContinues: boolean = Boolean(
                currChunk &&
                !currChunk.duration &&
                !this.isWhitespace(char) &&
                !this.isWhitespace(currChunk.text) &&
                bolded === currChunk.bolded &&
                italicized === currChunk.italicized &&
                underlined === currChunk.underlined &&
                wavy === currChunk.wavy &&
                shaky === currChunk.shaky &&
                speed === currChunk.speed,
              );
              if (
                currChunk &&
                timingContinues &&
                (raw || spanRaw) === currChunk.raw &&
                centered === currChunk.centered &&
                tilde === currChunk.tilde &&
                sameLook(look, currChunk.look)
              ) {
                currChunk.text += char;
              } else {
                currChunk = {
                  text: char,
                  duration: timingContinues ? 0 : duration,
                  speed,
                  voicedSyllable: timingContinues ? false : voicedSyllable,
                  timingContinues: timingContinues || undefined,
                  voiced,
                  yelled,
                  raw: raw || spanRaw,
                  centered,
                  bolded,
                  italicized,
                  underlined,
                  struck,
                  wavy,
                  shaky,
                  tilde,
                  pitch,
                  ...(look ? { look } : {}),
                };
                currentPhrase.chunks ??= [];
                currentPhrase.chunks.push(currChunk);
              }
            }
          }
          i += 1;
        }
      }
      return linePhrases;
    };

    const runs: readonly DisplayRun[] = options?.shown
      ? [...options.shown, { kind: "tag", tag: SHOWN_END }, ...(content ?? [])]
      : (content ?? []);
    const lines = splitRunLines(trimRuns(runs));
    for (let l = 0; l < lines.length; l += 1) {
      const line = trimRuns(lines[l]!, { end: false });
      resetTags();
      if (this.parentheticalText(line) !== undefined) {
        alignModifier = "center";
        speedModifier = 0;
        processLine(line, textTarget);
        continue;
      }
      const linePhrases = processLine(line, textTarget);
      if (l < lines.length - 1) {
        if (line.length > 0) {
          const lastTextPhrase = linePhrases.findLast((p) => p.text);
          if (lastTextPhrase) {
            lastTextPhrase.text += "\n";
            lastTextPhrase.chunks ??= [];
            lastTextPhrase.chunks.push({ text: "\n", duration: 0, speed: 1 });
          }
        } else {
          allPhrases.push({
            target: textTarget,
            text: "\n",
            chunks: [{ text: "\n", duration: 0, speed: 1 }],
          });
        }
      }
    }

    if (showing) closeShown();
    const result = this.chunksToInstructions(allPhrases, uuids, target, options);
    if (options?.shown) result.extended = { [target]: shownEvents };
    return result;
  }

  protected chunksToInstructions(
    allPhrases: Phrase[],
    uuids: string[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    const delay = options?.delay || 0;
    const choice = options?.choice;
    const character = options?.character;
    const debug = this.context?.system.debugging;
    for (const phrase of allPhrases) {
      const target = phrase.target || "";
      const typewriter = this.typewriterFor(target, options);
      const letterPause = typewriter?.letter_pause ?? 0;
      const interjectionPause = typewriter?.punctuated_pause_scale ?? 1;
      const punctuatedMatcher = this.getMatcher(typewriter?.punctuated);
      if (phrase.chunks) {
        for (let c = phrase.chunks.length - 1; c >= 0; c -= 1) {
          const chunk = phrase.chunks[c]!;
          if (!chunk.voiced) {
            chunk.voicedSyllable = false;
          } else {
            break;
          }
        }
        if (phrase.text) {
          if (punctuatedMatcher?.test(phrase.text)) {
            const typewriterSynth = this.lookupContextValue(
              "synth",
              target,
              "typewriter",
            );
            const minSynthDuration = this.getMinSynthDuration(typewriterSynth);
            for (let c = 0; c < phrase.chunks.length; c += 1) {
              const chunk = phrase.chunks[c]!;
              if (chunk.text && !this.isWhitespace(chunk.text) && !chunk.timingContinues) {
                chunk.punctuatedSyllable = true;
                chunk.duration = Math.max(
                  minSynthDuration,
                  letterPause * interjectionPause,
                );
              }
            }
          }
        }
      }
    }

    if (character && (this._presenting || !this.context?.system?.simulating)) {
      const prosody = this.lookupContextValue("prosody", character);
      const inflection = this.lookupContextValue("inflection", character);
      stressPhrases(allPhrases, prosody, inflection, (phraseTarget) =>
        this.typewriterFor(phraseTarget, options),
      );
    }

    let time = delay;
    const result: Instructions = {
      end: 0,
    };
    if (uuids.length > 0) {
      result.uuids ??= [];
      result.uuids = uuids;
    }
    if (choice) {
      result.choices ??= [];
      result.choices.push(target);
    }
    const synthEvents: Record<
      string,
      { time?: number; speed?: number; bend?: number }[]
    > = {};
    const spans: [number, number][] = [];
    const beeps: number[] = [];
    const speaker = options?.spoken ? character : undefined;
    let voiced = false;
    for (const phrase of allPhrases) {
      const target = phrase.target || "";
      const typewriter = this.typewriterFor(target, options);
      const fadeDuration = typewriter?.fade_duration ?? 0;
      const letterPause = typewriter?.letter_pause ?? 0;
      const animationOffset = typewriter?.animation_offset ?? 0;
      if (phrase.chunks) {
        for (const c of phrase.chunks) {
          if (c.shown) {
            c.duration = 0;
            c.voiced = false;
            c.voicedSyllable = false;
            c.punctuatedSyllable = false;
          }
          if (c.text != null) {
            const event: TextInstruction = { control: "show", text: c.text };
            if (time) {
              event.after = time;
            }
            if (fadeDuration && !c.shown) {
              event.over = fadeDuration;
            }
            if (c.centered) {
              event.style ??= {};
              event.style["text-align"] = "center";
            }
            if (c.raw) {
              event.style ??= {};
              event.style["white-space"] = "pre";
            }
            if (c.look) {
              event.style = { ...event.style, ...c.look };
            }

            const animations = (
              [
                ["wavy", c.wavy ?? 0],
                ["shaky", c.shaky ?? 0],
              ] as const
            ).flatMap(([name, offset]) => {
              const animation = offset
                ? (this.context as any)?.animation?.[name]
                : undefined;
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
            if (c.wavy || c.shaky) {
              event.style ??= {};
            }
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
              if (c.duration > letterPause) {
                event.style ??= {};
                event.style["background_color"] = `hsla(0, 100%, 50%, ${
                  0.5 - letterPause / c.duration
                })`;
              }
              if (c.voicedSyllable) {
                event.style ??= {};
                event.style["background_color"] = `hsl(185, 100%, 50%)`;
              }
            }
            result.text ??= {};
            ownList(result.text, target);
            result.text[target]!.push(event);
            const spoken = c.voiced && c.speed > 0 ? letterPause / c.speed : 0;
            if (speaker && spoken > 0) {
              const last = spans.at(-1);
              if (last && Math.abs(last[1] - time) < 1e-9) {
                last[1] = time + spoken;
              } else {
                spans.push([time, time + spoken]);
              }
            }
          }
          if (c.tag === "image") {
            const event: ImageInstruction = {
              control: (c.control || "show") as ImageInstruction["control"],
              assets: c.assets,
            };
            this.placeInBeat(event, time, c.clauses?.after);
            const usingValue = c.clauses?.using;
            if (typeof usingValue === "string" && usingValue) {
              event.using = usingValue;
            } else if (fadeDuration) {
              event.over = fadeDuration;
            }
            if (c.with) {
              event.with = this.timedEntries(c.with, time);
            }
            if (c.clauses) {
              const overValue = c.clauses?.over;
              if (overValue != null) {
                event.over = overValue;
              }
              const easeValue = c.clauses?.ease;
              if (easeValue != null) {
                event.ease = easeValue;
              }
              const morphValue = c.clauses?.morph;
              if (typeof morphValue === "string" && morphValue) {
                event.morph = morphValue;
              }
              const atValue = c.clauses?.at;
              if (typeof atValue === "string" && atValue) {
                event.at = atValue;
              }
              const toValue = c.clauses?.to;
              if (typeof toValue === "string" && toValue) {
                event.to = toValue;
              }
              if (c.clauses?.loop) {
                event.loop = true;
              }
              if (c.clauses?.once) {
                event.once = true;
              }
              if (c.clauses?.mute) {
                event.mute = true;
              }
            }
            if (c.clauses?.wait) {
              c.duration += this.pictureHold(c, event.over);
            }
            result.image ??= {};
            ownList(result.image, target);
            result.image[target]!.push(event);
            (result.imageOrder ??= []).push(target);
          }
          if (c.tag === "load") {
            const names = [c.target, ...(c.assets ?? [])].filter(
              (name): name is string => Boolean(name),
            );
            for (const name of names) {
              const event: LoadInstruction = { name };
              const usingValue = c.clauses?.using;
              if (usingValue != null) {
                event.using = usingValue;
              }
              result.load ??= [];
              result.load.push(event);
            }
          }
          if (c.tag === "cutscene" && c.target) {
            const event: CutsceneInstruction = { name: c.target };
            if (c.clauses?.loop) {
              event.loop = true;
            }
            if (c.clauses?.mute) {
              event.mute = true;
            }
            const usingValue = c.clauses?.using;
            if (usingValue != null) {
              event.using = usingValue;
            }
            result.cutscene ??= [];
            result.cutscene.push(event);
          }
          if (c.tag === "layout") {
            const isNavigate = c.control === LayoutVerb.navigate;
            const screen = isNavigate ? c.target || "" : "";
            const layoutName = isNavigate
              ? c.assets?.[0] || ""
              : c.target || "";
            if (layoutName || screen) {
              const event: LayoutInstruction = {
                control: (c.control || LayoutVerb.open) as LayoutVerb,
                name: layoutName,
              };
              if (screen) {
                event.screen = screen;
              }
              this.placeInBeat(event, time, c.clauses?.after);
              if (c.with) {
                event.with = this.timedEntries(c.with, time);
              }
              const usingValue = c.clauses?.using;
              if (typeof usingValue === "string" && usingValue) {
                event.using = usingValue;
              }
              if (c.clauses) {
                const overValue = c.clauses?.over;
                if (overValue != null) {
                  event.over = overValue;
                }
                const easeValue = c.clauses?.ease;
                if (easeValue != null) {
                  event.ease = easeValue;
                }
                const waitValue = c.clauses?.wait;
                if (waitValue) {
                  event.wait = true;
                }
              }
              const key = layoutName || screen;
              result.layout ??= {};
              ownList(result.layout, key);
              result.layout[key]!.push(event);
            }
          }
          if (c.tag === "audio") {
            const event: AudioInstruction = {
              control: (c.control || "play") as AudioInstruction["control"],
              assets: c.assets,
            };
            if (target === "voice" && VOICING_CONTROLS.has(event.control) && c.assets?.length) {
              voiced = true;
            }
            if (time) {
              event.after = time;
            }
            if (c.clauses) {
              const afterValue = c.clauses?.after;
              if (afterValue) {
                event.after = (event.after ?? 0) + afterValue;
              }
              const overValue = c.clauses?.over;
              if (overValue) {
                event.over = overValue;
              }
              const unmuteValue = c.clauses?.unmute;
              if (unmuteValue) {
                event.to = 1;
              }
              const toValue = c.clauses?.to;
              if (typeof toValue === "number") {
                event.to = toValue;
              }
              const muteValue = c.clauses?.mute;
              if (muteValue) {
                event.to = 0;
              }
              const loopValue = c.clauses?.loop;
              if (loopValue) {
                event.loop = true;
              }
              const onceValue = c.clauses?.once;
              if (onceValue) {
                event.loop = false;
              }
              const nowValue = c.clauses?.now;
              if (nowValue) {
                event.now = nowValue;
              }
            }
            result.audio ??= {};
            ownList(result.audio, target);
            result.audio[target]!.push(event);
          }
          if (c.duration) {
            if (c.punctuatedSyllable) {
              const synthName = this.lookupContextValueName(
                "synth",
                "typewriter",
              );
              ownList(synthEvents, synthName);
              synthEvents[synthName]!.push({
                time,
                speed: c.speed ?? 1,
                bend: c.pitch ?? 0,
              });
            } else if (c.voicedSyllable) {
              const synthName = character
                ? this.lookupContextValueName("synth", character, "character")
                : this.lookupContextValueName(
                    "synth",
                    target || "",
                    "typewriter",
                  );
              ownList(synthEvents, synthName);
              synthEvents[synthName]!.push({
                time,
                speed: c.speed ?? 1,
                bend: c.pitch ?? 0,
              });
              if (speaker) {
                beeps.push(time);
              }
            }
          }

          time += c.duration;
        }
      }
    }

    for (const [synthName, tones] of Object.entries(synthEvents)) {
      result.audio ??= {};
      result.audio["typewriter"] ??= [];
      result.audio["typewriter"]!.push({
        control: "play",
        assets: [
          synthName +
            "~" +
            tones
              .map((tone) => `t${tone.time}s${tone.speed}b${tone.bend}`)
              .join("~"),
        ],
      });
    }

    if (speaker && (spans.length > 0 || voiced)) {
      result.speech = { character: speaker, spans, ...(beeps.length > 0 ? { beeps } : {}), ...(voiced ? { voiced } : {}) };
    }

    result.end = time;

    if (!result.imageOrder?.some((target) => getContextEntry(this.context, "character", target))) {
      delete result.imageOrder;
    }

    return result;
  }
}
