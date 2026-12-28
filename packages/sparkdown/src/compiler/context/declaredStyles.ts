import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import type { Define } from "../../vm";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { isStructMap } from "../syntax/inheritDefaults";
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

type CompiledStyles = Pick<SparkProgram, "styles" | "styleOrigins">;

const STYLE = "style";

const blockIn = (fields: Struct, key: string): Struct | undefined => {
  const block = own(fields, key);
  return isStructMap(block) ? block : undefined;
};

const plainFields = (fields: Struct): Struct => Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith("$")));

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

function overInherited(inherited: Struct, written: Struct): Struct {
  const besideWritten = Object.entries(inherited).filter(([key]) => !Object.hasOwn(written, key));
  const fields = Object.entries(written).map(([key, field]): [string, unknown] => {
    const [block, above] = [blockIn(written, key), blockIn(inherited, key)];
    return [key, block && above ? mergedBlock(above, block, () => overInherited(above, block)) : field];
  });
  const rulesAt = fields.findLastIndex(([key, field]) => !key.startsWith("$") && !isRule(field)) + 1;
  const ordered = [
    ...besideWritten.filter(([, field]) => !isRule(field)),
    ...fields.slice(0, rulesAt),
    ...besideWritten.filter(([, field]) => isRule(field)),
    ...fields.slice(rulesAt),
  ];
  const style: Struct = {};
  for (const [key, field] of ordered) setStructField(style, key, field);
  return style;
}

const layered = ({ inherited, own: given }: DeclaredStyle, written: Struct): Struct => overInherited(inherited, deepMerge(written, given));

const withDeclared = (compiled: StyleTable | undefined, declared: DeclaredStyles, layer: (name: string, style: DeclaredStyle) => Struct): StyleTable => {
  const styles: StyleTable = { ...compiled };
  for (const [name, style] of Object.entries(declared)) setStructField(styles, name, layer(name, style));
  return styles;
};

const originsOf = ({ styles = {}, styleOrigins }: CompiledStyles): StyleOrigins => styleOrigins ?? { builtin: {}, authored: styles };

export function mergedStyles(compiled: CompiledStyles, declared: DeclaredStyles): StyleTable {
  const { builtin, authored } = originsOf(compiled);
  const { styles = {} } = compiled;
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

export function shownStyleOrigins(program: CompiledStyles, declared: DeclaredStyles | undefined): StyleOrigins {
  const compiled = originsOf(program);
  if (!declared) return compiled;
  const authored = withDeclared(compiled.authored, declared, (name, style) => {
    const inherited = without(style.inherited, blockIn(compiled.builtin, name) ?? {});
    return layered({ ...style, inherited }, blockIn(compiled.authored, name) ?? {});
  });
  const names = new Set([...Object.keys(program.styles ?? {}), ...Object.keys(declared)]);
  return {
    builtin: builtinBeneath(compiled.builtin, authored),
    authored: Object.fromEntries([...names].filter((name) => Object.hasOwn(authored, name)).map((name) => [name, authored[name]])),
  };
}
