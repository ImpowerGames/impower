import type { StyleTable } from "@impower/sparkdown/src/compiler/types";
import type { ElementState } from "../types/ElementState";

const LAYOUT_ROOT_ATTRIBUTE = "data-layout-root";

export type LayoutRootPlace = "cover" | "slot" | "fill";

const LAYOUT_ROOT_STYLES: StyleTable = {
  [`#${LAYOUT_ROOT_ATTRIBUTE}`]: { display: "flex", flex_direction: "column" },
  [`#${LAYOUT_ROOT_ATTRIBUTE}=cover`]: { position: "absolute", inset: "0" },
  [`#${LAYOUT_ROOT_ATTRIBUTE}=fill`]: { flex_grow: "1" },
};

export const layoutRoot = (name: string, place: LayoutRootPlace): ElementState => ({
  type: "div",
  name,
  attributes: { [LAYOUT_ROOT_ATTRIBUTE]: place },
});

export const withLayoutRoots = (builtin: StyleTable): StyleTable => ({ ...builtin, ...LAYOUT_ROOT_STYLES });
