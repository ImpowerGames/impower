import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { readSourceDirective } from "@impower/sparkdown/src/compiler/syntax";
import { directiveOwnLookPick } from "@impower/sparkdown/src/compiler/syntax";
import { type SourceDirective } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownAnnotations } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getExpectedSelectorTypes } from "@impower/sparkdown/src/compiler/validators";
import {
  getImagePreviewMarkupComposited,
  type ImageCompositeOptions,
} from "@impower/sparkdown/src/compiler/syntax";
import { resolveSelector } from "@impower/sparkdown/src/compiler/validators";
import { finishedProgramView } from "@impower/sparkdown/src/compiler/validators";
import { resolveImageRoot } from "@impower/sparkdown/src/compiler/syntax";
import { getTypedImageEntry } from "@impower/sparkdown/src/compiler/syntax";
import { fileNameOfUri, pathOfUri } from "@impower/sparkdown/src/attributes/filePath";
import { imageThingsOf } from "@impower/sparkdown/src/attributes/imageFileName";
import { rasterLayerOfPath } from "@impower/sparkdown/src/attributes/rasterSource";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { configDeclarationAt } from "@impower/sparkdown/src/compiler/syntax";
import { configCursorAt, configDefineKeyAt } from "./configCursor";
import { readDefineValue } from "./defineValueAt";
import { inPlainDefineKey } from "@impower/sparkdown/src/compiler/syntax";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { isLayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { directiveClauseDescription } from "./directiveClauseDescriptions";
import { LAYOUT_CONTROL_DESCRIPTIONS } from "./layoutControlDescriptions";
import { getStyleValueDescription } from "./styleValueDescriptions";
import {
  getStreamEntryStateHover,
  getTemplatedElementHover,
} from "./streamElementHelp";
import { getBuiltinElementHover } from "./builtinElementHelp";
import { getAlternatorKeywordHover } from "./alternatorKeywordHelp";
import { getLabelKeywordHover } from "./labelKeywordHelp";
import { getAmendHover } from "./amendTargetHelp";
import { getDefineMarkHover } from "./declaredPropertyHelp";
import { getAddPropHover } from "./addPropHelp";
import { getKindPropHover } from "./contentHelp";
import { getStreamPropHover } from "./streamPropHelp";
import { getSwapPropHover } from "./swapPropHelp";
import { getFromPropHover } from "./fromPropHelp";
import { getClearPropHover } from "./clearPropHelp";
import { getCustomPropertyHover } from "./customPropertyHelp";
import { getStyleImageHover } from "./styleImageHelp";
import { getKindLayoutHover } from "./kindLayoutHelp";
import { getSlotListHover } from "./slotListHelp";
import { getPresenceBlockHover, SHOWING_DOCUMENTATION } from "./presenceBlockHelp";
import { getSelectorAttributeHover } from "./selectorAttributeHelp";
import { getSelectorCombinatorHover } from "./selectorCombinatorHelp";
import { getVariantPropHover } from "./variantPropHelp";
import { getStartAfterHover } from "./startAfterHelp";
import { getSynthFieldHover } from "./synthFieldHelp";
import { getTextDirectiveHover } from "./textDirectiveHelp";
import { getConfigSettingHover } from "./configSettingHelp";
import { getDefineNumberHover } from "./defineNumberFormHelp";
import { getDefineVariableHover } from "./defineVariableHelp";
import { getAtLiteralHover } from "./atLiteralHelp";
import { morphFieldText } from "./morphFieldText";
import { getNewPropertyHover } from "./newPropertyHelp";
import { getStoryTagHelp } from "./storyTagHelp";
import { type AnnotatedScript } from "../annotations/getDeclarationScopes";
import {
  MarkupKind,
  type Hover,
  type Position,
  type Range,
} from "vscode-languageserver";

const JOINING_LINES_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/JoiningLines.md";

const GLUE_HOVER = {
  lineEnd:
    "A `..` at the end of a line joins the next line shown onto this one, in the same text box, when that line begins with `..`. The spaces before the mark are kept.",
  beforeBreak:
    "A `..` before a `>` break keeps the box open after the click: the part after the break carries on in this box when it begins with `..`.",
  beforeCarry:
    "A `..` before a `>>` keeps the box open with no click: the next line shown carries on in this box when it begins with `..`.",
  lineStart:
    "A `..` at the start of a line joins this line onto the line shown before it, when that line ends with `..`. Otherwise this line shows on its own, and the game warns that it joins nothing.",
  afterBreak:
    "A `..` after a `>` break carries on in the same box after the click, when the part before the break ends with `..`.",
};

const CARRY_HOVER =
  "A `>>` at the end of a line carries on without a click once the line has finished showing. In a stream that advances by itself it also skips the stream's `pause`: write a `<wait=N>` before it for a beat before the next line.";

const getCarryHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const mark = stack.find((node) => node.name === "Carry");
  if (!mark) {
    return null;
  }
  const from = mark.from + document.read(mark.from, mark.to).indexOf(">>");
  if (offset < from || offset > from + 2) {
    return null;
  }
  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: `${CARRY_HOVER}\n\n[Joining lines](${JOINING_LINES_GUIDE}#133-carrying-on-without-a-click)`,
    },
    range: document.range(from, from + 2),
  };
};

const getLayoutControlHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const control = stack.find((node) => node.name === "AssetCommandControl");
  if (!control || !stack.some((node) => node.name === "ImageCommand")) {
    return null;
  }
  const verb = document.getText(document.range(control.from, control.to)).trim();
  if (!isLayoutVerb(verb)) {
    return null;
  }
  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: LAYOUT_CONTROL_DESCRIPTIONS[verb],
    },
    range: document.range(control.from, control.to),
  };
};

const getShowingHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const state = stack.find((node) => node.name === "SelectorStateName");
  if (!state || document.read(state.from, state.to) !== "showing" || inPlainDefineKey(state, (from, to) => document.read(from, to))) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: SHOWING_DOCUMENTATION },
    range: document.range(state.from - 1, state.to),
  };
};

const LINE_HOVERS: ReadonlyMap<string, string> = new Map([
  [
    "variant",
    "`@variant(name)` applies while the newest line showing is labelled `name` in its cue's brackets, as `BUNNY [shout]:` is labelled `shout`. It holds across the whole game, so any element's style can use it. `[<]` is `left` and `[>]` is `right`. `@variant(none)` applies while the newest line has no variant.",
  ],
  [
    "speaker",
    "`@speaker(name)` applies while the newest line showing is spoken by the character defined as `name`. It holds across the whole game, so any element's style can use it. `@speaker(none)` applies while the newest line has no speaker, as an action line, a heading or a transition has none.",
  ],
]);

const VARIANT_HOVER =
  "A variant labels the line: a layout's `#variant=name` element takes only lines with that label, a style's `@variant(name)` applies while such a line is the newest, and a typewriter named after the variant types it. `[<]` is short for `[left]` and `[>]` for `[right]`. A variant uses letters, digits and `_`.";

const getLineHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const found = stack.find((node) => node.name === "SelectorStateName");
  const state = found && !inPlainDefineKey(found, (from, to) => document.read(from, to)) ? found : undefined;
  const hover = state ? LINE_HOVERS.get(document.read(state.from, state.to)) : undefined;
  if (state && hover) {
    return {
      contents: { kind: MarkupKind.Markdown, value: hover },
      range: document.range(state.from - 1, state.to),
    };
  }
  const variant = stack.find((node) => node.name === "DialogueCharacterPositionContent");
  if (variant) {
    return {
      contents: { kind: MarkupKind.Markdown, value: VARIANT_HOVER },
      range: document.range(variant.from, variant.to),
    };
  }
  return null;
};

const getStyleValueHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const line = document.getLineText(position.line);
  const isWordChar = (ch: string | undefined) => !!ch && /[\w-]/.test(ch);
  let start = position.character;
  let end = position.character;
  while (isWordChar(line[start - 1])) start -= 1;
  while (isWordChar(line[end])) end += 1;
  const word = line.slice(start, end);
  if (!word) {
    return null;
  }
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const defineCursor = stack.some((node) => node.name === "LuauDefine") ? configCursorAt(tree, offset, read) : null;
  const defineReading = defineCursor?.value ? readDefineValue(tree, offset, defineCursor.value, read) : undefined;
  const key = defineCursor?.reading.kind === "style" && !defineReading?.part ? defineReading?.value.key : undefined;
  if (!key) {
    return null;
  }
  const description = getStyleValueDescription(key, word);
  if (!description) {
    return null;
  }
  return {
    contents: description,
    range: {
      start: { line: position.line, character: start },
      end: { line: position.line, character: end },
    },
  };
};

const getGlueHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const mark = stack.find(
    (node) => node.name === "Glue" || node.name === "LeadingGlue",
  );
  if (!mark) {
    return null;
  }
  const from = mark.name === "Glue" ? mark.to - 2 : mark.from;
  if (offset < from || offset >= mark.to) {
    return null;
  }
  let text: string;
  if (mark.name === "Glue") {
    if (mark.prevSibling?.name === "Break") {
      return null;
    }
    const after = document.getText({
      start: document.positionAt(mark.to),
      end: { line: document.positionAt(mark.to).line + 1, character: 0 },
    });
    const onLine = after.split(/\r?\n/)[0]!;
    const markAfter = mark.to + onLine.length - onLine.trimStart().length;
    const carries = getStack<SparkdownNodeName>(tree, markAfter + 1, 1).some(
      (node) => node.name === "Carry",
    );
    text = carries
      ? GLUE_HOVER.beforeCarry
      : after.trimStart().startsWith(">")
        ? GLUE_HOVER.beforeBreak
        : GLUE_HOVER.lineEnd;
  } else {
    text = stack.some((node) => node.name === "BreakLeadingGlue")
      ? GLUE_HOVER.afterBreak
      : GLUE_HOVER.lineStart;
  }
  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: `${text}\n\n[Joining lines](${JOINING_LINES_GUIDE})`,
    },
    range: document.range(from, mark.to),
  };
};

const getMorphFieldHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const morph = configDeclarationAt(getStack<SparkdownNodeName>(tree, offset, -1), read);
  if (morph?.kind !== "morph") {
    return null;
  }
  const cursor = configCursorAt(tree, offset, read);
  const key = cursor ? configDefineKeyAt(cursor, offset, read) : null;
  if (!cursor || !key) {
    return null;
  }
  const name = key.field.key;
  const path = cursor.path;
  const range = document.range(key.from, key.to);
  const doc = morphFieldText(path, name);
  if (!doc) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: doc },
    range,
  };
};

const getDirectiveClauseHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  for (const side of [1, -1] as const) {
    const node = tree.resolveInner(offset, side);
    if (node.name !== "AssetCommandClauseKeyword") continue;
    let command = node.parent;
    while (command && command.name !== "ImageCommand" && command.name !== "AudioCommand") command = command.parent;
    const directive = command ? readSourceDirective(command, (from, to) => document.read(from, to)) : undefined;
    if (!directive) continue;
    const isAtNode = (word: { from: number; to: number }) => word.from === node.from && word.to === node.to;
    const pathWords = (directive.path ?? []).map((step) => directive.words[directive.words.findIndex(({ from }) => from === step.from) - 1]!);
    const word = [...directive.clauses.map((clause) => clause.word), ...pathWords].find(isAtNode);
    const value = word && directiveClauseDescription(directive.bracket, directive.control?.text ?? "", word.text);
    if (!value) continue;
    return {
      contents: { kind: MarkupKind.Markdown, value },
      range: document.range(node.from, node.to),
    };
  }
  return null;
};

const getPortraitFolderFiles = (
  context: SparkProgram["context"],
  root: { uri: string; assets?: unknown },
): string[] => {
  const files: string[] = [];
  for (const asset of Object.values<any>(root.assets ?? {})) {
    const uri = getContextEntry(context, "image", asset?.$name)?.uri;
    if (typeof uri !== "string") return [];
    const path = pathOfUri(uri);
    if (path === undefined || rasterLayerOfPath(path)?.directory !== root.uri) return [];
    files.push(path.slice(root.uri.length + 1));
  }
  return files;
};

const getPictureFiles = (
  context: SparkProgram["context"],
  struct: any,
): string[] => {
  const root = resolveImageRoot(context, struct);
  if (root?.$type !== "layeredimage" || typeof root.uri !== "string") {
    return [];
  }
  const portraitFiles = getPortraitFolderFiles(context, root);
  if (portraitFiles.length) {
    return portraitFiles;
  }
  const uris = new Set<string>();
  for (const image of Object.values<any>(context?.["image"] ?? {})) {
    if (typeof image?.uri === "string") uris.add(image.uri);
  }
  const picture = imageThingsOf(uris)
    .flatMap((thing) => thing.pictures)
    .find((candidate) => candidate.name === root.$name);
  if (!picture?.layers.length) {
    return [];
  }
  const paths = [
    ...(picture.path === undefined ? [] : [picture.path]),
    ...picture.layers.map((layer) => layer.path),
  ];
  return paths[0] === root.uri ? paths.map(fileNameOfUri) : [];
};

const framingHover = (framing: Record<string, unknown>): string =>
  [
    `**framing** \`${String(framing["$name"] ?? "")}\``,
    `\`x = ${String(framing["x"])}\` · \`y = ${String(framing["y"])}\` · \`zoom = ${String(framing["zoom"])}\``,
    "`x` and `y` put that point across and down the picture on the same point of its layer: `0%` sets the left or top edges flush, `100%` the right or bottom edges. `zoom` is how close the view is, where `1` is the picture's size on its layer.",
  ].join("\n\n");

const textEffectHover = (effect: Record<string, unknown>): string => {
  const name = String(effect["$name"] ?? "");
  const timing = (effect["timing"] ?? {}) as Record<string, unknown>;
  const kind = timing["iterations"] === "infinite" ? "looping" : "plays once";
  const duration = timing["duration"] ?? 0;
  const staggerDelay = timing["stagger_delay"] ?? 0;
  return [
    `**texteffect** \`${name}\` (${kind})`,
    `\`duration = ${String(duration)}s\` · \`stagger_delay = ${String(staggerDelay)}s\``,
  ].join("\n\n");
};

const getStoryTagHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const help = getStoryTagHelp(document, tree, position);
  if (!help) {
    return null;
  }
  const effect = help.effect ? getContextEntry(program?.context, "texteffect", help.effect) : undefined;
  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: [help.text, ...(effect ? [textEffectHover(effect)] : [])].join("\n\n"),
    },
    range: help.range,
  };
};

const USING_ON_SHOWN_LINES =
  "Write it after `using` on a picture line or a screen line (`open`, `close`): the line's `over` stretches the whole transition to that length, `after` delays it and `ease` eases it.";

const USING_BY_DIRECTIVE_KIND: Partial<Record<SourceDirective["kind"], string>> = {
  load: "On a `load` line, `using` names the transition that opens and closes the loading screen for that load, in place of `loading_transition`.",
  cutscene: "On a `play` line, `using` names the transition the cutscene arrives by, and leaves by when it ends.",
};

const directiveKindAt = (document: SparkdownDocument, tree: Tree, offset: number): SourceDirective["kind"] | undefined => {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
    const directive = readSourceDirective(node, (from, to) => document.read(from, to));
    if (directive) return directive.kind;
  }
  return undefined;
};

const transitionHover = (
  transition: Record<string, unknown>,
  { context, runtimeLines }: SparkProgram,
  directiveKind: SourceDirective["kind"] | undefined,
): string => {
  const animationName = (value: unknown): string | undefined =>
    typeof value === "string" ? value : typeof (value as { $name?: unknown })?.$name === "string" ? (value as { $name: string }).$name : undefined;
  const played = (name: string) => {
    const duration = (getContextEntry(context, "animation", name) as { timing?: { duration?: unknown } } | undefined)?.timing?.duration;
    return duration === undefined || getContextEntry(runtimeLines, "animation", name)?.["timing"] ? `\`${name}\`` : `\`${name}\` (${String(duration)})`;
  };
  const arms = Object.entries(transition).flatMap(([arm, value]) => {
    const name = arm.startsWith("$") ? undefined : animationName(value);
    return name ? [[arm, name] as const] : [];
  });
  const lines = [
    ...arms.filter(([arm]) => arm === "on_show").map(([, name]) => `- arrives by ${played(name)}`),
    ...arms.filter(([arm]) => arm === "on_hide").map(([, name]) => `- leaves by ${played(name)}`),
    ...arms.filter(([arm]) => !arm.startsWith("on_")).map(([arm, name]) => `- plays ${played(name)} on \`${arm}\``),
  ];
  return [
    `**transition** \`${String(transition["$name"] ?? "")}\``,
    ...(lines.length ? [lines.join("\n")] : []),
    (directiveKind && USING_BY_DIRECTIVE_KIND[directiveKind]) ?? USING_ON_SHOWN_LINES,
  ].join("\n\n");
};

export const getHover = async (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations | undefined,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
  options?: ImageCompositeOptions,
  scripts?: () => Map<string, AnnotatedScript>,
): Promise<Hover | null> => {
  if (document && tree) {
    const glueHover = getGlueHover(document, tree, position);
    if (glueHover) {
      return glueHover;
    }
    const carryHover = getCarryHover(document, tree, position);
    if (carryHover) {
      return carryHover;
    }
    const storyTagHover = getStoryTagHover(document, tree, position, program);
    if (storyTagHover) {
      return storyTagHover;
    }
    const showingHover = getShowingHover(document, tree, position);
    if (showingHover) {
      return showingHover;
    }
    const lineHover = getLineHover(document, tree, position);
    if (lineHover) {
      return lineHover;
    }
    const alternatorHover = getAlternatorKeywordHover(document, tree, position);
    if (alternatorHover) {
      return alternatorHover;
    }
    const labelHover = getLabelKeywordHover(document, tree, position);
    if (labelHover) {
      return labelHover;
    }
    const newPropertyHover = getNewPropertyHover(document, tree, position, program, config, annotations, scripts);
    if (newPropertyHover) {
      return newPropertyHover;
    }
    const defineMarkHover = getDefineMarkHover(document, tree, position);
    if (defineMarkHover) {
      return defineMarkHover;
    }
    const amendHover = getAmendHover(document, tree, position, program);
    if (amendHover) {
      return amendHover;
    }
    const layoutControlHover = getLayoutControlHover(document, tree, position);
    if (layoutControlHover) {
      return layoutControlHover;
    }
    const customPropertyHover = getCustomPropertyHover(document, tree, position, program);
    if (customPropertyHover) {
      return customPropertyHover;
    }
    const clearPropHover = getClearPropHover(document, tree, position, program);
    if (clearPropHover) {
      return clearPropHover;
    }
    const streamPropHover = getStreamPropHover(document, tree, position, program);
    if (streamPropHover) {
      return streamPropHover;
    }
    const swapPropHover = getSwapPropHover(document, tree, position);
    if (swapPropHover) {
      return swapPropHover;
    }
    const addPropHover = getAddPropHover(document, tree, position);
    if (addPropHover) {
      return addPropHover;
    }
    const kindPropHover = getKindPropHover(document, tree, position);
    if (kindPropHover) {
      return kindPropHover;
    }
    const fromPropHover = getFromPropHover(document, tree, position);
    if (fromPropHover) {
      return fromPropHover;
    }
    const styleImageHover = getStyleImageHover(document, tree, position);
    if (styleImageHover) {
      return styleImageHover;
    }
    const variantPropHover = getVariantPropHover(document, tree, position, program);
    if (variantPropHover) {
      return variantPropHover;
    }
    const streamHover = getTemplatedElementHover(document, tree, position);
    if (streamHover) {
      return streamHover;
    }
    const builtinElementHover = getBuiltinElementHover(document, tree, position, program);
    if (builtinElementHover) {
      return builtinElementHover;
    }
    const slotListHover = getSlotListHover(document, tree, position, program);
    if (slotListHover) {
      return slotListHover;
    }
    const kindLayoutHover = getKindLayoutHover(document, tree, position, program);
    if (kindLayoutHover) {
      return kindLayoutHover;
    }
    const defineNumberHover = getDefineNumberHover(document, tree, position);
    if (defineNumberHover) {
      return defineNumberHover;
    }
    const defineVariableHover = annotations
      ? getDefineVariableHover(
          document,
          tree,
          position,
          scripts ?? (() => new Map([[document.uri, { annotations, tree, read: (from: number, to: number) => document.read(from, to) }]])),
        )
      : null;
    if (defineVariableHover) {
      return defineVariableHover;
    }
    const styleValueHover = getStyleValueHover(document, tree, position);
    if (styleValueHover) {
      return styleValueHover;
    }
    const morphFieldHover = getMorphFieldHover(document, tree, position);
    if (morphFieldHover) {
      return morphFieldHover;
    }
    const directiveClauseHover = getDirectiveClauseHover(document, tree, position);
    if (directiveClauseHover) {
      return directiveClauseHover;
    }
    const presenceHover = getPresenceBlockHover(document, tree, position);
    if (presenceHover) {
      return presenceHover;
    }
    const entryStateHover = getStreamEntryStateHover(document, tree, position);
    if (entryStateHover) {
      return entryStateHover;
    }
    const selectorAttributeHover = getSelectorAttributeHover(document, tree, position);
    if (selectorAttributeHover) {
      return selectorAttributeHover;
    }
    const selectorCombinatorHover = getSelectorCombinatorHover(document, tree, position);
    if (selectorCombinatorHover) {
      return selectorCombinatorHover;
    }
    const synthFieldHover = getSynthFieldHover(document, tree, position, program, config);
    if (synthFieldHover) {
      return synthFieldHover;
    }
    const startAfterHover = getStartAfterHover(document, tree, position);
    if (startAfterHover) {
      return startAfterHover;
    }
    const textDirectiveHover = getTextDirectiveHover(document, tree, position, program);
    if (textDirectiveHover) {
      return textDirectiveHover;
    }
    const configSettingHover = getConfigSettingHover(document, tree, position, config);
    if (configSettingHover) {
      return configSettingHover;
    }
  }
  if (!document || !annotations || !program) {
    return document && tree ? getAtLiteralHover(document, tree, position) : null;
  }
  let match: { struct: any; range: Range } | null = null;
  const searchFrom = document.offsetAt(position);
  const searchTo = document.offsetAt({ line: position.line + 1, character: 0 });
  annotations.references.between(searchFrom, searchTo, (from, to, value) => {
    if (match != null) {
      return false;
    }
    const range = document.range(from, to);
    const hoveredOffset = document.offsetAt(position);
    if (
      hoveredOffset >= document.offsetAt(range.start) &&
      hoveredOffset <= document.offsetAt(range.end)
    ) {
      const reference = value.type;
      if (reference.selectors) {
        let resolvedValue: any = undefined;
        const view = finishedProgramView(program, { definitions: config?.definitions });
        for (const selector of reference.selectors) {
          const [resolved] = resolveSelector<any>(
            view,
            selector,
            getExpectedSelectorTypes(view, reference.assigned),
          );
          if (resolved) {
            resolvedValue = resolved;
          }
        }
        if (resolvedValue !== undefined) {
          if (
            typeof resolvedValue === "object" &&
            "$type" in resolvedValue &&
            typeof resolvedValue.$type === "string"
          ) {
            match = { struct: resolvedValue, range };
            return false;
          }
        }
      }
      if (reference.symbolIds) {
        for (const id of reference.symbolIds) {
          if (id.startsWith("texteffect.")) {
            const name = id.slice("texteffect.".length);
            const effect = getContextEntry(program.context, "texteffect", name);
            if (effect && typeof effect === "object" && effect.$type === "texteffect") {
              match = { struct: effect, range };
              return false;
            }
          }
        }
      }
      if (reference.asset) {
        const { types, name } = reference.asset;
        for (const type of types) {
          const entry = getTypedImageEntry(program.context, type, name);
          if (entry && typeof entry === "object" && typeof entry.$type === "string") {
            match = { struct: entry, range };
            return false;
          }
        }
      }
    }
    return undefined;
  });
  if (!match) {
    return tree ? getAtLiteralHover(document, tree, position) : null;
  }
  const { struct, range } = match as { struct: any; range: Range };
  if (struct.$type === "framing") {
    return {
      contents: { kind: MarkupKind.Markdown, value: framingHover(struct) },
      range,
    };
  }
  if (struct.$type === "texteffect") {
    return {
      contents: { kind: MarkupKind.Markdown, value: textEffectHover(struct) },
      range,
    };
  }
  if (struct.$type === "transition") {
    const directiveKind = tree ? directiveKindAt(document, tree, document.offsetAt(range.start)) : undefined;
    return {
      contents: { kind: MarkupKind.Markdown, value: transitionHover(struct, program, directiveKind) },
      range,
    };
  }
  const pick = tree
    ? directiveOwnLookPick(tree, (from, to) => document.read(from, to), document.offsetAt(range.start))
    : undefined;
  const preview = await getImagePreviewMarkupComposited(
    program.context,
    struct,
    pick === undefined ? options : { ...options, pick },
  );
  const files = getPictureFiles(program.context, struct);
  const sections = [
    ...(preview ? [preview] : []),
    ...(files.length ? [`Made from, bottom to top:\n\n${files.map((file) => `- \`${file}\``).join("\n")}`] : []),
  ];
  if (!sections.length) {
    return tree ? getAtLiteralHover(document, tree, position) : null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: sections.join("\n\n") },
    range,
  };
};
