import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { SparkProgram, TextEffect } from "@impower/sparkdown/src/compiler/types";
import {
  type CharacterNames,
  characterNames,
  collectLayoutElementNames,
  cueCharacter,
  cueNameSpellings,
  nameText,
  writesSlotWait,
} from "@impower/sparkdown/src/compiler/syntax";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import type { EffectNameLookup } from "@impower/sparkdown/src/display/storyTags";
import {
  storyTextValueOf,
  valuePart,
  type StoryCue,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import type { GameContext } from "../../../core/types/GameContext";
import type { ImageInstruction, LayoutInstruction } from "../../../core/types/Instruction";
import { ownEntry } from "../../../core/utils/ownEntry";
import { presenceLooks } from "../../../core/utils/presenceStyleBlocks";
import { getSynthEnvelopeDuration } from "../../audio/utils/getSynthEnvelopeDuration";
import {
  pictureLineEnd,
  screenLineEnd,
  withTiming,
  type AnimationContext,
} from "../../ui/utils/lineAnimations";
import { layoutTreeOf } from "../../ui/navigation/layoutTree";
import { openedName, opensInside } from "../../ui/utils/openPath";
import { Matcher } from "../classes/helpers/Matcher";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { InterpreterBuiltins } from "../types/InterpreterBuiltins";
import type { Typewriter } from "../types/Typewriter";

export interface Cue {
  name: StoryPart[];
  parenthetical: StoryPart[];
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

  protected readonly tree = layoutTreeOf(() => this.sparkle);

  protected _layoutElementNames: Set<string> | undefined;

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

  get defaultCueTextTarget(): string | undefined {
    return this.context?.config?.interpreter?.fallbacks?.text_cue;
  }

  hasLayoutElement(name: string): boolean {
    if (!name) return false;
    if (!this._layoutElementNames) return name === this.defaultCueTextTarget;
    return this._layoutElementNames.has(name);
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
    const hasSparkle = Boolean(
      this.sparkle?.layouts || this.sparkle?.screens || this.sparkle?.components,
    );
    const layoutContext = (this.context as Record<string, unknown> | undefined)?.["layout"] as
      | Record<string, unknown>
      | undefined;
    if (hasSparkle || layoutContext) {
      const names = new Set<string>();
      collectLayoutElementNames(this.sparkle, layoutContext, names);
      this._layoutElementNames = names;
    } else {
      this._layoutElementNames = undefined;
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

  resolveCue(written: StoryCue): Cue {
    const characterMap = this.context?.["character"] as
      | Record<string, { $name?: string; name?: unknown }>
      | undefined;
    const ownCharacter = (key: string) =>
      characterMap && Object.hasOwn(characterMap, key)
        ? characterMap[key]
        : undefined;
    const spellings = cueNameSpellings(written.name);
    const character = cueCharacter(this.context, this._characterNames, written);
    const characterObj = character ? ownCharacter(character) : undefined;
    const shownName = nameText(characterObj?.name);
    const namedByAlias =
      characterObj &&
      !spellings.some(
        (spelling) => spelling === characterObj.$name || spelling === shownName,
      );
    const nameParts = storyTextValueOf(characterObj?.name);
    const name: StoryPart[] =
      !written.speaker &&
      !namedByAlias &&
      shownName &&
      (nameParts !== undefined || !spellings.includes(shownName))
        ? [
            ...written.name.filter((run) => run.kind === "directive"),
            ...(nameParts ?? [valuePart(shownName)]),
          ]
        : [...written.name];
    return {
      name,
      parenthetical: [...(written.parenthetical ?? [])],
      ...(written.variant ? { variant: written.variant } : {}),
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

  typewriterNameFor(
    target: string,
    options?: InstructionOptions,
  ): string {
    const variant = options?.spoken ? options.variant : undefined;
    if (variant && getContextEntry(this.context as any, "typewriter", variant)) {
      return variant;
    }
    return this.lookupContextValueName("typewriter", target);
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

  textEffectFor(name: string): TextEffect | undefined {
    return getContextEntry(this.context as any, "texteffect", name) as
      | TextEffect
      | undefined;
  }

  get effectNames(): EffectNameLookup {
    return { has: (name: string) => Boolean(this.textEffectFor(name)) };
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
    const opened = {
      control: (chunk.control ?? "") as LayoutVerb,
      name: chunk.target ?? "",
      ...(chunk.to ? { to: chunk.to } : {}),
    };
    return screenLineEnd(
      this.context as unknown as AnimationContext,
      { ...opened, turns: this.layoutsTurned(opened).length > 0, inTurn: this.turnsInTurn(opened) },
      clauses,
      (direction) => {
        const looks = this.layoutsMoving(direction, opened).map((layout) => presenceLooks(sparkle, styles, { layout }));
        return looks.find(({ show, hide }) => (direction === "enter" ? show : hide)) ?? looks[0]!;
      },
    );
  }

  protected slotsTurned({ control, name, to }: Pick<LayoutInstruction, "control" | "name" | "to">): { around: string; turned: string[] }[] {
    const { tree } = this;
    const path = control === LayoutVerb.open ? (tree.opened(name, to?.length ? to : undefined) ?? []) : [];
    const layouts = path.slice(tree.inFrame(path) ? 1 : 0);
    return layouts
      .slice(0, -1)
      .map((around, index) => ({ around, turned: tree.listOf(around).filter((entry) => entry !== layouts[index + 1]) }))
      .filter(({ turned }) => turned.length > 0);
  }

  protected layoutsTurned(opened: Pick<LayoutInstruction, "control" | "name" | "to">): string[] {
    return this.slotsTurned(opened).flatMap(({ turned }) => turned.flatMap((entry) => this.tree.within(entry)));
  }

  protected turnsInTurn(opened: Pick<LayoutInstruction, "control" | "name" | "to">): boolean {
    const layouts = this.sparkle?.layouts;
    return this.slotsTurned(opened).some(({ around }) => writesSlotWait(ownEntry(layouts, around)?.children));
  }

  protected layoutsMoving(direction: "enter" | "exit", opened: Pick<LayoutInstruction, "control" | "name" | "to">): string[] {
    const { name, to } = opened;
    const { tree } = this;
    if (direction === "exit") {
      const leaving = opened.control === LayoutVerb.close ? tree.within(name) : this.layoutsTurned(opened);
      return leaving.length > 0 ? leaving : [name];
    }
    const path = tree.opened(name, opensInside(opened) ? to : undefined);
    const shown = path ? tree.showings(tree.withDefaults(path)).filter(({ frame }) => !frame) : [];
    return shown.length > 0 ? shown.map((layout) => layout.name) : [openedName(opened)];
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
