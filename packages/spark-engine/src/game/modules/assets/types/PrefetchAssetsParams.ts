import { type AssetItem } from "./AssetItem";

export interface PrefetchAssetsParams {
  items: AssetItem[];
  priority: 1 | 2 | 3;
  replace?: boolean;
  lines?: number[];
  more?: boolean;
  linesShown?: number;
}
