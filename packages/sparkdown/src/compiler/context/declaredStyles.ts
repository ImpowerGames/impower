import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { withoutOverriddenVariants } from "../syntax/inheritDefaults";
import { mergedBlock } from "../types/mergedBlock";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { convertDefine, convertLevels, deepMerge } from "./buildContextFromStory";
import { blockIn, isRule, plainFields, without, withoutSpellingsOf, type Struct } from "./styleFields";
import { builtinBeneath, kindValuesFor } from "./styleOrigins";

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
    if (Object.hasOwn(declared, name)) continue;
    const [level = {}, ...above] = define.levels;
    const parents = isKind ? [] : above.slice(0, -1);
    const fields = convertDefine({ ...define, levels: [level] });
    if (isKind && Object.keys(plainFields(fields)).length === 0) continue;
    setStructField(declared, name, {
      own: isKind ? { ...fields, $type: STYLE, $name: KIND_DEFAULTS } : fields,
      parents: convertLevels(parents),
      kind: convertLevels(above.slice(parents.length)),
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

function laidOver(lower: Struct, upper: Struct, ofKind = false): Struct {
  const kept = ofKind ? withoutOverriddenVariants(lower, upper) : lower;
  const beneath = Object.entries(withoutSpellingsOf(kept, upper)).filter(([key]) => !Object.hasOwn(upper, key));
  const above = Object.entries(upper).map(([key, field]): [string, unknown] => {
    const [block, under] = [blockIn(upper, key), blockIn(kept, key)];
    return [key, block && under ? mergedBlock(under, block, () => laidOver(under, block, ofKind)) : field];
  });
  const laid = [...beneath, ...above];
  const fields: Struct = {};
  for (const [key, field] of [...laid.filter(([, value]) => !isRule(value)), ...laid.filter(([, value]) => isRule(value))]) {
    setStructField(fields, key, field);
  }
  return fields;
}

const overKind = (kind: Struct, fields: Struct): Struct => laidOver(kind, fields, true);

const layered = ({ kind, parents, own: given }: DeclaredStyle, written: Struct): Struct =>
  overKind(kind, laidOver(parents, laidOver(written, given)));

const UNDECLARED: DeclaredStyle = { own: {}, parents: {}, kind: {} };

const heldKindOf = (declared: DeclaredStyles): Struct => plainFields(own(declared, KIND_DEFAULTS)?.own ?? {});

function kindBeneath(fixed: Struct, declared: DeclaredStyles, name: string): Struct {
  const held = heldKindOf(declared);
  const style = own(declared, name);
  if (!style) return deepMerge(fixed, held);
  const given = { own: deepMerge(style.parents, style.own), kind: style.kind };
  return deepMerge(withoutReplacedBlocks(fixed, held, given), style.kind);
}

const namesOver = (styles: StyleTable, declared: DeclaredStyles, everyStyle: boolean): string[] =>
  [...new Set([...(everyStyle ? Object.keys(styles) : []), ...Object.keys(declared)])].filter((name) => name !== KIND_DEFAULTS);

export function mergedStyles({ styles, styleOrigins: { builtin, authored, kinds } }: CompiledStyles, declared: DeclaredStyles): StyleTable {
  const merged: StyleTable = { ...styles };
  const kind = own(declared, KIND_DEFAULTS);
  if (kind) setStructField(merged, KIND_DEFAULTS, layered(kind, blockIn(styles, KIND_DEFAULTS) ?? {}));
  for (const name of namesOver(styles, declared, kind !== undefined)) {
    const fixed = kindValuesFor(kinds, name);
    const written = deepMerge(blockIn(builtin, name) ?? {}, blockIn(authored, name) ?? {});
    const style = { ...(own(declared, name) ?? UNDECLARED), kind: kindBeneath(fixed, declared, name) };
    setStructField(merged, name, layered(style, without(blockIn(styles, name) ?? {}, without(fixed, written))));
  }
  return merged;
}

export function shownStyleOrigins({ styles, styleOrigins: compiled }: CompiledStyles, declared: DeclaredStyles = {}): StyleOrigins {
  const everyStyle = compiled.kinds !== undefined || Object.hasOwn(declared, KIND_DEFAULTS);
  const names = namesOver(styles, declared, everyStyle);
  if (names.length === 0) return compiled;
  const builtin: StyleTable = { ...compiled.builtin };
  const authored: StyleTable = { ...compiled.authored };
  for (const name of names) {
    const style = own(declared, name);
    const kind = kindBeneath(kindValuesFor(compiled.kinds, name), declared, name);
    const builtinFields = blockIn(compiled.builtin, name);
    if (builtinFields && Object.keys(kind).length > 0) setStructField(builtin, name, overKind(kind, builtinFields));
    if (style || !builtinFields) {
      setStructField(authored, name, layered({ ...(style ?? UNDECLARED), kind: builtinFields ? {} : kind }, blockIn(compiled.authored, name) ?? {}));
    }
  }
  const order = namesOver(styles, declared, true);
  return {
    builtin: builtinBeneath(builtin, authored),
    authored: Object.fromEntries(order.filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
