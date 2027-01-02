import { ROOT_STYLE, takesStyle } from "../syntax/uniqueNames";
import { setStructField } from "../../program/StructDefinition";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { parentNameOf } from "./styleOrigins";

type Declarations = Pick<SparkProgram, "components" | "context" | "layouts" | "sparkle">;

const kept = new WeakMap<object, { hidden: string; shown: object }>();

export function shownStyles<Styles extends object>(styles: Styles, { sparkle, context, ...channels }: Declarations): Styles {
  const hidden = Object.keys(styles).filter(
    (name) =>
      name !== ROOT_STYLE &&
      !takesStyle(name, (kind) =>
        [sparkle?.[`${kind}s`], context?.[kind], channels[`${kind}s`]].some((declared) => declared !== undefined && Object.hasOwn(declared, name)),
      ),
  );
  if (hidden.length === 0) return styles;
  const key = JSON.stringify(hidden);
  const known = kept.get(styles);
  if (known?.hidden === key) return known.shown as Styles;
  const names = new Set(hidden);
  const shown = Object.fromEntries(Object.entries(styles).filter(([name]) => !names.has(name))) as Styles;
  kept.set(styles, { hidden: key, shown });
  return shown;
}

function hiddenParentsOf(shown: StyleTable, all: StyleTable): StyleTable | undefined {
  const parents: StyleTable = {};
  for (const style of Object.values(shown)) {
    for (let name = parentNameOf(style); name !== undefined && Object.hasOwn(all, name) && !Object.hasOwn(parents, name); name = parentNameOf(all[name])) {
      if (!Object.hasOwn(shown, name)) setStructField(parents, name, all[name]);
      else break;
    }
  }
  return Object.keys(parents).length > 0 ? parents : undefined;
}

const keptOrigins = new WeakMap<StyleOrigins, StyleOrigins>();

export function shownOrigins(origins: StyleOrigins, program: Declarations): StyleOrigins {
  const builtin = shownStyles(origins.builtin, program);
  const authored = shownStyles(origins.authored, program);
  if (builtin === origins.builtin && authored === origins.authored) return origins;
  const known = keptOrigins.get(origins);
  if (known?.builtin === builtin && known.authored === authored) return known;
  const hiddenParents = hiddenParentsOf(authored, origins.authored);
  const shown = { ...origins, builtin, authored, ...(hiddenParents ? { hiddenParents } : {}) };
  keptOrigins.set(origins, shown);
  return shown;
}
