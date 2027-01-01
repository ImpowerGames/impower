import { ROOT_STYLE } from "../syntax/uniqueNames";

const STYLE = "style";

type Tables = Record<string, Record<string, unknown>>;

export const declaresRootStyle = (tables: Tables): boolean => tables[STYLE] !== undefined && Object.hasOwn(tables[STYLE], ROOT_STYLE);

export function withoutRootEntry<Entry>(styles: ReadonlyMap<string, Entry>): ReadonlyMap<string, Entry> {
  return styles.has(ROOT_STYLE) ? new Map([...styles].filter(([name]) => name !== ROOT_STYLE)) : styles;
}

export function withoutRootStyle(tables: Tables): Tables {
  if (!declaresRootStyle(tables)) return tables;
  const { [ROOT_STYLE]: _root, ...styles } = tables[STYLE]!;
  return { ...tables, [STYLE]: styles };
}
