import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import type { LineLabels } from "@impower/sparkdown/src/compiler/syntax";
import {
  BUILT_IN_LAYOUTS,
  OWN_LAYOUTS,
  TEXT_BOX_LAYOUTS,
  variantLayouts,
} from "@impower/sparkdown/src/compiler/syntax";
import { showingName, topOf, type LayoutPath } from "../../../modules/ui/navigation/layoutPaths";
import type { LayoutTree } from "../../../modules/ui/navigation/layoutTree";
import {
  besidePage,
  pageOpen,
  TEXTBOX_LAYOUT,
  TEXTSTREAM_LAYOUT,
} from "../../../modules/ui/navigation/openLayouts";
import type { OpenLayout } from "../../../modules/ui/state/UIStateStore";
import { stepsInOrder, turnedOnTheWay } from "../../../modules/ui/utils/turnedDirectives";
import type { Game } from "../Game";
import type { StartingDisplayMode } from "../messages/SetStartingDisplayModeMessage";
import { isSpeakerTarget } from "./InteractiveFictionPresenter";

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

export function startingLayouts(
  configured: readonly unknown[],
  mode: StartingDisplayMode,
): unknown[] {
  if (mode !== TEXTSTREAM_LAYOUT) {
    return [...configured];
  }
  const named = configured.map((name) => (name === TEXTBOX_LAYOUT ? TEXTSTREAM_LAYOUT : name));
  return [...new Set(named.includes(TEXTSTREAM_LAYOUT) ? named : [TEXTSTREAM_LAYOUT, ...named])];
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

function showsInsideAnother(tree: LayoutTree, name: string): boolean {
  const place = tree.pathTo(name);
  return place !== undefined && topOf(place) !== name;
}

export function initialLayouts(
  game: GameStage,
  mode: StartingDisplayMode = game.startingDisplayMode,
): string[] {
  const ui = game.module.ui;
  const opened = ["main"];
  for (const name of configuredInitialLayouts(game, mode)) {
    if (typeof name !== "string" || !name || opened.includes(name) || showsInsideAnother(ui.catalog.tree, name)) {
      continue;
    }
    if (
      ui.catalog.defaultPath(name).some((layout) => ui.layoutHolds(layout, DIALOGUE_BOX_ELEMENTS, true)) &&
      holdsPresentedText(game, "main", ui)
    ) {
      continue;
    }
    opened.push(name);
  }
  return opened;
}

export function openInitialLayouts(game: GameStage, settle: boolean): void {
  const ui = game.module.ui;
  if (ui.initialLayoutsOpened) {
    return;
  }
  ui.openInitialLayouts(initialLayouts(game), settle, game.startingDisplayMode);
}

export function layoutsOpenByThemselves(game: GameStage, autos: readonly string[]): LayoutInstruction[] {
  return [
    ...initialLayouts(game, game.module.ui.displayMode).map((name) => ({ control: LayoutVerb.open, name })),
    ...autos.map((name) => ({ control: LayoutVerb.open, name, auto: true as const })),
  ];
}

export function presentsText(instructions: Instructions): boolean {
  return (
    Object.keys(instructions.text ?? {}).length > 0 ||
    (instructions.choices?.length ?? 0) > 0
  );
}

export function waitsForMotion(instructions: Instructions): boolean {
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
  const open = ui.openLayoutsAfter(layoutEvents(instructions));
  if (!pageOpen(open)) {
    return true;
  }
  const targets = beatTargets(instructions);
  const labels = lineLabels(instructions);
  return takingLines(open)
    .flatMap(({ path }) => ui.catalog.tree.keysOf(path))
    .some((key) => targets.some((target) => ui.showingHoldsLine(key, target, labels)));
}

export function changesTextLayout(
  game: Game,
  instructions: Instructions,
): boolean {
  if (!presentsText(instructions) && !instructions.writes) {
    return false;
  }
  const ui = game.module.ui;
  const events = layoutEvents(instructions);
  const before = ui.showingsAfter([]);
  const after = ui.showingsAfter(events);
  const words = beatTargets(instructions);
  const holds = (showings: readonly string[], target: string) => {
    const passed = (words.includes(target) && instructions.passedLayouts) || [];
    return showings.some((showing) => !passed.includes(showing) && ui.layoutHolds(showingName(showing), [target]));
  };
  const closing = ui.showingsClosedBy(events);
  const closed = before.filter((showing) => closing.has(showing) || !after.includes(showing));
  const targets = [
    ...words,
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

interface TextKind extends LineLabels {
  element: string;
  layout: string;
  byVariant?: true;
}

const MENU_KIND: TextKind = { element: MENU_ELEMENT, layout: MENU_LAYOUT };

const lineLabels = ({ variant, speaker }: Instructions): LineLabels => ({
  ...(variant ? { variant } : {}),
  ...(speaker?.character ? { speaker: speaker.character } : {}),
});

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
  const labels = lineLabels(instructions);
  const labelled = labels.variant
    ? variantLayouts(game.program?.sparkle, name, labels.variant).find((layout) =>
        game.module.ui.layoutClaimsLine(layout, name, labels),
      )
    : undefined;
  return {
    element: name,
    layout: labelled ?? name,
    ...labels,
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

function placeOfKind(game: GameStage, layout: string): LayoutPath | undefined {
  return OWN_LAYOUTS.has(layout)
    ? undefined
    : game.module.ui.catalog.tree.placeUnder(TEXTBOX_LAYOUT, layout);
}

function takesKind(game: GameStage, { path, auto }: OpenLayout, kind: TextKind): boolean {
  const { catalog } = game.module.ui;
  return (
    path.includes(kind.layout) ||
    catalog.tree.turnedTo(path, kind.layout) !== undefined ||
    (!(auto && kind.byVariant) &&
      catalog.tree.keysOf(path).some((key) => game.module.ui.showingHoldsLine(key, kind.element, kind)))
  );
}

const isAuto = ({ auto }: OpenLayout): boolean => Boolean(auto);

function openedFirst(takers: readonly OpenLayout[]): readonly OpenLayout[] {
  const opened = takers.filter((entry) => !isAuto(entry));
  return opened.length > 0 ? opened : takers;
}

function takersOf(game: GameStage, open: readonly OpenLayout[], kind: TextKind): readonly OpenLayout[] {
  return openedFirst(open.filter((entry) => takesKind(game, entry, kind)));
}

function takersBesideBox(
  game: GameStage,
  open: readonly OpenLayout[],
  kind: TextKind,
): readonly OpenLayout[] | undefined {
  if (!kind.byVariant || BUILT_IN_LAYOUTS.has(kind.layout)) {
    return undefined;
  }
  const { ui } = game.module;
  const { tree } = ui.catalog;
  const shows = ({ path }: OpenLayout) =>
    path.includes(kind.layout) || tree.turnedTo(path, kind.layout) !== undefined;
  const holds = (entry: OpenLayout) =>
    !isAuto(entry) &&
    tree
      .keysOf(entry.path)
      .some((key) => !TEXT_BOX_LAYOUTS.has(showingName(key)) && ui.showingHoldsLine(key, kind.element, kind));
  const takers = openedFirst(open.filter((entry) => shows(entry) || holds(entry)));
  return takers.length === 0 || takers.some(shows) ? takers : undefined;
}

const takingLines = (open: readonly OpenLayout[]): readonly OpenLayout[] =>
  pageOpen(open) ? besidePage(open)!.filter((entry) => !isAuto(entry)) : open;

const showsMenu = ({ path }: OpenLayout): boolean => path.includes(MENU_LAYOUT);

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

const closingOf = ({ path }: OpenLayout): LayoutInstruction => ({
  control: LayoutVerb.close,
  name: topOf(path),
  auto: true,
});

export function closingAutos(game: GameStage): LayoutInstruction[] {
  return game.module.ui.openLayoutsAfter([]).filter(isAuto).map(closingOf);
}

export function menuLeavesWithItsLayout(game: GameStage): boolean {
  return game.module.ui.openLayoutsAfter([]).filter(isAuto).some(showsMenu);
}

export function closeMenuAtEnd(game: GameStage, instant: boolean): void {
  const menus = game.module.ui.openLayoutsAfter([]).filter(isAuto).filter(showsMenu);
  if (menus.length > 0) {
    void game.module.ui.applyLayoutInstructions(menus.map(closingOf), instant);
  }
}

interface TextRoute {
  leaving: readonly OpenLayout[];
  ends: readonly LayoutPath[];
  passed: readonly string[];
}

function silentRoute(instructions: Instructions, open: readonly OpenLayout[]): TextRoute {
  const closesBox = !instructions.extended && takesTime(instructions);
  return { leaving: open.filter((entry) => isAuto(entry) && (closesBox || showsMenu(entry))), ends: [], passed: [] };
}

function textRoute(game: GameStage, kinds: readonly TextKind[], open: readonly OpenLayout[]): TextRoute {
  const { tree } = game.module.ui.catalog;
  const autos = open.filter(isAuto);
  const paged = pageOpen(open);
  const taking = takingLines(open);
  const routes = kinds.map((kind) => {
    const beside = paged ? undefined : takersBesideBox(game, taking, kind);
    return { kind, takers: beside ?? takersOf(game, taking, kind), beside };
  });
  const passed = routes.flatMap(({ beside }) =>
    beside
      ? open
          .filter((entry) => !isAuto(entry) && !beside.includes(entry))
          .flatMap(({ path }) => tree.keysOf(path))
          .filter((key) => TEXT_BOX_LAYOUTS.has(showingName(key)))
      : [],
  );
  const kept = new Set(routes.flatMap(({ takers }) => takers));
  const menuOnly = kinds.every((kind) => kind === MENU_KIND);
  const leaving = autos.filter((entry) => paged || (!kept.has(entry) && (!menuOnly || showsMenu(entry))));
  const turned = routes.flatMap(({ kind, takers }) => takers.flatMap(({ path }) => {
    const place = tree.turnedTo(path, kind.layout);
    return place ? [place] : [];
  }));
  const places = routes.flatMap(({ kind, takers }): LayoutPath[] => {
    const place = paged || takers.length > 0 ? undefined : placeOfKind(game, kind.layout);
    return place ? [place] : [];
  });
  return { leaving, ends: [...[...kept].map(({ path }) => path), ...turned, ...places], passed };
}

function withPassed(instructions: Instructions, passed: readonly string[]): Instructions {
  const { passedLayouts, ...line } = instructions;
  if (passed.length > 0) {
    return { ...line, passedLayouts: [...passed] };
  }
  return passedLayouts ? line : instructions;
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
  const open = ui.openLayoutsAfter(events);
  const kinds = beatKinds(game, instructions);
  const { leaving, ends, passed } =
    kinds.length === 0 ? silentRoute(instructions, open) : textRoute(game, kinds, open);
  const { tree } = ui.catalog;
  const { layout, turning } = turnedOnTheWay(tree, instructions.layout, ends, ui.openLayoutsAfter(prior));
  const routed = [...leaving.map(closingOf), ...turning];
  const line = withPassed(instructions, passed);
  return routed.length > 0 || layout !== instructions.layout
    ? { ...line, layout: stepsInOrder(tree, layout, routed) }
    : line;
}
