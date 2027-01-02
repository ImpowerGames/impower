import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { styleSpelling, withoutOverriddenVariants } from "../syntax/inheritDefaults";
import { ROOT_STYLE } from "../syntax/uniqueNames";
import { mergedBlock, namesDefinition } from "../types/mergedBlock";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { convertDefine, convertLevels, deepMerge } from "./buildContextFromStory";
import { blockIn, inPlacesOf, isRule, plainFields, rulesLast, without, type Struct } from "./styleFields";
import { builtinBeneath, kindValuesFor, parentNameOf, withoutReplacedBy } from "./styleOrigins";

export interface DeclaredStyle {
  readonly own: Struct;
  readonly parents: Struct;
  readonly kind: Struct;
}

export type DeclaredStyles = Readonly<Record<string, DeclaredStyle>>;

type CompiledStyles = Required<Pick<SparkProgram, "styles" | "styleOrigins">>;

const STYLE = "style";

export const compiledStylesOf = ({
  styles = {},
  styleOrigins = { builtin: {}, authored: styles },
}: Pick<SparkProgram, "styles" | "styleOrigins">): CompiledStyles => ({ styles, styleOrigins });

export function declaredStylesOf(defines: readonly Define[]): DeclaredStyles | undefined {
  const declared: Record<string, DeclaredStyle> = {};
  for (const define of defines) {
    const isKind = !define.type && define.name === STYLE;
    if (!isKind && !(define.type && define.within.includes(STYLE))) continue;
    const name = isKind ? KIND_DEFAULTS : define.name;
    if (name === ROOT_STYLE || Object.hasOwn(declared, name)) continue;
    const [level = {}, ...above] = define.levels;
    const parents = isKind ? [] : above.slice(0, -1);
    const fields = convertDefine({ ...define, levels: [level] });
    if (isKind && Object.keys(plainFields(fields)).length === 0) continue;
    setStructField(declared, name, {
      own: isKind ? { ...fields, $type: STYLE, $name: KIND_DEFAULTS } : fields,
      parents: convertLevels(parents, undefined, true),
      kind: convertLevels(above.slice(parents.length), undefined, true),
    });
  }
  return Object.keys(declared).length > 0 ? declared : undefined;
}

function withoutReplacedBlocks(compiledKind: Struct, kind: Struct, declared: Pick<DeclaredStyle, "own" | "kind">): Struct {
  const left = { ...compiledKind };
  for (const key of Object.keys(declared.own)) {
    const [given, block, ofKind] = [blockIn(declared.own, key), blockIn(compiledKind, key), blockIn(kind, key)];
    if (!given || !block || !ofKind) continue;
    const inherited = blockIn(declared.kind, key);
    if (inherited) setStructField(left, key, withoutReplacedBlocks(block, ofKind, { own: given, kind: inherited }));
    else delete left[key];
  }
  return left;
}

function placesOver(lower: Struct, upper: Struct): Set<string> {
  const respelled = new Map(Object.keys(upper).flatMap((key) => (isRule(upper[key]) ? [] : [[styleSpelling(key) ?? key, key]])));
  const places = new Set<string>();
  for (const key of Object.keys(lower)) {
    const isKept = Object.hasOwn(upper, key) || isRule(lower[key]);
    places.add(isKept ? key : (respelled.get(styleSpelling(key) ?? key) ?? key));
  }
  for (const key of Object.keys(upper)) places.add(key);
  return places;
}

function laidOver(lower: Struct, upper: Struct, ofKind = false): Struct {
  const kept = ofKind ? withoutOverriddenVariants(lower, upper) : lower;
  const fields: Struct = {};
  for (const key of placesOver(kept, upper)) {
    const [block, under] = [blockIn(upper, key), blockIn(kept, key)];
    const given = Object.hasOwn(upper, key) ? upper[key] : kept[key];
    setStructField(fields, key, block && under ? mergedBlock(under, block, () => laidOver(under, block, ofKind), true) : given);
  }
  return fields;
}

const overKind = (kind: Struct, fields: Struct): Struct => laidOver(kind, fields, true);

const layered = ({ kind, parents, own: given }: DeclaredStyle, written: Struct, places: Struct): Struct =>
  inPlacesOf(places, overKind(kind, laidOver(parents, laidOver(written, given))), rulesLast);

function picturesIn(fields: Struct): Struct {
  const pictures: Struct = {};
  for (const key of Object.keys(fields)) {
    const block = blockIn(fields, key);
    const found = block && !namesDefinition(block) ? picturesIn(block) : block;
    if (found && Object.keys(found).length > 0) setStructField(pictures, key, found);
  }
  return pictures;
}

function withParentPictures(parents: Struct, parent: DeclaredStyle | undefined): Struct {
  return parent ? deepMerge(picturesIn(deepMerge(parent.parents, parent.own, true)), parents, true) : parents;
}

const UNDECLARED: DeclaredStyle = { own: {}, parents: {}, kind: {} };

const placesIn = ({ styles, styleOrigins: { places = {} } }: CompiledStyles, name: string): Struct => blockIn(places, name) ?? blockIn(styles, name) ?? {};

const heldKindOf = (declared: DeclaredStyles): Struct => plainFields(own(declared, KIND_DEFAULTS)?.own ?? {});

function kindBeneath(fixed: Struct, held: Struct, style: DeclaredStyle | undefined): Struct {
  if (!style) return deepMerge(fixed, held, true);
  const given = { own: deepMerge(style.parents, style.own, true), kind: style.kind };
  return deepMerge(withoutReplacedBlocks(fixed, held, given), style.kind, true);
}

function kindReaching(name: string, kind: Struct, { styles, styleOrigins: { builtin, authored, hiddenParents = {} } }: CompiledStyles, declared: DeclaredStyles): Struct {
  let left = kind;
  const seen = new Set<string>();
  for (let style: string | undefined = name; style !== undefined && !seen.has(style); style = parentNameOf(own(styles, style) ?? own(hiddenParents, style))) {
    seen.add(style);
    for (const above of [blockIn(builtin, style), blockIn(authored, style) ?? blockIn(hiddenParents, style), own(declared, style)?.own]) {
      if (above) left = withoutReplacedBy(left, above);
    }
  }
  return left;
}

const namesOver = (styles: StyleTable, declared: DeclaredStyles, everyStyle: boolean): string[] =>
  [...new Set([...(everyStyle ? Object.keys(styles) : []), ...Object.keys(declared)])].filter((name) => name !== KIND_DEFAULTS);

export function mergedStyles(compiled: CompiledStyles, declared: DeclaredStyles, all = declared): StyleTable {
  const { styles, styleOrigins: { builtin, authored, kinds } } = compiled;
  const merged: StyleTable = { ...styles };
  const kind = own(declared, KIND_DEFAULTS);
  if (kind) setStructField(merged, KIND_DEFAULTS, layered(kind, blockIn(styles, KIND_DEFAULTS) ?? {}, placesIn(compiled, KIND_DEFAULTS)));
  const held = heldKindOf(declared);
  for (const name of namesOver(styles, declared, kind !== undefined)) {
    const fields = blockIn(styles, name) ?? {};
    const fixed = kindValuesFor(kinds, name);
    const written = deepMerge(blockIn(builtin, name) ?? {}, blockIn(authored, name) ?? {}, true);
    const given = own(declared, name);
    const style = given && { ...given, parents: withParentPictures(given.parents, own(all, parentNameOf(fields) ?? "")) };
    const kindBelow = kindReaching(name, kindBeneath(fixed, held, style), compiled, all);
    setStructField(merged, name, layered({ ...(style ?? UNDECLARED), kind: kindBelow }, without(fields, without(fixed, written)), placesIn(compiled, name)));
  }
  return merged;
}

export function shownStyleOrigins(program: CompiledStyles, declared: DeclaredStyles = {}, all = declared): StyleOrigins {
  const { styles, styleOrigins: compiled } = program;
  const everyStyle = compiled.kinds !== undefined || Object.hasOwn(declared, KIND_DEFAULTS);
  const names = namesOver(styles, declared, everyStyle);
  if (names.length === 0) return compiled;
  const held = heldKindOf(declared);
  const builtin: StyleTable = { ...compiled.builtin };
  const authored: StyleTable = { ...compiled.authored };
  for (const name of names) {
    const style = own(declared, name);
    const places = placesIn(program, name);
    const kind = kindReaching(name, kindBeneath(kindValuesFor(compiled.kinds, name), held, style), program, all);
    const builtinFields = blockIn(compiled.builtin, name);
    if (builtinFields && Object.keys(kind).length > 0) setStructField(builtin, name, inPlacesOf(places, overKind(kind, builtinFields), rulesLast));
    if (style || !builtinFields) {
      setStructField(authored, name, layered({ ...(style ?? UNDECLARED), kind: builtinFields ? {} : kind }, blockIn(compiled.authored, name) ?? {}, places));
    }
  }
  const order = namesOver(styles, declared, true);
  return {
    builtin: builtinBeneath(builtin, authored),
    authored: Object.fromEntries(order.filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
