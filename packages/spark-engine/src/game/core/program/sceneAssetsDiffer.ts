import { ownEntry } from "../utils/ownEntry";
import type {
  ProgramAddress,
  ProgramLocator,
  SceneAssets,
  SceneBeat,
} from "@impower/sparkdown/src/compiler/types";
import { loadingBeats } from "../../modules/assets/utils/loadingBeats";
import { beatIndexIn } from "../../modules/assets/utils/predictedBeats";

type SceneMap = { [flow: string]: SceneAssets };

export interface EditedCursor {
  cursor: ProgramAddress | null | undefined;
  locator: ProgramLocator;
}

const sameNames = (x: readonly string[] = [], y: readonly string[] = []) =>
  x === y || (x.length === y.length && x.every((v, i) => v === y[i]));

const sameSuccession = (x: SceneAssets, y: SceneAssets): boolean =>
  x.kind === y.kind &&
  sameNames(x.successors, y.successors) &&
  sameNames(x.calls, y.calls) &&
  Boolean(x.dynamic) === Boolean(y.dynamic) &&
  sameNames(x.dynamicBases, y.dynamicBases);

const sameLoads = (p: SceneBeat, q: SceneBeat): boolean =>
  sameNames(p.image, q.image) &&
  sameNames(p.audio, q.audio) &&
  sameNames(p.layouts, q.layouts) &&
  sameNames(p.loads, q.loads);

const sameBeats = (
  x: SceneAssets,
  y: SceneAssets,
  edited: EditedCursor | null,
): boolean => {
  const xs = loadingBeats(x);
  const ys = loadingBeats(y);
  if (xs.length !== ys.length) {
    return false;
  }
  const skip = edited ? beatIndexIn(ys, edited.locator, edited.cursor) : -1;
  return ys.every((q, i) => {
    const p = xs[i]!;
    return i === skip || p === q || sameLoads(p, q);
  });
};

export const sceneAssetsDiffer = (
  before: SceneMap | undefined,
  after: SceneMap | undefined,
  edited: EditedCursor,
): boolean => {
  const a = before ?? {};
  const b = after ?? {};
  if (a === b) {
    return false;
  }
  const flows = Object.keys(b);
  if (flows.length !== Object.keys(a).length) {
    return true;
  }
  const { cursor, locator } = edited;
  const cursorFlow = cursor != null ? (locator.sceneAt(cursor) ?? null) : null;
  return flows.some((flow) => {
    const x = ownEntry(a, flow);
    const y = ownEntry(b, flow);
    if (!x || !y) {
      return true;
    }
    return (
      x !== y &&
      (!sameSuccession(x, y) ||
        !sameBeats(x, y, flow === cursorFlow ? edited : null))
    );
  });
};
