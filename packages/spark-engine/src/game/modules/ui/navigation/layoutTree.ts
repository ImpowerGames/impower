import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import { MANAGED_LAYOUTS } from "../inspect/LayoutCatalog";

export interface LayoutTree {
  isScreen(name: string): boolean;
  pathTo(name: string): string[] | undefined;
}

export const layoutTreeOf = (sparkle: () => SparkProgram["sparkle"]): LayoutTree => ({
  isScreen: (name) => {
    const { screens, layouts } = sparkle() ?? {};
    return Boolean(name && ownEntry(screens, name) && !ownEntry(layouts, name));
  },
  pathTo: (name) => {
    const layout = name && !MANAGED_LAYOUTS.has(name) ? ownEntry(sparkle()?.layouts, name) : undefined;
    return layout && (layout.screen ? [layout.screen, name] : [name]);
  },
});
