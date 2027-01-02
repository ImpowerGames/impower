import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { mergedBlock, namesDefinition } from "../types/mergedBlock";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { convertDefine, convertLevels, deepMerge } from "./buildContextFromStory";
import { endedBlocks, endsAny, inheritedPastEnded, NONE_ENDED, withoutEnded, type EndedBlocks } from "./endedBlocks";
import { blockIn, isRule, without, withoutSpellingsOf, type Struct } from "./styleFields";
import { builtinBeneath, parentNameOf } from "./styleOrigins";

export interface DeclaredStyle {
  readonly own: Struct;
  readonly parents: Struct;
  readonly kind: Struct;
}

export type DeclaredStyles = Readonly<Record<string, DeclaredStyle>>;

type StyleChannels = Pick<SparkProgram, "styles" | "styleOrigins" | "styleParents">;

type CompiledStyles = Required<StyleChannels>;

const STYLE = "style";

const plainFields = (fields: Struct): Struct => Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith("$")));

export const compiledStylesOf = ({
  styles = {},
  styleOrigins = { builtin: {}, authored: styles },
  styleParents = {},
}: StyleChannels): CompiledStyles => ({ styles, styleOrigins, styleParents });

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

interface ShownStyle {
  readonly style: Struct;
  readonly parent: Struct;
  readonly ended: EndedBlocks;
}

function shownStyleReader({ styles, styleParents, styleOrigins: { builtin, authored } }: CompiledStyles, declared: DeclaredStyles): (name: string) => ShownStyle {
  const compiledKind = plainFields(blockIn(styles, KIND_DEFAULTS) ?? {});
  const kind = own(declared, KIND_DEFAULTS)?.own ?? {};
  const known = new Map<string, ShownStyle>();
  const shownWith = (name: string, fields: Struct, parent: Struct, ended: EndedBlocks): Struct => {
    const style = own(declared, name);
    if (!style) return fields;
    if (name === KIND_DEFAULTS) return layered(style, fields);
    const written = blockIn(styleParents, name) ?? deepMerge(blockIn(builtin, name) ?? {}, blockIn(authored, name) ?? {}, true);
    const parents = inheritedPastEnded(withParentPictures(style.parents, own(declared, parentNameOf(fields) ?? "")), parent, ended);
    const given = { own: deepMerge(parents, style.own, true), kind: style.kind };
    const ofEvery = deepMerge(withoutReplacedBlocks(withoutEnded(compiledKind, ended), kind, given), withoutEnded(style.kind, ended), true);
    return layered({ ...style, parents, kind: ofEvery }, without(fields, without(compiledKind, written)));
  };
  const read = (name: string): ShownStyle => {
    const found = known.get(name);
    if (found) return found;
    const fields = blockIn(styles, name) ?? blockIn(styleParents, name) ?? {};
    known.set(name, { style: fields, parent: {}, ended: NONE_ENDED });
    const parentName = parentNameOf(fields);
    const { style: parent, ended: parentEnded } = parentName ? read(parentName) : { style: {}, ended: NONE_ENDED };
    const whole = shownWith(name, fields, parent, NONE_ENDED);
    const ended = endedBlocks(whole, parent, parentEnded);
    const shown = { style: endsAny(ended) ? shownWith(name, fields, parent, ended) : whole, parent, ended };
    known.set(name, shown);
    return shown;
  };
  return read;
}

export function mergedStyles(compiled: CompiledStyles, declared: DeclaredStyles, all = declared): StyleTable {
  const read = shownStyleReader(compiled, all);
  return withDeclared(compiled.styles, declared, (name) => read(name).style);
}

export function shownStyleOrigins(program: CompiledStyles, declared: DeclaredStyles | undefined, all = declared): StyleOrigins {
  const { styles, styleOrigins: compiled } = program;
  if (!declared) return compiled;
  const read = shownStyleReader(program, all ?? declared);
  const authored = withDeclared(compiled.authored, declared, (name, style) => {
    const { parent, ended } = read(name);
    const kind = withoutEnded(without(style.kind, blockIn(compiled.builtin, name) ?? {}, true), ended);
    return layered({ ...style, parents: inheritedPastEnded(style.parents, parent, ended), kind }, blockIn(compiled.authored, name) ?? {});
  });
  const names = new Set([...Object.keys(styles), ...Object.keys(declared)]);
  return {
    builtin: builtinBeneath(compiled.builtin, authored),
    authored: Object.fromEntries([...names].filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
