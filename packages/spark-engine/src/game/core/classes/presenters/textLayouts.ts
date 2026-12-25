import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { variantLayouts } from "@impower/sparkdown/src/compiler/syntax";
import { ownEntry } from "../../utils/ownEntry";
import type { NamedListDropped } from "../../../modules/ui/state/UIStateStore";
import type { Game } from "../Game";
import type { StartingDisplayMode } from "../messages/SetStartingDisplayModeMessage";
import { isSpeakerTarget, TEXTSTREAM_LAYOUT } from "./InteractiveFictionPresenter";

export const PRESENTED_TEXT_ELEMENTS: readonly string[] = [
  "textbox",
  "speakername",
  "speakerparen",
  "title",
  "heading",
  "transitional",
  "dialogue",
  "action",
  "continuemark",
  "choices",
  "choice",
];

export const UNSHOWN_TEXT_MESSAGE =
  "No open layout shows this text. Open textbox or textstream.";

const DIALOGUE_BOX_ELEMENTS: readonly string[] = ["textbox", "dialogue"];

const MENU_ELEMENT = "choice";

export const MENU_LAYOUT = "choices";

export type GameStage = Pick<
  Game,
  "context" | "module" | "program" | "startingDisplayMode"
>;

type LayoutReader = Pick<Game["module"]["ui"], "layoutHolds">;

export function holdsPresentedText(
  game: GameStage,
  layoutName: string,
  ui: LayoutReader = game.module.ui,
): boolean {
  return ui.layoutHolds(layoutName, PRESENTED_TEXT_ELEMENTS, true);
}

export const TEXTBOX_SCREEN = "textbox";

export function startingLayouts(
  configured: readonly unknown[],
  mode: StartingDisplayMode,
): unknown[] {
  if (mode !== TEXTSTREAM_LAYOUT || !configured.includes(TEXTBOX_SCREEN)) {
    return [...configured];
  }
  const swapped = configured.map((name) =>
    name === TEXTBOX_SCREEN ? TEXTSTREAM_LAYOUT : name,
  );
  return swapped.filter(
    (name, index) => name !== TEXTSTREAM_LAYOUT || swapped.indexOf(name) === index,
  );
}

function configuredInitialLayouts(
  game: GameStage,
  mode: StartingDisplayMode,
): unknown[] {
  const configured = game.context?.config?.["ui"]?.layouts_initial;
  return startingLayouts(
    Array.isArray(configured)
      ? configured
      : configured && typeof configured === "object"
        ? Object.values(configured)
        : [],
    mode,
  );
}

export function initialLayouts(
  game: GameStage,
  mode: StartingDisplayMode = game.startingDisplayMode,
): string[] {
  const ui = game.module.ui;
  const opened = ["main"];
  for (const name of configuredInitialLayouts(game, mode)) {
    if (typeof name !== "string" || !name || opened.includes(name)) {
      continue;
    }
    if (
      ui.layoutHolds(name, DIALOGUE_BOX_ELEMENTS, true) &&
      holdsPresentedText(game, "main", ui)
    ) {
      continue;
    }
    opened.push(name);
  }
  return opened;
}

function screensClosedAtStart(game: GameStage, initial: readonly string[]): string[] {
  return game.module.ui.isScreen(TEXTBOX_SCREEN) && !initial.includes(TEXTBOX_SCREEN)
    ? [TEXTBOX_SCREEN]
    : [];
}

export function openInitialLayouts(game: GameStage, settle: boolean): void {
  const ui = game.module.ui;
  if (ui.initialLayoutsOpened) {
    return;
  }
  const names = initialLayouts(game);
  ui.openInitialLayouts(
    names,
    settle,
    game.startingDisplayMode,
    screensClosedAtStart(game, names),
  );
}

export function layoutsOpenByThemselves(
  game: GameStage,
  { autos, screensClosed }: NamedListDropped,
): LayoutInstruction[] {
  const names = initialLayouts(game, game.module.ui.displayMode);
  return [
    ...names.map((name) => ({ control: LayoutVerb.open, name })),
    ...autos.map((name) => ({ control: LayoutVerb.open, name, auto: true as const })),
    ...screensClosedAtStart(game, names)
      .filter((name) => screensClosed.includes(name))
      .map((name) => ({ control: LayoutVerb.close, name })),
  ];
}

export function presentsText(instructions: Instructions): boolean {
  return (
    Object.keys(instructions.text ?? {}).length > 0 ||
    (instructions.choices?.length ?? 0) > 0
  );
}

export function holdsForClosing(instructions: Instructions): boolean {
  return !showsText(instructions) || layoutEvents(instructions).some((event) => event.wait);
}

function elementName(target: string): string {
  return target.split("#")[0]!.split(" ")[0]!;
}

function beatTargets(instructions: Instructions): string[] {
  return [
    ...Object.keys(instructions.text ?? {}),
    ...(instructions.choices ?? []),
  ].map(elementName);
}

export function layoutEvents(instructions: Instructions): LayoutInstruction[] {
  return Object.values(instructions.layout ?? {}).flat();
}

export function textLayoutOpenAfter(
  game: Game,
  instructions: Instructions,
): boolean {
  const ui = game.module.ui;
  const events = layoutEvents(instructions);
  if (
    ui.isScreen(TEXTBOX_SCREEN) &&
    !ui.screensClosedAfter(events).includes(TEXTBOX_SCREEN)
  ) {
    return true;
  }
  const targets = [...PRESENTED_TEXT_ELEMENTS, ...beatTargets(instructions)];
  return ui
    .openedLayoutsAfter(events)
    .some((name) => ui.layoutHolds(name, targets));
}

export function changesTextLayout(
  game: Game,
  instructions: Instructions,
): boolean {
  if (!presentsText(instructions) && !instructions.writes) {
    return false;
  }
  const ui = game.module.ui;
  const before = ui.openedLayoutsAfter([]);
  const after = ui.openedLayoutsAfter(layoutEvents(instructions));
  const holds = (names: string[], target: string) =>
    names.some((name) => ui.layoutHolds(name, [target]));
  const closed = before.filter((name) => !after.includes(name));
  const targets = [
    ...beatTargets(instructions),
    ...Object.keys(instructions.writes ?? {}).map(elementName),
  ];
  return targets.some(
    (target) => (!holds(before, target) && holds(after, target)) || holds(closed, target),
  );
}

function showsText(instructions: Instructions): boolean {
  return (
    (instructions.choices?.length ?? 0) > 0 ||
    Object.values(instructions.text ?? {}).some((events) =>
      events.some((event) => event.text.trim().length > 0),
    )
  );
}

function takesTime(instructions: Instructions): boolean {
  return Boolean(
    instructions.text ||
      instructions.choices?.length ||
      instructions.audio ||
      instructions.load ||
      instructions.cutscene ||
      instructions.wordsAfter ||
      (Number(instructions.end) > 0 && (!instructions.writes || instructions.timed)) ||
      layoutEvents(instructions).some((event) => event.wait),
  );
}

interface TextKind {
  element: string;
  layout: string;
  variant?: string;
  speaker?: string;
  byVariant?: true;
}

const MENU_KIND: TextKind = { element: MENU_ELEMENT, layout: MENU_LAYOUT };

function lineKind(game: GameStage, instructions: Instructions): TextKind | undefined {
  const cueParenTarget = game.context?.config?.["interpreter"]?.fallbacks?.text_cue;
  const line = Object.keys(instructions.text ?? {}).find(
    (target) =>
      !isSpeakerTarget(target, cueParenTarget) &&
      !target.startsWith("choice "),
  );
  if (!line) {
    return undefined;
  }
  const name = elementName(line);
  const variant = instructions.variant;
  const speaker = instructions.speaker?.character;
  const labelled = variant
    ? variantLayouts(game.program?.sparkle, name, variant).find((layout) =>
        game.module.ui.layoutClaimsLine(layout, name, { variant, ...(speaker ? { speaker } : {}) }),
      )
    : undefined;
  return {
    element: name,
    layout: labelled ?? name,
    ...(variant ? { variant } : {}),
    ...(speaker ? { speaker } : {}),
    ...(labelled ? { byVariant: true as const } : {}),
  };
}

function beatKinds(game: GameStage, instructions: Instructions): TextKind[] {
  if (!showsText(instructions)) {
    return [];
  }
  const line = lineKind(game, instructions);
  return [
    ...(line ? [line] : []),
    ...((instructions.choices?.length ?? 0) > 0 ? [MENU_KIND] : []),
  ];
}

function opensByItself(
  game: GameStage,
  kind: string,
  closedScreens: readonly string[],
): boolean {
  const layout = ownEntry(game.program?.sparkle?.layouts, kind);
  return Boolean(
    layout &&
      kind !== "main" &&
      kind !== TEXTSTREAM_LAYOUT &&
      !(layout.screen && closedScreens.includes(layout.screen)),
  );
}

function isMenu(game: GameStage, instructions: Instructions): boolean {
  const kinds = beatKinds(game, instructions);
  return kinds.length === 1 && kinds[0] === MENU_KIND;
}

function menusBesideLine(game: GameStage, instructions: Instructions): string[] | undefined {
  if (!isMenu(game, instructions)) {
    return undefined;
  }
  const ui = game.module.ui;
  const open = ui.openedLayoutsAfter(layoutEvents(instructions));
  return open.includes(TEXTSTREAM_LAYOUT)
    ? undefined
    : open.filter((name) => ui.layoutHolds(name, [MENU_ELEMENT]));
}

export function keptThroughMenu(
  game: GameStage,
  instructions: Instructions,
  targets: readonly string[],
): string[] {
  const menus = menusBesideLine(game, instructions);
  return menus
    ? targets.filter(
        (target) =>
          !menus.some((name) => game.module.ui.layoutHolds(name, [elementName(target)])),
      )
    : [];
}

export function endsLinesIn(game: Game, instructions: Instructions, layout: string): boolean {
  if (instructions.extended || !takesTime(instructions)) {
    return false;
  }
  const menus = menusBesideLine(game, instructions);
  return !menus || menus.includes(layout);
}

export function menuLeavesWithItsLayout(game: GameStage): boolean {
  return game.module.ui.autoLayoutsAfter([]).includes(MENU_LAYOUT);
}

export function closeMenuAtEnd(game: GameStage, instant: boolean): void {
  if (menuLeavesWithItsLayout(game)) {
    void game.module.ui.applyLayoutInstructions(
      [{ control: LayoutVerb.close, name: MENU_LAYOUT, auto: true }],
      instant,
    );
  }
}

export function routeLine(
  game: GameStage,
  instructions: Instructions,
  prior: readonly LayoutInstruction[] = [],
): Instructions {
  const ui = game.module.ui;
  if (!game.program?.sparkle?.layouts) {
    return instructions;
  }
  const events = [...prior, ...layoutEvents(instructions)];
  const autos = ui.autoLayoutsAfter(events);
  const kinds = beatKinds(game, instructions);
  const routed: LayoutInstruction[] = [];
  const close = (name: string) =>
    routed.push({ control: LayoutVerb.close, name, auto: true });
  if (kinds.length === 0) {
    const closesBox = !instructions.extended && takesTime(instructions);
    for (const auto of autos) {
      if (closesBox || auto === MENU_LAYOUT) {
        close(auto);
      }
    }
  } else {
    const open = ui.openedLayoutsAfter(events);
    const closedScreens = ui.screensClosedAfter(events);
    const holdersOf = (kind: TextKind) =>
      open.includes(TEXTSTREAM_LAYOUT)
        ? [TEXTSTREAM_LAYOUT]
        : open.filter(
            (name) =>
              ui.layoutHoldsLine(name, kind.element, kind) &&
              (!kind.byVariant || !autos.includes(name) || name === kind.layout),
          );
    const holders = new Set(kinds.flatMap(holdersOf));
    const menuOnly = isMenu(game, instructions);
    for (const auto of autos) {
      if (!holders.has(auto) && (!menuOnly || auto === MENU_LAYOUT)) {
        close(auto);
      }
    }
    for (const kind of kinds) {
      if (
        holdersOf(kind).length === 0 &&
        !open.includes(kind.layout) &&
        opensByItself(game, kind.layout, closedScreens)
      ) {
        routed.push({ control: LayoutVerb.open, name: kind.layout, auto: true });
      }
    }
  }
  if (routed.length === 0) {
    return instructions;
  }
  const key = routed.at(-1)!.name;
  const layout = { ...instructions.layout };
  Object.defineProperty(layout, key, {
    value: [...(ownEntry(layout, key) ?? []), ...routed],
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return { ...instructions, layout };
}
