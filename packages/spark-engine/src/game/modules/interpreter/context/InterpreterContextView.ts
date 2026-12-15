import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import {
  type CharacterNames,
  characterNames,
  cueCharacter,
  cueNameSpellings,
} from "@impower/sparkdown/src/compiler/utils/cueCharacter";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { cueVariant, readCue } from "@impower/sparkdown/src/compiler/utils/readCue";
import { scanned } from "@impower/sparkdown/src/display/displayStyle";
import type { GameContext } from "../../../core/types/GameContext";
import type { ImageInstruction } from "../../../core/types/Instruction";
import {
  presenceLooks,
  type PresenceLooks,
} from "../../../core/utils/presenceStyleBlocks";
import { getSynthEnvelopeDuration } from "../../audio/utils/getSynthEnvelopeDuration";
import {
  pictureLineEnd,
  screenLineEnd,
  withTiming,
  type AnimationContext,
} from "../../ui/utils/lineAnimations";
import { Matcher } from "../classes/helpers/Matcher";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { InterpreterBuiltins } from "../types/InterpreterBuiltins";
import type { Typewriter } from "../types/Typewriter";

export interface Cue {
  name: string;
  directives?: string;
  parenthetical: string;
  variant?: string;
  character?: string;
}

export interface InterpreterContextSource {
  readonly context?: GameContext<InterpreterBuiltins>;
  readonly sparkle?: SparkProgram["sparkle"];
  readonly presenting?: boolean;
}

export class InterpreterContextView {
  protected readonly _source: InterpreterContextSource;

  protected _targetPrefixMap: Record<string, string> = {};

  protected _characterNames: CharacterNames = Object.create(null);

  protected _matcherCache = new Map<string, Matcher>();

  constructor(source: InterpreterContextSource = {}) {
    this._source = source;
  }

  get context(): GameContext<InterpreterBuiltins> | undefined {
    return this._source.context;
  }

  get sparkle(): SparkProgram["sparkle"] {
    return this._source.sparkle;
  }

  get presenting(): boolean {
    return Boolean(this._source.presenting);
  }

  get defaultTarget(): string {
    return this._targetPrefixMap[""] || "";
  }

  get defaultLayer(): string | undefined {
    return this.context?.config?.interpreter?.fallbacks?.layer;
  }

  get defaultChannel(): string | undefined {
    return this.context?.config?.interpreter?.fallbacks?.channel;
  }

  get isDebugging(): boolean {
    return Boolean(this.context?.system?.debugging);
  }

  get shouldApplyProsody(): boolean {
    return Boolean(this.presenting || !this.context?.system?.simulating);
  }

  get composesScreenTransitions(): boolean {
    const system = this.context?.system;
    return Boolean(system?.composeBeats && system.transitions !== false);
  }

  setup(): void {
    this._characterNames = characterNames(this.context);
    this._targetPrefixMap = {};
    for (const [key, value] of Object.entries(
      this.context?.config?.interpreter?.directives || {},
    )) {
      this._targetPrefixMap[value] = key;
    }
  }

  getMatcher(pattern: string | undefined): Matcher | undefined {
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

  resolveCue(characterDeclaration: string): Cue {
    const cue = readCue(characterDeclaration);
    const characterNameMatch = cue.name.text;
    const characterMap = this.context?.["character"] as
      | Record<string, { $name?: string; name?: string }>
      | undefined;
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

  lookupContextValue(type: string, name: string, ...fallbacks: string[]): any {
    return getContextEntry(
      this.context as any,
      type,
      this.lookupContextValueName(type, name, ...fallbacks),
    );
  }

  lookupContextValueName(
    type: string,
    name: string,
    ...fallbacks: string[]
  ): string {
    for (const candidate of [name, ...fallbacks]) {
      if (getContextEntry(this.context as any, type, candidate || "")) {
        return candidate || "";
      }
    }
    return "$default";
  }

  typewriterFor(
    target: string,
    options?: InstructionOptions,
  ): Typewriter | undefined {
    const variant = options?.spoken ? options.variant : undefined;
    const typewriter = variant
      ? (getContextEntry(this.context as any, "typewriter", variant) as
          | Typewriter
          | undefined)
      : undefined;
    return (
      typewriter ||
      (this.lookupContextValue("typewriter", target) as Typewriter | undefined)
    );
  }

  animationFor(name: string): any {
    return (this.context as Record<string, any> | undefined)?.["animation"]?.[
      name
    ];
  }

  hasCharacter(name: string): boolean {
    return Boolean(getContextEntry(this.context as any, "character", name));
  }

  getMinSynthDuration(
    synth: { envelope?: Record<string, number> } | undefined,
  ): number {
    return getSynthEnvelopeDuration(synth?.envelope);
  }

  screenHold(chunk: Chunk): number {
    const line = chunk.clauses as
      | { after?: number; over?: number; ease?: string; using?: string }
      | undefined;
    const entries = chunk.with ?? [];
    const clauses = [
      {
        ...(line?.using ? { using: line.using } : {}),
        after: line?.after,
        over: line?.over,
        ease: line?.ease,
      },
      ...entries.map((entry) => ({ with: entry.name, ...withTiming(entry) })),
    ];
    const sparkle = this.sparkle;
    const styles = (this.context as unknown as AnimationContext | undefined)
      ?.style;
    const navigates = chunk.control === LayoutVerb.navigate;
    const names = (direction: "enter" | "exit") =>
      navigates
        ? direction === "exit"
          ? [chunk.target ?? ""]
          : (chunk.assets ?? [])
        : [chunk.target ?? ""];
    return screenLineEnd(
      this.context as unknown as AnimationContext,
      chunk.control ?? "",
      clauses,
      (direction) =>
        names(direction).reduce<PresenceLooks>(
          (looks, layout) => {
            const own = presenceLooks(sparkle, styles, { layout });
            return {
              show: looks.show || own.show,
              hide: looks.hide || own.hide,
              layout: looks.layout || own.layout,
            };
          },
          { show: false, hide: false, layout: false },
        ),
    );
  }

  pictureHold(chunk: Chunk, over: number | undefined): number {
    const line = chunk.clauses as
      | { after?: number; ease?: string; to?: string; using?: string }
      | undefined;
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
    return Math.max(
      travel,
      pictureLineEnd(this.context as unknown as AnimationContext, instruction),
    );
  }
}
