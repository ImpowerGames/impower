import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { ROOT_STYLE } from "../syntax/uniqueNames";
import { mergedBlock, namesDefinition } from "../types/mergedBlock";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { convertDefine, convertLevels, deepMerge } from "./buildContextFromStory";
import { blockIn, isRule, without, withoutSpellingsOf, type Struct } from "./styleFields";
import { builtinBeneath, parentNameOf } from "./styleOrigins";

export interface DeclaredStyle {
  readonly own: Struct;
  readonly parents: Struct;
  readonly kind: Struct;
}

export type DeclaredStyles = Readonly<Record<string, DeclaredStyle>>;

type CompiledStyles = Required<Pick<SparkProgram, "styles" | "styleOrigins">>;

const STYLE = "style";

const plainFields = (fields: Struct): Struct => Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith("$")));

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

function laidOver(lower: Struct, upper: Struct): Struct {
  const beneath = Object.entries(withoutSpellingsOf(lower, upper)).filter(([key]) => !Object.hasOwn(upper, key));
  const above = Object.entries(upper).map(([key, field]): [string, unknown] => {
    const [block, under] = [blockIn(upper, key), blockIn(lower, key)];
    return [key, block && under ? mergedBlock(under, block, () => laidOver(under, block), true) : field];
  });
  const laid = [...beneath, ...above];
  const fields: Struct = {};
  for (const [key, field] of [...laid.filter(([, value]) => !isRule(value)), ...laid.filter(([, value]) => isRule(value))]) {
    setStructField(fields, key, field);
  }
  return fields;
}

const layered = ({ kind, parents, own: given }: DeclaredStyle, written: Struct): Struct => laidOver(laidOver(kind, parents), laidOver(written, given));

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

const withDeclared = (compiled: StyleTable, declared: DeclaredStyles, layer: (name: string, style: DeclaredStyle) => Struct): StyleTable => {
  const styles: StyleTable = { ...compiled };
  for (const [name, style] of Object.entries(declared)) setStructField(styles, name, layer(name, style));
  return styles;
};

export function mergedStyles({ styles, styleOrigins: { builtin, authored } }: CompiledStyles, declared: DeclaredStyles, all = declared): StyleTable {
  const compiledKind = plainFields(blockIn(styles, KIND_DEFAULTS) ?? {});
  const kind = own(declared, KIND_DEFAULTS)?.own ?? {};
  return withDeclared(styles, declared, (name, style) => {
    const fields = blockIn(styles, name) ?? {};
    if (name === KIND_DEFAULTS) return layered(style, fields);
    const written = deepMerge(blockIn(builtin, name) ?? {}, blockIn(authored, name) ?? {}, true);
    const parents = withParentPictures(style.parents, own(all, parentNameOf(fields) ?? ""));
    const given = { own: deepMerge(parents, style.own, true), kind: style.kind };
    return layered({ ...style, parents, kind: deepMerge(withoutReplacedBlocks(compiledKind, kind, given), style.kind, true) }, without(fields, without(compiledKind, written)));
  });
}

export function shownStyleOrigins({ styles, styleOrigins: compiled }: CompiledStyles, declared: DeclaredStyles | undefined): StyleOrigins {
  if (!declared) return compiled;
  const authored = withDeclared(compiled.authored, declared, (name, style) => {
    return layered({ ...style, kind: without(style.kind, blockIn(compiled.builtin, name) ?? {}, true) }, blockIn(compiled.authored, name) ?? {});
  });
  const names = new Set([...Object.keys(styles), ...Object.keys(declared)]);
  return {
    builtin: builtinBeneath(compiled.builtin, authored),
    authored: Object.fromEntries([...names].filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
