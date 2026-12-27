import { ownEntry } from "../../../core/utils/ownEntry";
import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type {
  PageEntry,
  PageRecord,
} from "../../../modules/ui/types/PageState";
import { TEXTSTREAM_LAYOUT } from "../../../modules/ui/navigation/openLayouts";
import type { TextInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { pageKey } from "../../utils/pageKey";
import type { Game } from "../Game";
import type { PresentOptions, Presenter } from "./Presenter";
import { applyLayoutDirectives, clearStage, writeStage } from "./stage";
import { changesTextLayout } from "./textLayouts";
import { planBeatWrites, prepareBeatWrites, writeBeatWrites } from "./beatWrites";

export const SPEAKER_TARGETS = ["speakername", "speakerparen"];

export function isSpeakerTarget(
  target: string,
  cueParenTarget?: string,
): boolean {
  return (
    SPEAKER_TARGETS.includes(target) ||
    (Boolean(cueParenTarget) && target === cueParenTarget)
  );
}

const LINE_KINDS: Record<string, PageEntry["kind"]> = {
  action: "action",
  dialogue: "dialogue",
  title: "heading",
  heading: "heading",
  transition: "heading",
};

export function textstreamOpenAfter(
  game: Game,
  instructions: Instructions,
): boolean {
  const events = Object.values(instructions.layout ?? {}).flat();
  return game.module.ui.openedLayoutsAfter(events).includes(TEXTSTREAM_LAYOUT);
}

function visible(events: TextInstruction[] | undefined): boolean {
  return (events ?? []).some((event) => event.text.trim().length > 0);
}

export class InteractiveFictionPresenter implements Presenter {
  protected _game: Game;

  protected _instructions: Instructions;

  protected _options: PresentOptions;

  constructor(game: Game, instructions: Instructions, options: PresentOptions) {
    this._game = game;
    this._instructions = instructions;
    this._options = options;
  }

  record(): void {
    const page = this._game.module.ui.page;
    page.record(
      pageKey(this._instructions),
      Boolean(this._instructions.hold || page.holds()),
      (before) => this.entries(before),
    );
  }

  present(time?: number): void {
    const game = this._game;
    const ui = game.module.ui;
    if (this._options.stage) {
      ui.beginPresentation();
    }
    const composed = ui.beginCompose("beat", this._options.beat);
    ui.composeSource(this._instructions.source);
    ui.page.onChoose(this._options.choose);
    if (this._options.stage) {
      const textOnly = Boolean(this._options.textOnly);
      const layoutsFirst = !textOnly && changesTextLayout(game, this._instructions);
      if (layoutsFirst) {
        applyLayoutDirectives(game, this._instructions, this._options.instant);
      }
      const cleared = ui.getTransientTargets();
      if (!textOnly) {
        clearStage(game, this._instructions, cleared);
      }
      const writePlan = planBeatWrites(
        this._instructions.writes,
        Boolean(this._options.instant),
      );
      ui.text.change("line clear", cleared.filter((target) => !writePlan.writeTargets.includes(target)));
      ui.setWaitingIndicator("continuemark", "hidden", true);
      prepareBeatWrites(ui, writePlan);
      ui.reveal();
      writeBeatWrites(ui, this._instructions, this._options.instant, time);
      writeStage(game, this._instructions, this._options.instant, time, layoutsFirst, textOnly);
    }
    ui.page.show(Boolean(this._options.instant), time);
    if (composed) {
      void ui.endCompose(time != null ? { time } : {});
    }
  }

  finish(): void {}

  focus(index: number | null): void {
    this._game.module.ui.page.focus(index);
  }

  protected scene(): string | null {
    const source = this._instructions.source;
    const program = this._game.program;
    if (!source || !program) {
      return null;
    }
    const uri = Object.keys(program.scripts ?? {})[source[0]];
    const line = source[1];
    const span = uri
      ? program.sceneSpans?.[uri]?.find(
          ([header, last]) => line >= header && line <= last,
        )
      : undefined;
    return span ? `${uri}:${span[0]}` : null;
  }

  protected entries(before: readonly PageEntry[]): PageRecord {
    const instructions = this._instructions;
    const text = instructions.text ?? {};
    const cueParenTarget = this._game.context?.config?.["interpreter"]?.fallbacks?.text_cue;
    const lineTarget = Object.keys(text).find(
      (target) =>
        !isSpeakerTarget(target, cueParenTarget) && !target.startsWith("choice "),
    );
    const continued = lineTarget
      ? (ownEntry(instructions.extended, lineTarget) ?? 0)
      : 0;
    const cleared = Object.values(instructions.layout ?? {})
      .flat()
      .some(
        (event) =>
          event.control === LayoutVerb.clear &&
          event.name === TEXTSTREAM_LAYOUT,
      );
    let keep = cleared ? 0 : before.length;
    if (continued > 0 && !cleared) {
      const last = before.at(-1);
      if (last && LINE_KINDS[last.kind ?? ""] !== undefined) {
        keep -= 1;
      }
    }
    const context = before.slice(0, keep);
    const scene = this.scene();
    const entries: PageEntry[] = [];
    const previousScene = context.findLast((entry) => "scene" in entry)?.scene;
    const kind = LINE_KINDS[instructions.kind ?? "action"] ?? "action";
    const line = lineTarget ? ownEntry(text, lineTarget) : undefined;
    const options = (instructions.choices ?? []).map(
      (target) => ownEntry(text, target) ?? [],
    );
    if (line && visible(line)) {
      const entry: PageEntry = { kind, scene, text: line };
      if (continued > 0) {
        entry.shown = continued;
      }
      if (kind === "dialogue" && instructions.speaker?.name) {
        const speaker = instructions.speaker.name;
        entry.speaker = speaker;
        const previous = context.at(-1);
        if (previous?.kind !== "dialogue" || previous.speaker !== speaker) {
          entry.name = speaker;
        }
      }
      entries.push(entry);
    }
    if (options.length > 0) {
      entries.push({ kind: "options", scene, options });
    }
    if (
      entries.length > 0 &&
      previousScene !== undefined &&
      previousScene !== scene
    ) {
      entries.unshift({ kind: "rule", scene });
    }
    return { keep, entries };
  }
}
