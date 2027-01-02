import { own as ownEntry } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import { takesStyle } from "../syntax/uniqueNames";
import type { SparkProgram, StyleOrigins, StyleTable } from "../types/programTypes";
import { deepMerge } from "./buildContextFromStory";
import { parentNameOf } from "./styleOrigins";

type Declarations = Pick<SparkProgram, "components" | "context" | "layouts" | "sparkle">;

const kept = new WeakMap<object, { hidden: string; shown: object }>();

export function shownStyles<Styles extends object>(styles: Styles, { sparkle, context, ...channels }: Declarations): Styles {
  const hidden = Object.keys(styles).filter(
    (name) =>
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

const keptOrigins = new WeakMap<StyleOrigins, StyleOrigins>();

export function shownOrigins(origins: StyleOrigins, program: Declarations): StyleOrigins {
  const builtin = shownStyles(origins.builtin, program);
  const authored = shownStyles(origins.authored, program);
  if (builtin === origins.builtin && authored === origins.authored) return origins;
  const known = keptOrigins.get(origins);
  if (known?.builtin === builtin && known.authored === authored) return known;
  const shown = { builtin, authored };
  keptOrigins.set(origins, shown);
  return shown;
}

const keptParents = new WeakMap<StyleOrigins, StyleTable>();

export function hiddenParents(origins: StyleOrigins, shown: StyleOrigins): StyleTable | undefined {
  if (shown === origins) return undefined;
  let parents = keptParents.get(shown);
  if (!parents) {
    parents = {};
    const styleIn = ({ builtin, authored }: StyleOrigins, name: string) => deepMerge(ownEntry(builtin, name) ?? {}, ownEntry(authored, name) ?? {}, true);
    const isIn = ({ builtin, authored }: StyleOrigins, name: string) => Object.hasOwn(builtin, name) || Object.hasOwn(authored, name);
    for (const child of new Set([...Object.keys(shown.builtin), ...Object.keys(shown.authored)])) {
      let name = parentNameOf(styleIn(origins, child));
      while (name && isIn(origins, name) && !isIn(shown, name) && !Object.hasOwn(parents, name)) {
        const style = styleIn(origins, name);
        setStructField(parents, name, style);
        name = parentNameOf(style);
      }
    }
    keptParents.set(shown, parents);
  }
  return Object.keys(parents).length > 0 ? parents : undefined;
}
