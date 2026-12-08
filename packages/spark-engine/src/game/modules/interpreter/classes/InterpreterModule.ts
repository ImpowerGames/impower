import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/utils/getCharacterIdentifier";
import type { Value, ValueMap } from "@impower/sparkdown/src/vm";
import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SCANNED_MARKS,
  SPAN_CLOSE,
  SPAN_END,
  isStyleCode,
  readSpanOpen,
  readTagCode,
  scanned,
  spanStyle,
  stripStyleCodes,
  stripTagCodes,
  writtenText,
  trimStyled,
  trimStyledBounds,
} from "@impower/sparkdown/src/display/displayStyle";
import {
  LOOK_TAGS,
  readStoryTag,
  readTextCommandAt,
} from "@impower/sparkdown/src/display/storyTags";
import { FLAG_TAGS, VALUE_TAGS } from "../../ui/utils/parseRichText";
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
import { pictureLineEnd, screenLineEnd, withTiming, type AnimationContext } from "../../ui/utils/lineAnimations";
import type { InterpreterBuiltins } from "../types/InterpreterBuiltins";
import type { Chunk } from "../types/Chunk";
import type {
  ContentMark,
  InstructionOptions,
} from "../types/InstructionOptions";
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
} from "@impower/sparkdown/src/compiler/utils/cueCharacter";

export interface InterpreterConfig {}

export interface InterpreterState {
  buffer?: Instructions[];
  box?: ShownBox;
  routing?: { target: string; character?: string; group?: string };
}

interface JoinedDirectives {
  at: number;
  directives: string;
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

const imageOrderOf = (instructions: Instructions): string[] =>
  instructions.imageOrder ??
  Object.entries(instructions.image ?? {}).flatMap(([target, events]) =>
    events.map(() => target),
  );

const leadingCueDirectives = (
  declaration: string,
  cue = readCue(declaration),
): string =>
  cue.directives ? declaration.slice(cue.directives.from, cue.name.from) : "";

const directiveCloserAt = (
  chars: readonly string[],
  from: number,
  closer: string,
  withinValue: boolean,
): number => {
  let nestedValues = 0;
  for (let at = from; at < chars.length; at += 1) {
    const char = chars[at];
    if (char === SCAN_CLOSE) {
      if (withinValue && nestedValues === 0) return -1;
      nestedValues -= 1;
    } else if (char === SCAN_OPEN) {
      nestedValues += 1;
    } else if (char === closer && chars[at + 1] === closer) {
      return at;
    }
  }
  return -1;
};

const lookStyle = (name: string, argument = ""): Record<string, string> =>
  name === "align"
    ? { text_align: argument }
    : name === "alpha"
      ? { filter: `opacity(${VALUE_TAGS["alpha"]!(argument)["opacity"]})` }
      : name === "sub" || name === "sup"
        ? { "vertical-align": name === "sub" ? "sub" : "super" }
        : (VALUE_TAGS[name]?.(argument) ?? FLAG_TAGS[name] ?? {});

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
      a.imageOrder = prefix
        ? [...imageOrderOf(b), ...imageOrderOf(a)]
        : [...imageOrderOf(a), ...imageOrderOf(b)];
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

  protected mergeAtOffset(
    a: Instructions,
    b: Instructions,
    at: number,
    placements: ReadonlyMap<object, number>,
  ): void {
    const written = (event: object | undefined) =>
      event !== undefined && (placements.get(event) ?? -1) >= at;
    let imageOrder: string[] | undefined = undefined;
    if (a.imageOrder || b.imageOrder) {
      const earlier = imageOrderOf(a);
      const counts = new Map<string, number>();
      let index = earlier.length;
      for (let i = 0; i < earlier.length; i += 1) {
        const target = earlier[i]!;
        const count = counts.get(target) ?? 0;
        counts.set(target, count + 1);
        if (written(a.image?.[target]?.[count])) {
          index = i;
          break;
        }
      }
      imageOrder = [
        ...earlier.slice(0, index),
        ...imageOrderOf(b),
        ...earlier.slice(index),
      ];
    }
    const {
      image,
      audio,
      layout,
      load,
      cutscene,
      imageOrder: _order,
      ...rest
    } = b;
    this.merge(a, rest);
    const insert = (list: object[], events: readonly object[]) => {
      const later = list.findIndex((event) => written(event));
      list.splice(later < 0 ? list.length : later, 0, ...events);
    };
    for (const [field, lists] of [
      ["image", image],
      ["audio", audio],
      ["layout", layout],
    ] as const) {
      for (const [key, events] of Object.entries(lists ?? {})) {
        const table = (a[field] ??= {}) as Record<string, object[]>;
        if (Object.hasOwn(table, key)) {
          insert(table[key]!, events);
          continue;
        }
        const entries = Object.entries(table);
        const later = entries.findIndex(([, list]) => list.some(written));
        entries.splice(later < 0 ? entries.length : later, 0, [key, [...events]]);
        Object.assign(a, { [field]: Object.fromEntries(entries) });
      }
    }
    if (load) insert((a.load ??= []), load);
    if (cutscene) insert((a.cutscene ??= []), cutscene);
    if (imageOrder) {
      a.imageOrder = imageOrder;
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
    const writtenName = writtenText(characterNameMatch);
    const character = cueCharacter(
      this.context,
      this._characterNames,
      characterDeclaration,
    );
    const characterObj = character ? ownCharacter(character) : undefined;
    const namedByAlias =
      characterObj &&
      writtenName !== characterObj.$name &&
      writtenName !== characterObj.name;
    const characterName =
      !cue.speaker &&
      !namedByAlias &&
      typeof characterObj?.name === "string" &&
      characterObj.name
        ? scanned(characterObj.name)
        : characterNameMatch;
    const variant = cue.variant ? cueVariant(cue.variant.text) : undefined;
    const directives = leadingCueDirectives(characterDeclaration, cue);
    return {
      name: characterName,
      ...(directives ? { directives } : {}),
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
    directives = "",
    joins: readonly JoinedDirectives[] = [],
  ): void {
    this._state.buffer ??= [];
    const defaultTarget = this._targetPrefixMap?.[""] || "";
    const box = this._state.box;
    const ownCue = characterDeclaration
      ? this.resolveCue(characterDeclaration)
      : undefined;
    const speaks = Boolean(ownCue?.name || ownCue?.character);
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
    const lifts = content.length - boxContent.length;
    const marks: ContentMark[] = joins.map((join) => ({
      at: Math.max(0, join.at - lifts),
    }));
    const placements =
      joins.length > 0 ? new Map<object, number>() : undefined;
    const boxTarget = box?.target ?? "";
    const typedBy = box?.cue ? boxCue : ownCue;
    const boxInstructions =
      box && (boxContent || pause || lifted)
        ? this.parse(boxContent, boxTarget, {
            character: typedBy?.character,
            variant: typedBy?.variant,
            spoken: true,
            marks,
            placements,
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
    const directedBy = cue ?? ownCue;
    const directiveOptions: InstructionOptions = {
      character: directedBy?.character,
      variant: directedBy?.variant,
    };
    if (cue) {
      options.character = cue.character;
      options.variant = cue.variant;
    }
    if (content || pause || directives) {
      const contentInstructions =
        boxInstructions ??
        this.parse(content, textTarget, {
          ...options,
          spoken: true,
          marks,
          placements,
        });
      const joinedInstructions = joins.map((join, index) =>
        this.parse(join.directives, textTarget, {
          ...directiveOptions,
          delay: marks[index]?.time ?? 0,
          placements: new Map(),
        }),
      );
      if (pause && !contentInstructions.text) {
        contentInstructions.text = { [textTarget]: [] };
      }
      if (pause) {
        contentInstructions.waits = true;
      }
      if (onward && contentInstructions.text) {
        contentInstructions.onward = true;
      }
      const spoken = Boolean(contentInstructions.text || (carries && box));
      const cueText = spoken ? directives + (cue?.name ?? "") : directives;
      const characterNameInstructions = cueText
        ? this.parse(cueText, "character_name", directiveOptions)
        : undefined;
      const characterParentheticalInstructions =
        spoken && cue?.parenthetical
          ? this.parse(cue.parenthetical, "character_parenthetical", options)
          : undefined;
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
      if (characterParentheticalInstructions) {
        this.merge(contentInstructions, characterParentheticalInstructions, true);
      }
      if (characterNameInstructions) {
        this.merge(contentInstructions, characterNameInstructions, true);
      }
      joinedInstructions.forEach((joined, index) => {
        this.mergeAtOffset(
          contentInstructions,
          joined,
          marks[index]!.at,
          placements!,
        );
      });
      if (joins.length > 0) {
        this.dropUncastImageOrder(contentInstructions);
      }
      const voicedBy =
        contentInstructions.speech?.character ?? options.character;
      if (
        voicedBy &&
        !contentInstructions.speech?.voiced &&
        contentInstructions.audio?.["voice"]?.some(
          (event) =>
            VOICING_CONTROLS.has(event.control) &&
            Boolean(event.assets?.length),
        )
      ) {
        contentInstructions.speech = {
          ...(contentInstructions.speech ?? { character: voicedBy, spans: [] }),
          voiced: true,
        };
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
          if (before.length > 0) this.queue(before, [], text, source);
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
    const routed = tables.find((table) => {
      const target = read(table, "target");
      return typeof target === "string" && target;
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
      inheritGroup != null && remembered?.group === inheritGroup;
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
    const leadingDirectives = (table: Value): string => {
      const target = read(table, "target");
      const declaration = read(table, "character");
      return typeof target === "string" &&
        target &&
        typeof declaration === "string" &&
        declaration &&
        read(table, "inherit") !== true &&
        read(table, "repeats") !== true
        ? leadingCueDirectives(declaration)
        : "";
    };
    let directives = "";
    let joinedText = "";
    const joins: JoinedDirectives[] = [];
    tables.forEach((table) => {
      const own = leadingDirectives(table);
      if (own && joinedText.length === 0) {
        directives += own;
      } else if (own) {
        joins.push({ at: joinedText.length, directives: own });
      }
      const text = read(table, "text");
      if (typeof text === "string") joinedText += text;
    });
    if (!content.startsWith(joinedText)) {
      directives += joins.map((join) => join.directives).join("");
      joins.length = 0;
    }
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
      directives,
      joins,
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
    return screenLineEnd(this.context as unknown as AnimationContext, chunk.control ?? "", clauses);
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
    const marks = options?.marks ?? [];
    let nextMark = 0;
    let pendingMarks: ContentMark[] = [];
    const markedChunks = new Map<Chunk, ContentMark[]>();
    const chunkOffsets = new Map<Chunk, number>();
    const claimMarks = (chunk: Chunk) => {
      if (pendingMarks.length > 0) {
        markedChunks.set(chunk, [
          ...(markedChunks.get(chunk) ?? []),
          ...pendingMarks,
        ]);
        pendingMarks = [];
      }
    };

    const activeMarks: [string][] = [];
    const spanMarks: [string][] = [];
    let scanDepth = 0;
    let spanRaw = false;
    const lastMark = (test: (mark: string) => boolean) =>
      activeMarks.findLast(([m]) => test(m)) ??
      spanMarks.findLast(([m]) => test(m));
    let alignModifier = "";
    let speedModifier = 1;
    let pitchModifier: number | undefined = undefined;
    const looks: { name: string; style: Record<string, string> }[] = [];
    let look: Record<string, string> | undefined = undefined;
    const wavyIndexMap = new Map<[string], number>();
    const shakyIndexMap = new Map<[string], number>();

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

    const processLine = (
      textLine: string,
      textTarget: string,
      lineOffset: number,
    ) => {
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
      const stressPause = typewriter?.stressed_pause_scale ?? 1;
      const syllableLength = Math.max(
        typewriter?.min_syllable_length || 0,
        Math.round(minSynthDuration / letterPause),
      );
      const voicedMatcher = this.getMatcher(typewriter?.voiced);
      const yelledMatcher = this.getMatcher(typewriter?.yelled);

      activeMarks.length = 0;
      consecutiveLettersLength = 0;
      word = "";
      dashLength = 0;
      spaceLength = 0;
      phrasePauseLength = 0;
      phraseUnpauseLength = 0;
      currChunk = undefined;
      escaped = false;
      hidden = false;

      const lookOf = () =>
        looks.length
          ? Object.assign({}, ...looks.map((entry) => entry.style))
          : undefined;

      const actOnTag = (content: string) => {
        const tag = readStoryTag(content);
        if (!tag.known) return;
        if (tag.closes) {
          const index = looks.findLastIndex((entry) => entry.name === tag.name);
          if (index >= 0) {
            looks.splice(index, 1);
            look = lookOf();
          }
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
          claimMarks(waitChunk);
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
          looks.push({ name: tag.name, style: lookStyle(tag.name, tag.argument) });
          look = lookOf();
        }
      };

      const chars = textLine.match(this.CHAR_REGEX);
      if (chars) {
        const charOffsets: number[] = [];
        if (marks.length > 0) {
          let offset = lineOffset;
          for (const each of chars) {
            charOffsets.push(offset);
            offset += each.length;
          }
        }
        for (let i = 0; i < chars.length; ) {
          while (
            nextMark < marks.length &&
            charOffsets[i]! >= marks[nextMark]!.at
          ) {
            pendingMarks.push(marks[nextMark]!);
            nextMark += 1;
          }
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
              activeMarks.length = 0;
              raw = false;
              escaped = false;
            } else if (opened) {
              spanMarks.push([opened.mark]);
            } else if (char === SPAN_CLOSE || char === SPAN_END) {
              spanMarks.pop();
            }
            spanRaw = spanMarks.some(([m]) => m.startsWith("`"));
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
              if (
                (char === "[" && nextChar === "[") ||
                (char === "(" && nextChar === "(")
              ) {
                const image = char === "[";
                const closerAt = directiveCloserAt(
                  chars,
                  i + 2,
                  image ? "]" : ")",
                  scanning,
                );
                if (closerAt < 0) {
                  escaped = true;
                  continue;
                }
                const tagContent = chars.slice(i + 2, closerAt).join("");
                const kind = image
                  ? directiveKind("image", tagContent)
                  : "audio";
                const directiveChunk =
                  kind === "load"
                    ? this.createLoadChunk(tagContent)
                    : kind === "layout"
                      ? this.createLayoutChunk(tagContent)
                      : kind === "cutscene"
                        ? this.createCutsceneChunk(tagContent)
                        : kind === "audio"
                          ? this.createAudioChunk(tagContent)
                          : this.createImageChunk(tagContent);
                if (marks.length > 0) {
                  chunkOffsets.set(directiveChunk, charOffsets[i]!);
                  claimMarks(directiveChunk);
                }
                const phrase = {
                  target: directiveChunk.target,
                  chunks: [directiveChunk],
                };
                linePhrases.push(phrase);
                allPhrases.push(phrase);
                startNewPhrase();
                i = closerAt + 2;
                while (i < chars.length && this.isSpace(chars[i])) {
                  i += 1;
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
                const lastMatchingMark =
                  activeMarks.findLast(
                    ([activeMarker]) => activeMarker === currentMarker,
                  ) ||
                  activeMarks.findLast(
                    ([activeMarker]) =>
                      activeMarker.slice(0, styleMarker.length) ===
                      currentMarker.slice(0, styleMarker.length),
                  );
                if (lastMatchingMark) {
                  while (activeMarks.at(-1) !== lastMatchingMark) {
                    activeMarks.pop();
                  }
                  activeMarks.pop();
                  const [lastMatchingMarker] = lastMatchingMark;
                  i = startIndex + lastMatchingMarker.length;
                } else {
                  activeMarks.push([currentMarker]);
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

          const style = spanStyle(
            [...activeMarks, ...spanMarks].map(([m]) => m),
          );
          const activeWavyMark = style.wavy
            ? lastMark((m) => spanStyle([m]).wavy)
            : undefined;
          const activeShakyMark = style.shaky
            ? lastMark((m) => spanStyle([m]).shaky)
            : undefined;
          const isCentered = style.centered;
          const isUnderlined = style.underline;
          const isItalicized = style.italic;
          const isBolded = style.bold;
          const voiced = Boolean(voicedMatcher?.test(char));

          if (activeWavyMark) {
            const wavyIndex = wavyIndexMap.get(activeWavyMark);
            if (wavyIndex != null) {
              wavyIndexMap.set(activeWavyMark, wavyIndex + 1);
            } else {
              wavyIndexMap.set(activeWavyMark, 1);
            }
          }
          const wavy = activeWavyMark ? wavyIndexMap.get(activeWavyMark) : 0;

          if (activeShakyMark) {
            const shakyIndex = shakyIndexMap.get(activeShakyMark);
            if (shakyIndex != null) {
              shakyIndexMap.set(activeShakyMark, shakyIndex + 1);
            } else {
              shakyIndexMap.set(activeShakyMark, 1);
            }
          }
          const shaky = activeShakyMark
            ? shakyIndexMap.get(activeShakyMark)
            : 0;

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
          const centered =
            alignModifier === "center"
              ? 1
              : isCentered
                ? 1
                : 0;
          const italicized = isItalicized ? 1 : 0;
          const bolded = isBolded ? 2 : 0;
          const underlined = isUnderlined ? 1 : 0;
          const pitch = pitchModifier;

          const charIndex = phraseUnpauseLength - 1;
          const voicedSyllable = charIndex % syllableLength === 0;
          const speedWavy = activeWavyMark ? activeWavyMark[0].length - 1 : 1;
          const speedShaky = activeShakyMark
            ? activeShakyMark[0].length - 1
            : 1;
          const speed = speedModifier / speedWavy / speedShaky;
          const isEmDashPause = isEmDashBoundary;
          const isPhrasePause = isPhraseBoundary;
          const isStressPause = Boolean(
            character &&
            spaceLength === 1 &&
            currChunk &&
            ((currChunk.bolded && !isBolded) ||
              (currChunk.italicized && !isItalicized) ||
              (currChunk.underlined && !isUnderlined) ||
              (currChunk.tilde && !tilde)),
          );
          const duration: number =
            speed === 0
              ? 0
              : (isEmDashPause
                  ? letterPause * emDashPause
                  : isPhrasePause
                    ? letterPause * phrasePause
                    : isStressPause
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
          if (currChunk) {
            claimMarks(currChunk);
          }
          i += 1;
        }
      }
      return linePhrases;
    };

    const leadingShift = (raw: string, start: number) =>
      marks.length > 0
        ? start - [...raw.slice(0, start)].filter(isStyleCode).length
        : 0;
    let lineOffset =
      marks.length > 0
        ? leadingShift(content ?? "", trimStyledBounds(content ?? "").from)
        : 0;
    const lines = trimStyled(content ?? "").split("\n");
    for (let l = 0; l < lines.length; l += 1) {
      const rawLine = lines[l]!;
      const line = trimStyled(rawLine, { end: false });
      const offset =
        marks.length > 0
          ? lineOffset +
            leadingShift(rawLine, trimStyledBounds(rawLine, { end: false }).from)
          : 0;
      lineOffset += rawLine.length + 1;
      if (stripTagCodes(line).match(this.PARENTHETICAL_REGEX)) {
        alignModifier = "center";
        speedModifier = 0;
        processLine(line, textTarget, offset);
        alignModifier = "";
        speedModifier = 1;
        continue;
      }
      const linePhrases = processLine(line, textTarget, offset);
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

    return this.chunksToInstructions(
      allPhrases,
      uuids,
      target,
      options,
      markedChunks,
      chunkOffsets,
    );
  }

  protected chunksToInstructions(
    allPhrases: Phrase[],
    uuids: string[],
    target: string,
    options?: InstructionOptions,
    markedChunks?: ReadonlyMap<Chunk, readonly ContentMark[]>,
    chunkOffsets?: ReadonlyMap<Chunk, number>,
  ): Instructions {
    const place = (chunk: Chunk, event: object) => {
      const offset = chunkOffsets?.get(chunk);
      if (offset !== undefined) options?.placements?.set(event, offset);
    };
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

    if (character && !this.context?.system?.simulating) {
      const prosody = this.lookupContextValue("prosody", character);
      const inflection = this.lookupContextValue("inflection", character);
      stressPhrases(allPhrases, prosody, inflection);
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
          for (const mark of markedChunks?.get(c) ?? []) {
            mark.time = time;
          }
          if (c.text != null) {
            const event: TextInstruction = { control: "show", text: c.text };
            if (time) {
              event.after = time;
            }
            if (fadeDuration) {
              event.over = fadeDuration;
            }
            if (c.underlined) {
              event.style ??= {};
              event.style["text_decoration"] = "underline";
            }
            if (c.italicized) {
              event.style ??= {};
              event.style["font_style"] = "italic";
            }
            if (c.bolded) {
              event.style ??= {};
              event.style["font_weight"] = "bold";
            }
            if (c.centered) {
              event.style ??= {};
              event.style["text_align"] = "center";
            }
            if (c.raw) {
              event.style ??= {};
              event.style["white_space"] = "pre";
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
            place(c, event);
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
              place(c, event);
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
            place(c, event);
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
              place(c, event);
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
            place(c, event);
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
    for (const mark of options?.marks ?? []) {
      mark.time ??= time;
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

    if (!options?.placements) {
      this.dropUncastImageOrder(result);
    }

    return result;
  }

  protected dropUncastImageOrder(instructions: Instructions): void {
    if (
      !instructions.imageOrder?.some((target) =>
        getContextEntry(this.context, "character", target),
      )
    ) {
      delete instructions.imageOrder;
    }
  }
}
