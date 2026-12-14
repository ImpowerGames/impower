import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/utils/getCharacterIdentifier";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SPAN_CLOSE,
  isStyleCode,
  readSpanOpen,
  readTagCode,
  scanned,
  stripStyleCodes,
  stripTagCodes,
  trimStyled,
} from "@impower/sparkdown/src/display/displayStyle";
import {
  EFFECT_TAGS,
  LOOK_TAGS,
  readStoryTag,
  readTextCommandAt,
  storyTagLevel,
} from "@impower/sparkdown/src/display/storyTags";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";
import { FLAG_TAGS, VALUE_TAGS, mergeStyles } from "../../ui/utils/parseRichText";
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
import { getNumberValue } from "../../../core/utils/getNumberValue";
import { getTimeValue } from "../../../core/utils/getTimeValue";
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
import {
  directiveKind,
  directiveOwners,
  parseDirectiveClauses,
  readDirective,
  type DirectiveClause,
  type DirectiveKind,
} from "@impower/sparkdown/src/compiler/utils/readDirective";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { ownList } from "../../../core/utils/ownEntry";
import { cueVariant, readCue } from "@impower/sparkdown/src/compiler/utils/readCue";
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
  routing?: { target: string; character?: string; group?: string };
}

export interface Cue {
  name: string;
  directives?: string;
  parenthetical: string;
  variant?: string;
  character?: string;
}

export interface ShownBox {
  target: string;
  cue?: Cue;
  text: TextInstruction[];
}

export interface InterpreterMessageMap extends Record<string, any> {}

const VOICING_CONTROLS: ReadonlySet<string> = new Set(["play", "start", "queue"]);

const lookStyle = (name: string, argument = ""): Record<string, string> =>
  name === "alpha"
    ? { filter: `opacity(${VALUE_TAGS["alpha"]!(argument)["opacity"]})` }
    : name === "sub" || name === "sup"
      ? { "vertical-align": name === "sub" ? "sub" : "super" }
      : (VALUE_TAGS[name]?.(argument) ?? FLAG_TAGS[name] ?? {});

const SCANNED_MARKS: readonly string[] = ["^", "*", "_", "~~", "::"];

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

  ASSET_LINE_REGEX = /^[ \t]*(?:(?:\[\[.*?\]\]|\(\(.*?\)\))[ \t]*)+$/;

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

  protected resolveCue(characterDeclaration: string): Cue {
    const cue = readCue(characterDeclaration);
    const characterNameMatch = cue.name.text;

    const characterMap = this.context?.["character"] as any;
    const ownCharacter = (key: string) =>
      characterMap && Object.hasOwn(characterMap, key)
        ? characterMap[key]
        : undefined;
    const spellings = cueNameSpellings(characterNameMatch);
    const character = cueCharacter(
      this.context,
      this._characterNames,
      characterDeclaration,
    );
    const characterObj = character ? ownCharacter(character) : undefined;
    const namedByAlias =
      characterObj &&
      !spellings.some(
        (spelling) =>
          spelling === characterObj.$name || spelling === characterObj.name,
      );
    const characterName =
      !cue.speaker &&
      !namedByAlias &&
      typeof characterObj?.name === "string" &&
      characterObj.name &&
      !spellings.includes(characterObj.name)
        ? scanned(characterObj.name)
        : characterNameMatch;
    const variant = cue.variant ? cueVariant(cue.variant.text) : undefined;
    return {
      name: characterName,
      ...(cue.directives
        ? {
            directives: characterDeclaration.slice(
              cue.directives.from,
              cue.name.from,
            ),
          }
        : {}),
      parenthetical: cue.parenthetical?.text ?? "",
      ...(variant ? { variant } : {}),
      character: characterObj?.$name,
    };
  }

  protected liftParenthetical(
    content: string,
  ): { parenthetical: string; rest: string } | null {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (!stripStyleCodes(line).trim() || this.ASSET_LINE_REGEX.test(line)) {
        continue;
      }
      const match = stripTagCodes(line).match(this.PARENTHETICAL_REGEX);
      if (!match) {
        return null;
      }
      lines.splice(i, 1);
      return { parenthetical: match[4] || "", rest: lines.join("\n") };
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

  protected appendBeat(
    target: string,
    characterDeclaration: string | undefined,
    content: string,
    choices: string[],
    pause = false,
    extend?: { spaces: string },
    source?: ScriptLocation,
    onward = false,
    ownsDirectives = true,
  ): void {
    this._state.buffer ??= [];
    const defaultTarget = this._targetPrefixMap?.[""] || "";
    const box = this._state.box;
    const ownCue = characterDeclaration
      ? this.resolveCue(characterDeclaration)
      : undefined;
    const speaks = Boolean(ownCue?.name || ownCue?.character);
    const directives = (ownsDirectives && ownCue?.directives) || "";
    let boxContent = content;
    let boxCue = box?.cue;
    let lifted: { parenthetical: string; rest: string } | null = null;
    if (box?.cue) {
      lifted = this.liftParenthetical(content);
      if (lifted) boxContent = lifted.rest;
      boxCue = {
        name: speaks ? ownCue!.name : box.cue.name,
        variant: speaks ? ownCue!.variant : box.cue.variant,
        character: speaks ? ownCue!.character : box.cue.character,
        parenthetical:
          ownCue?.parenthetical || lifted?.parenthetical || box.cue.parenthetical,
      };
    }
    const boxTarget = box?.target ?? "";
    const typedBy = box?.cue ? boxCue : ownCue;
    const boxInstructions =
      box && (boxContent || pause || lifted)
        ? this.parse(boxContent, boxTarget, {
            character: typedBy?.character,
            variant: typedBy?.variant,
            spoken: true,
          })
        : undefined;
    const carries = Boolean(
      box &&
        (boxInstructions?.text ||
          pause ||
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
      if (directives || cue.name) {
        characterNameInstructions = this.parse(
          directives + cue.name,
          "character_name",
          options,
        );
      }
      if (cue.parenthetical) {
        characterParentheticalInstructions = this.parse(
          cue.parenthetical,
          "character_parenthetical",
          options,
        );
      }
    }
    if (content || pause) {
      const contentInstructions =
        boxInstructions ??
        this.parse(content, textTarget, { ...options, spoken: true });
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
        const text = (contentInstructions.text ??= {});
        ownList(text, textTarget).unshift(...box.text);
        const extended: Record<string, number> = {
          [textTarget]: box.text.length,
        };
        if (cue?.name && cue.name === box.cue?.name) {
          extended["character_name"] =
            characterNameInstructions?.text?.["character_name"]?.length ?? 0;
        }
        if (
          cue?.parenthetical &&
          cue.parenthetical === box.cue?.parenthetical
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
        const shown = (contentInstructions.text?.[textTarget] ?? []).map(
          (event) => {
            const copy = { ...event };
            delete copy.after;
            delete copy.over;
            return copy;
          },
        );
        for (const space of extend.spaces) {
          shown.push({ control: "show", text: space });
        }
        this._state.box = { target: textTarget, text: shown };
        if (cue) this._state.box.cue = cue;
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
    choices: string[],
    content: string,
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
    choices: string[],
    content: string,
    source?: ScriptLocation,
  ): void {
    const read = (table: Value | undefined, key: string): unknown =>
      table !== null && typeof table === "object" && !Array.isArray(table)
        ? (table as ValueMap)[key]
        : undefined;
    if (tables.some((table) => typeof read(table, "load") === "string")) {
      const tableText = (table: Value) => {
        const text = read(table, "text");
        return typeof text === "string" ? text : "";
      };
      this._state.buffer ??= [];
      let before: Value[] = [];
      let load: string | null = null;
      const flush = () => {
        const text = before.map(tableText).join("");
        if (load === null) {
          if (before.length > 0) this.queueBeat(before, [], text, source);
        } else {
          const loadInstructions: LoadInstruction[] = stripStyleCodes(`${load}${text}`)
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
        this.appendBeat("", undefined, "", choices, false, undefined, source);
      }
      return;
    }
    const pause = tables.some((table) => read(table, "pause") === true);
    const onward = tables.some((table) => read(table, "onward") === true);
    if (read(tables[0], "continues") !== true) {
      delete this._state.box;
    }
    const showsText = (table: Value): boolean => {
      const text = read(table, "text");
      return typeof text === "string" && /\S/.test(this.plainText(text));
    };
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
    let routing: { target: string; character?: string } = { target: "" };
    if (inherits) {
      routing = { target: remembered!.target };
      if (remembered!.character) routing.character = remembered!.character;
    } else if (routed) {
      const characterRaw = read(routed, "character");
      routing = { target: read(routed, "target") as string };
      if (typeof characterRaw === "string" && characterRaw) {
        routing.character = characterRaw;
      }
    }
    if (tables.length > 0) {
      this._state.routing = group == null ? routing : { ...routing, group };
    }
    const ownsDirectives =
      read(routed, "inherit") !== true && read(routed, "repeats") !== true;
    const extending = tables.findLast((table) => read(table, "extend") === true);
    const extendText = read(extending, "text");
    this.appendBeat(
      routing.target,
      routing.character,
      content,
      choices,
      pause,
      extending
        ? {
            spaces:
              typeof extendText === "string"
                ? (/[ \t]*$/.exec(extendText)?.[0] ?? "")
                : "",
          }
        : undefined,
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

  protected createImageChunk(imageTagContent: string): Chunk {
    const defaultLayer =
      this.context?.config?.interpreter?.fallbacks?.layer;
    const imageChunk = this.createAssetChunk(
      imageTagContent,
      "image",
      "show",
      defaultLayer,
    );
    if (imageChunk.control !== "hide" && imageChunk.assets?.length) {
      this._game.module?.assets?.notice("image", imageChunk.assets);
    }
    return imageChunk;
  }

  protected createLayoutChunk(layoutTagContent: string): Chunk {
    const verb = layoutTagContent.replaceAll("\t", " ").trim().split(" ")[0];
    const layoutChunk =
      verb === LayoutVerb.navigate
        ? this.createNavigateChunk(layoutTagContent)
        : this.createAssetChunk(
            layoutTagContent,
            "layout",
            LayoutVerb.open,
            "",
          );
    this.applyScreenWaitDuration(layoutChunk);
    return layoutChunk;
  }

  protected createNavigateChunk(navigateTagContent: string): Chunk {
    const reading = readDirective("image", navigateTagContent, "layout");
    return {
      tag: "layout",
      control: LayoutVerb.navigate,
      target: reading.target?.text ?? "",
      assets: reading.destination ? [reading.destination.text] : [],
      ...this.assetClauses("layout", reading.clauses),
      duration: 0,
      speed: 1,
    };
  }

  protected createLoadChunk(loadTagContent: string): Chunk {
    return this.createAssetChunk(loadTagContent, "load", "load", "");
  }

  protected createCutsceneChunk(cutsceneTagContent: string): Chunk {
    const cutsceneChunk = this.createAssetChunk(
      cutsceneTagContent,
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

  protected createAudioChunk(audioTagContent: string): Chunk {
    const defaultChannel =
      this.context?.config?.interpreter?.fallbacks?.channel;
    const audioChunk = this.createAssetChunk(
      audioTagContent,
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
    assetTagContent: string,
    tag: string,
    defaultControl: string,
    defaultTarget: string | undefined,
  ): Chunk {
    const kind = tag as DirectiveKind;
    const reading = readDirective(kind === "audio" ? "audio" : "image", assetTagContent, kind);
    const { clauses, ...owned } = this.assetClauses(kind, reading.clauses);
    const framing = kind === "image" ? reading.clauses.findLast((clause) => clause.word.text === "to") : undefined;
    if (framing) {
      clauses["to"] = framing.value?.text;
    }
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

  protected assetClauses(
    kind: DirectiveKind,
    parsed: readonly DirectiveClause<{ text: string }>[],
  ): { clauses: Record<string, unknown>; with?: WithInstruction[] } {
    const owners = directiveOwners(kind, parsed);
    const entries = owners.withs.flatMap((entry): WithInstruction[] =>
      entry.name
        ? [{ name: entry.name.text, ...this.assetClauseValues(entry.clauses) }]
        : [],
    );
    return {
      clauses: this.assetClauseValues(owners.line),
      ...(entries.length > 0 ? { with: entries } : {}),
    };
  }

  protected parseAssetClauses(args: string[]): Record<string, unknown> {
    return this.assetClauseValues(parseDirectiveClauses(args.map((text) => ({ text }))));
  }

  protected assetClauseValues(parsed: readonly DirectiveClause<{ text: string }>[]): Record<string, unknown> {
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

  plainText(content: string): string {
    const target = "plain";
    const instructions = this.parse(content, target, { choice: true });
    return (instructions.text?.[target] ?? [])
      .map((event) => event.text ?? "")
      .join("");
  }

  parse(
    content: string,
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

    const activeMarks: string[] = [];
    const spanMarks: string[] = [];
    let scanDepth = 0;
    let spanRaw = false;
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

    const processLine = (textLine: string, textTarget: string) => {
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

      const actOnTag = (content: string) => {
        const tag = readStoryTag(content);
        if (!tag.known) return;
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
            level: storyTagLevel(tag)?.level ?? 1,
            letters: 0,
          });
        } else if (tag.name === "speed") {
          speedModifier = getNumberValue(tag.argument, 1);
        } else if (tag.name === "pitch" || tag.name === "p") {
          pitchModifier = getNumberValue(tag.argument, 0);
        } else if (tag.name === "wait" || tag.name === "w") {
          const waitChunk: Chunk = {
            duration: getNumberValue(tag.argument, 0),
            speed: 1,
          };
          if (!tag.argument) {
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
          const level = storyTagLevel(tag)?.level;
          looks.push({
            name: tag.name,
            style: lookStyle(tag.name, level === undefined ? tag.argument : ""),
            ...(level !== undefined ? { level } : {}),
          });
          look = lookOf();
        }
      };

      const openMark = (mark: string) => {
        const tags = markTags(mark);
        if (!tags) return;
        activeMarks.push(mark);
        actOnTag(tags.open);
      };

      const closeMarks = (count: number) => {
        for (let n = 0; n < count; n += 1) {
          const mark = activeMarks.pop();
          const tags = mark ? markTags(mark) : undefined;
          if (tags) actOnTag(tags.close);
        }
      };

      const chars = textLine.match(this.CHAR_REGEX);
      if (chars) {
        for (let i = 0; i < chars.length; ) {
          const char = chars[i] ?? "";
          const nextChar = chars[i + 1] ?? "";
          const tagCode = readTagCode(chars, i);
          if (tagCode) {
            i = tagCode.next;
            actOnTag(tagCode.content);
            continue;
          }
          if (isStyleCode(char)) {
            const opened = readSpanOpen(chars, i);
            i = opened ? opened.next : i + 1;
            if (char === SCAN_OPEN || char === SCAN_CLOSE) {
              scanDepth = Math.max(0, scanDepth + (char === SCAN_OPEN ? 1 : -1));
              closeMarks(activeMarks.length);
              raw = false;
              escaped = false;
            } else if (opened) {
              spanMarks.push(opened.mark);
            } else if (char === SPAN_CLOSE) {
              spanMarks.pop();
            }
            spanRaw = spanMarks.some((m) => m.startsWith("`"));
            continue;
          }
          const scanning = scanDepth > 0;
          if (!escaped) {
            if (scanning && char === "`") {
              i += 1;
              raw = !raw;
              continue;
            }
            if (!raw && !spanRaw) {
              if (char === "\\") {
                i += 1;
                escaped = true;
                continue;
              }
              if (char === "[" && nextChar === "[") {
                let imageTagContent = "";
                let closed = false;
                const startIndex = i;
                i += 2;
                while (i < chars.length) {
                  if (chars[i] === "]" && chars[i + 1] === "]") {
                    closed = true;
                    const kind = directiveKind("image", imageTagContent);
                    const directiveChunk =
                      kind === "load"
                        ? this.createLoadChunk(imageTagContent)
                        : kind === "layout"
                          ? this.createLayoutChunk(imageTagContent)
                          : kind === "cutscene"
                            ? this.createCutsceneChunk(imageTagContent)
                            : this.createImageChunk(imageTagContent);
                    const phrase = {
                      target: directiveChunk.target,
                      chunks: [directiveChunk],
                    };
                    linePhrases.push(phrase);
                    allPhrases.push(phrase);
                    startNewPhrase();
                    i += 2;
                    while (i < chars.length) {
                      if (!this.isSpace(chars[i])) {
                        break;
                      }
                      i += 1;
                    }
                    break;
                  }
                  imageTagContent += chars[i];
                  i += 1;
                }
                if (!closed) {
                  i = startIndex;
                  escaped = true;
                }
                continue;
              }
              if (char === "(" && nextChar === "(") {
                let audioTagContent = "";
                let closed = false;
                const startIndex = i;
                i += 2;
                while (i < chars.length) {
                  if (chars[i] === ")" && chars[i + 1] === ")") {
                    closed = true;
                    const audioChunk = this.createAudioChunk(audioTagContent);
                    const phrase = {
                      target: audioChunk.target,
                      chunks: [audioChunk],
                    };
                    linePhrases.push(phrase);
                    allPhrases.push(phrase);
                    startNewPhrase();
                    i += 2;
                    while (i < chars.length) {
                      if (!this.isSpace(chars[i])) {
                        break;
                      }
                      i += 1;
                    }
                    break;
                  }
                  audioTagContent += chars[i];
                  i += 1;
                }
                if (!closed) {
                  i = startIndex;
                  escaped = true;
                }
                continue;
              }
              if (scanning && char === "<") {
                let valueEnd = i;
                while (
                  valueEnd < chars.length &&
                  chars[valueEnd] !== SCAN_OPEN &&
                  chars[valueEnd] !== SCAN_CLOSE
                ) {
                  valueEnd += 1;
                }
                const tag = readTextCommandAt(
                  chars.slice(i, valueEnd).join(""),
                  0,
                );
                if (tag) {
                  for (let read = 0; read < tag.next; i += 1) {
                    read += chars[i]!.length;
                  }
                  actOnTag(tag.content);
                  continue;
                }
              }
              const styleMarker = scanning
                ? this.MARKERS.find(
                    (marker) =>
                      marker === chars.slice(i, i + marker.length).join(""),
                  )
                : undefined;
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

    const lines = trimStyled(content ?? "").split("\n");
    for (let l = 0; l < lines.length; l += 1) {
      const line = trimStyled(lines[l]!, { end: false });
      resetTags();
      if (stripTagCodes(line).match(this.PARENTHETICAL_REGEX)) {
        alignModifier = "center";
        speedModifier = 0;
        processLine(line, textTarget);
        continue;
      }
      const linePhrases = processLine(line, textTarget);
      if (l < lines.length - 1) {
        if (line) {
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

    return this.chunksToInstructions(allPhrases, uuids, target, options);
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
          if (c.text != null) {
            const event: TextInstruction = { control: "show", text: c.text };
            if (time) {
              event.after = time;
            }
            if (fadeDuration) {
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
