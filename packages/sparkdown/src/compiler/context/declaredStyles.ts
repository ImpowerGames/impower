import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { isStructMap, styleSpelling } from "../syntax/inheritDefaults";
import { mergedBlock } from "../types/mergedBlock";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { convertDefine, convertLevels, deepMerge } from "./buildContextFromStory";
import { builtinBeneath } from "./styleOrigins";

type Struct = Record<string, unknown>;

export interface DeclaredStyle {
  readonly own: Struct;
  readonly inherited: Struct;
}

export type DeclaredStyles = Readonly<Record<string, DeclaredStyle>>;

type CompiledStyles = Required<Pick<SparkProgram, "styles" | "styleOrigins">>;

const STYLE = "style";

const blockIn = (fields: Struct, key: string): Struct | undefined => {
  const block = own(fields, key);
  return isStructMap(block) ? block : undefined;
};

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
    if (Object.hasOwn(declared, name)) continue;
    const [level = {}, ...above] = define.levels;
    const fields = convertDefine({ ...define, levels: [level] });
    if (isKind && Object.keys(plainFields(fields)).length === 0) continue;
    setStructField(declared, name, {
      own: isKind ? { ...fields, $type: STYLE, $name: KIND_DEFAULTS } : fields,
      inherited: convertLevels(above),
    });
  }
  return Object.keys(declared).length > 0 ? declared : undefined;
}

function without(fields: Struct, taken: Struct): Struct {
  const left: Struct = {};
  for (const [key, field] of Object.entries(fields)) {
    if (!Object.hasOwn(taken, key)) {
      setStructField(left, key, field);
      continue;
    }
    const [block, takenBlock] = [blockIn(fields, key), blockIn(taken, key)];
    const rest = block && takenBlock ? without(block, takenBlock) : {};
    if (Object.keys(rest).length > 0) setStructField(left, key, rest);
  }
  return left;
}

function withoutReplacedBlocks(compiledKind: Struct, kind: Struct, declared: DeclaredStyle): Struct {
  const left = { ...compiledKind };
  for (const key of Object.keys(declared.own)) {
    const [given, block, ofKind] = [blockIn(declared.own, key), blockIn(compiledKind, key), blockIn(kind, key)];
    if (!given || !block || !ofKind) continue;
    const inherited = blockIn(declared.inherited, key);
    if (inherited) setStructField(left, key, withoutReplacedBlocks(block, ofKind, { own: given, inherited }));
    else delete left[key];
  }
  return left;
}

const isRule = (field: unknown): boolean => isStructMap(field) && !Object.hasOwn(field, "$name");

const plainSpellings = (fields: Struct): Set<string> =>
  new Set(Object.entries(fields).flatMap(([key, field]) => (isRule(field) ? [] : [styleSpelling(key) ?? key])));

const withoutSpellingsOf = (fields: Struct, taken: Struct): Struct => {
  const spellings = plainSpellings(taken);
  return Object.fromEntries(Object.entries(fields).filter(([key, field]) => isRule(field) || !spellings.has(styleSpelling(key) ?? key)));
};

function withoutSpelled(fields: Struct, taken: Struct): Struct {
  const left = withoutSpellingsOf(without(fields, taken), taken);
  for (const key of Object.keys(left)) {
    const [block, takenBlock] = [blockIn(left, key), blockIn(taken, key)];
    if (block && takenBlock) setStructField(left, key, withoutSpelled(block, takenBlock));
  }
  return left;
}

function laidOver(lower: Struct, upper: Struct): Struct {
  const beneath = Object.entries(withoutSpellingsOf(lower, upper)).filter(([key]) => !Object.hasOwn(upper, key));
  const above = Object.entries(upper).map(([key, field]): [string, unknown] => {
    const [block, under] = [blockIn(upper, key), blockIn(lower, key)];
    return [key, block && under ? mergedBlock(under, block, () => laidOver(under, block)) : field];
  });
  const laid = [...beneath, ...above];
  const fields: Struct = {};
  for (const [key, field] of [...laid.filter(([, value]) => !isRule(value)), ...laid.filter(([, value]) => isRule(value))]) {
    setStructField(fields, key, field);
  }
  return fields;
}

const layered = ({ inherited, own: given }: DeclaredStyle, written: Struct): Struct => laidOver(inherited, laidOver(written, given));

const withDeclared = (compiled: StyleTable, declared: DeclaredStyles, layer: (name: string, style: DeclaredStyle) => Struct): StyleTable => {
  const styles: StyleTable = { ...compiled };
  for (const [name, style] of Object.entries(declared)) setStructField(styles, name, layer(name, style));
  return styles;
};

export function mergedStyles({ styles, styleOrigins: { builtin, authored } }: CompiledStyles, declared: DeclaredStyles): StyleTable {
  const compiledKind = plainFields(blockIn(styles, KIND_DEFAULTS) ?? {});
  const kind = own(declared, KIND_DEFAULTS)?.own ?? {};
  return withDeclared(styles, declared, (name, style) => {
    const fields = blockIn(styles, name) ?? {};
    if (name === KIND_DEFAULTS) return layered(style, fields);
    const written = deepMerge(blockIn(builtin, name) ?? {}, blockIn(authored, name) ?? {});
    const inherited = deepMerge(withoutReplacedBlocks(compiledKind, kind, style), style.inherited);
    return layered({ ...style, inherited }, without(fields, without(compiledKind, written)));
  });
}

export function shownStyleOrigins({ styles, styleOrigins: compiled }: CompiledStyles, declared: DeclaredStyles | undefined): StyleOrigins {
  if (!declared) return compiled;
  const authored = withDeclared(compiled.authored, declared, (name, style) => {
    const inherited = withoutSpelled(style.inherited, blockIn(compiled.builtin, name) ?? {});
    return layered({ ...style, inherited }, blockIn(compiled.authored, name) ?? {});
  });
  const names = new Set([...Object.keys(styles), ...Object.keys(declared)]);
  return {
    builtin: builtinBeneath(compiled.builtin, authored),
    authored: Object.fromEntries([...names].filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
