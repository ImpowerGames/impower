import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { variantLayouts } from "@impower/sparkdown/src/compiler/syntax";
import { ownEntry, setOwnEntry } from "../../utils/ownEntry";
import { showingName, topOf, type LayoutPath } from "../../../modules/ui/navigation/layoutPaths";
import type { LayoutTree } from "../../../modules/ui/navigation/layoutTree";
import {
  askedPath,
  besidePage,
  openNames,
  pageOpen,
  TEXTBOX_LAYOUT,
  TEXTSTREAM_LAYOUT,
} from "../../../modules/ui/navigation/openLayouts";
import type { OpenLayout } from "../../../modules/ui/state/UIStateStore";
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
  return place !== undefined && tree.unitName(place) !== name;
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
  const open = ui.openLayoutsAfter(events);
  const targets = beatTargets(instructions);
  if (pageOpen(open)) {
    return openNames(takingLines(open), ui.catalog.tree).some((name) => ui.layoutHolds(name, targets));
  }
  if (ui.openedLayoutsAfter(events).some((name) => ui.layoutHolds(name, [...PRESENTED_TEXT_ELEMENTS, ...targets]))) {
    return true;
  }
  const closed = ui.screensClosedAfter(events);
  const kinds = beatKinds(game, instructions);
  return kinds.length === 0 || kinds.some(({ layout }) => !shutIn(game, placeOfKind(game, layout), closed));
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
  const holds = (showings: readonly string[], target: string) =>
    showings.some((showing) => ui.layoutHolds(showingName(showing), [target]));
  const closing = ui.showingsClosedBy(events);
  const closed = before.filter((showing) => closing.has(showing) || !after.includes(showing));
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

function placeOfKind(game: GameStage, layout: string): LayoutPath | undefined {
  return layout === "main" || layout === TEXTSTREAM_LAYOUT
    ? undefined
    : game.module.ui.catalog.tree.placeUnder(TEXTBOX_LAYOUT, layout);
}

function shutIn(game: GameStage, place: LayoutPath | undefined, closedScreens: readonly string[]): boolean {
  return place !== undefined && game.module.ui.isScreen(topOf(place)) && closedScreens.includes(topOf(place));
}

function openingAt(tree: LayoutTree, place: LayoutPath): LayoutInstruction {
  const to = place.slice(tree.unitOf(place).length);
  return { control: LayoutVerb.open, name: tree.unitName(place), ...(to.length > 0 ? { to } : {}), auto: true };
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

function takersOf(game: GameStage, open: readonly OpenLayout[], kind: TextKind): readonly OpenLayout[] {
  const takers = open.filter((entry) => takesKind(game, entry, kind));
  const opened = takers.filter(({ auto }) => !auto);
  return opened.length > 0 ? opened : takers;
}

const isAuto = ({ auto }: OpenLayout): boolean => Boolean(auto);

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

const closingOf =
  (game: GameStage) =>
  ({ path }: OpenLayout): LayoutInstruction => ({
    control: LayoutVerb.close,
    name: game.module.ui.catalog.tree.unitName(path),
    auto: true,
  });

export function closingAutos(game: GameStage): LayoutInstruction[] {
  return game.module.ui.openLayoutsAfter([]).filter(isAuto).map(closingOf(game));
}

export function menuLeavesWithItsLayout(game: GameStage): boolean {
  return game.module.ui.openLayoutsAfter([]).filter(isAuto).some(showsMenu);
}

export function closeMenuAtEnd(game: GameStage, instant: boolean): void {
  const menus = game.module.ui.openLayoutsAfter([]).filter(isAuto).filter(showsMenu);
  if (menus.length > 0) {
    void game.module.ui.applyLayoutInstructions(menus.map(closingOf(game)), instant);
  }
}

function silentRoute(game: GameStage, instructions: Instructions, open: readonly OpenLayout[]): LayoutInstruction[] {
  const closesBox = !instructions.extended && takesTime(instructions);
  return open.filter((entry) => isAuto(entry) && (closesBox || showsMenu(entry))).map(closingOf(game));
}

function textRoute(
  game: GameStage,
  kinds: readonly TextKind[],
  open: readonly OpenLayout[],
  closedScreens: readonly string[],
): LayoutInstruction[] {
  const { tree } = game.module.ui.catalog;
  const autos = open.filter(isAuto);
  const paged = pageOpen(open);
  const taking = takingLines(open);
  const routes = kinds.map((kind) => ({ kind, takers: takersOf(game, taking, kind) }));
  const kept = new Set(routes.flatMap(({ takers }) => takers));
  const menuOnly = kinds.every((kind) => kind === MENU_KIND);
  const leaving = autos.filter((entry) => paged || (!kept.has(entry) && (!menuOnly || showsMenu(entry))));
  const places = routes.flatMap(({ kind, takers }): LayoutPath[] => {
    if (takers.length > 0) {
      return takers.flatMap(({ path }) => {
        const turned = tree.turnedTo(path, kind.layout);
        return turned ? [turned] : [];
      });
    }
    const place = paged ? undefined : placeOfKind(game, kind.layout);
    return place && !shutIn(game, place, closedScreens) ? [place] : [];
  });
  return [...leaving.map(closingOf(game)), ...places.map((place) => openingAt(tree, place))];
}

function unitMoved(tree: LayoutTree, e: LayoutInstruction): string {
  const asked = e.control === LayoutVerb.open ? askedPath(e, tree) : undefined;
  return asked ? tree.unitName(asked) : e.name;
}

function withRouted(
  tree: LayoutTree,
  own: Readonly<Record<string, LayoutInstruction[]>>,
  routed: readonly LayoutInstruction[],
): Record<string, LayoutInstruction[]> {
  const lists = Object.entries(own);
  const layout = { ...own };
  for (const step of routed) {
    const moved = lists.findLast(([, events]) => events.some((e) => unitMoved(tree, e) === step.name));
    const key = moved?.[0] ?? routed.at(-1)!.name;
    setOwnEntry(layout, key, [...(ownEntry(layout, key) ?? []), step]);
  }
  return layout;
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
  const routed =
    kinds.length === 0
      ? silentRoute(game, instructions, open)
      : textRoute(game, kinds, open, ui.screensClosedAfter(events));
  if (routed.length === 0) {
    return instructions;
  }
  return { ...instructions, layout: withRouted(ui.catalog.tree, instructions.layout ?? {}, routed) };
}
